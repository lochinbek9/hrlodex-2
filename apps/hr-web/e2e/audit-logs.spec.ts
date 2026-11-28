import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * B1.8c E2E coverage for Audit Logs UI (/audit-logs): unauthenticated redirect, non-OWNER access
 * denial, OWNER audit record rendering, metadata detail dialog, action/result filtering, and
 * multi-page opaque cursor pagination. Every test is independent of execution order.
 */
const API = process.env.E2E_API_URL ?? "http://localhost:4100/api/v1";
const ORIGIN = process.env.E2E_BASE_URL ?? "http://localhost:3101";
const run = `au${Date.now().toString(36)}`;

interface Credentials {
  email: string;
  password: string;
  fullName: string;
}

async function newApiContext(): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: `${API}/`,
    extraHTTPHeaders: { origin: ORIGIN },
  });
}

async function loginViaUi(page: Page, creds: Credentials): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(creds.email);
  await page.getByLabel("Parol").fill(creds.password);
  await page.getByRole("button", { name: "Kirish" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(creds.email)).toBeVisible();
}

let ownerApi: APIRequestContext;
let ownerCreds: Credentials;
let hrManagerCreds: Credentials;

test.beforeAll(async () => {
  ownerApi = await newApiContext();
  ownerCreds = {
    email: `audit-owner-${run}@example.test`,
    password: `audit owner passphrase ${run}`,
    fullName: "Dilshod AuditOwner",
  };
  const regRes = await ownerApi.post("auth/register", {
    data: {
      ...ownerCreds,
      organizationName: `Audit Org ${run}`,
    },
  });
  expect(regRes.status()).toBe(201);

  // Create an HR_MANAGER via invitation (does not have audit.read).
  hrManagerCreds = {
    email: `audit-hrm-${run}@example.test`,
    password: `audit hrm passphrase ${run}`,
    fullName: "Malika HRManager",
  };
  const hrmInviteRes = await ownerApi.post("invitations", {
    data: { email: hrManagerCreds.email, role: "HR_MANAGER" },
  });
  expect(hrmInviteRes.status()).toBe(201);
  const { inviteUrl } = (await hrmInviteRes.json()) as { inviteUrl: string };
  const token = new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get("token");

  const hrmApi = await newApiContext();
  try {
    const acceptRes = await hrmApi.post("invitations/accept", {
      data: { token, fullName: hrManagerCreds.fullName, password: hrManagerCreds.password },
    });
    expect(acceptRes.status()).toBe(200);
  } finally {
    await hrmApi.dispose();
  }

  // Generate 28 additional audit events (14 invitation.create + 14 invitation.revoke) so total
  // audit events in this organization exceed the 25-row page size for cursor pagination testing.
  for (let i = 0; i < 14; i++) {
    const createRes = await ownerApi.post("invitations", {
      data: { email: `seed-audit-${i}-${run}@example.test`, role: "RECRUITER" },
    });
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as { invitation: { id: string } };
    const revokeRes = await ownerApi.delete(`invitations/${created.invitation.id}`);
    expect(revokeRes.status()).toBe(204);
  }
});

test.afterAll(async () => {
  await ownerApi?.dispose();
});

test("unauthenticated visitors and users without audit.read cannot access /audit-logs or audit data", async ({
  page,
}) => {
  // Unauthenticated visitor is redirected to /login.
  await page.goto("/audit-logs");
  await expect(page).toHaveURL(/\/login$/);

  // HR_MANAGER has no Audit jurnali nav item and receives an access-denied card on /audit-logs without calling GET /audit-logs.
  const auditApiRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/v1/audit-logs")) {
      auditApiRequests.push(req.url());
    }
  });

  await loginViaUi(page, hrManagerCreds);
  const nav = page.getByRole("navigation", { name: "Asosiy navigatsiya" });
  await expect(nav.getByRole("link", { name: "Jamoa" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit jurnali" })).toHaveCount(0);

  await page.goto("/audit-logs");
  await expect(page.getByRole("heading", { name: "Ruxsat yo'q" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Audit yozuvlari" })).toHaveCount(0);
  expect(auditApiRequests).toEqual([]);
});

test("OWNER opens /audit-logs, inspects event details, applies filters, and navigates multi-page cursor pagination", async ({
  page,
}) => {
  await loginViaUi(page, ownerCreds);

  const nav = page.getByRole("navigation", { name: "Asosiy navigatsiya" });
  await expect(nav.getByRole("link", { name: "Audit jurnali" })).toBeVisible();
  await nav.getByRole("link", { name: "Audit jurnali" }).click();
  await expect(page).toHaveURL(/\/audit-logs$/);

  await expect(page.getByRole("heading", { name: "Audit yozuvlari" })).toBeVisible();
  await expect(page.getByText("Sahifa 1")).toBeVisible();

  const tableRows = page.locator("tbody tr");
  await expect(tableRows).toHaveCount(25);

  const nextButton = page.getByRole("button", { name: "Keyingi sahifa" });
  const prevButton = page.getByRole("button", { name: "Oldingi sahifa" });
  await expect(prevButton).toBeDisabled();
  await expect(nextButton).toBeEnabled();

  // Navigate to page 2 via opaque cursor pagination, then return to page 1.
  await nextButton.click();
  await expect(page.getByText("Sahifa 2")).toBeVisible();
  await expect(page.getByText("Oxirgi sahifa — boshqa yozuvlar yo'q.")).toBeVisible();
  const page2Count = await tableRows.count();
  expect(page2Count).toBeGreaterThanOrEqual(5);
  await expect(prevButton).toBeEnabled();
  await expect(nextButton).toBeDisabled();

  await prevButton.click();
  await expect(page.getByText("Sahifa 1")).toBeVisible();
  await expect(tableRows).toHaveCount(25);

  // Open event details modal on the first row and verify metadata renders safely.
  await tableRows.first().getByRole("button", { name: "Ko'rish" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Audit hodisasi tafsilotlari");
  await dialog.getByRole("button", { name: "Yopish" }).click();
  await expect(dialog).toHaveCount(0);

  // Filter by action=invitation.revoke (14 matching rows -> single page, resets to Sahifa 1).
  await page.getByLabel("Amal").selectOption("invitation.revoke");
  await expect(tableRows).toHaveCount(14);
  await expect(page.getByText("Sahifa 1")).toBeVisible();
  await expect(page.getByText("Oxirgi sahifa — boshqa yozuvlar yo'q.")).toBeVisible();

  // Filter by result=denied -> empty state, then clear filters to restore records.
  await page.getByLabel("Natija").selectOption("denied");
  await expect(page.getByText("Tanlangan filtrlar bo'yicha audit yozuvlari topilmadi.")).toBeVisible();

  await page.getByRole("button", { name: "Filtrlarni tozalash" }).first().click();
  await expect(tableRows).toHaveCount(25);
});
