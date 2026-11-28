import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import type { MembershipRoleName } from "@hrlodex/contracts";

/**
 * B1.8c E2E coverage for authentication guards on protected routes, Team & Invitations UI (/team),
 * Member Management (role updates, removal confirmation, sole-OWNER protection), and permission-restricted
 * roles (RECRUITER and HIRING_MANAGER). Every test is independent of execution order.
 */
const API = process.env.E2E_API_URL ?? "http://localhost:4100/api/v1";
const ORIGIN = process.env.E2E_BASE_URL ?? "http://localhost:3101";
const run = `tm${Date.now().toString(36)}`;

interface Credentials {
  email: string;
  password: string;
  fullName: string;
  organizationName?: string;
}

async function newApiContext(): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: `${API}/`,
    extraHTTPHeaders: { origin: ORIGIN },
  });
}

async function inviteAndAcceptMember(
  ownerApi: APIRequestContext,
  label: string,
  role: MembershipRoleName,
): Promise<Credentials> {
  const email = `${label}-${run}-${Math.random().toString(36).slice(2, 7)}@example.test`;
  const password = `passphrase ${label} ${run}`;
  const fullName = `Member ${label}`;

  const createRes = await ownerApi.post("invitations", { data: { email, role } });
  expect(createRes.status()).toBe(201);
  const { inviteUrl } = (await createRes.json()) as { inviteUrl: string };
  const token = new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get("token");
  expect(token).toBeTruthy();

  const inviteeApi = await newApiContext();
  try {
    const acceptRes = await inviteeApi.post("invitations/accept", {
      data: { token, fullName, password },
    });
    expect(acceptRes.status()).toBe(200);
  } finally {
    await inviteeApi.dispose();
  }

  return { email, password, fullName };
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
let recruiterCreds: Credentials;
let hiringManagerCreds: Credentials;

test.beforeAll(async () => {
  ownerApi = await newApiContext();
  ownerCreds = {
    email: `team-owner-${run}@example.test`,
    password: `owner passphrase ${run}`,
    fullName: "Aziza TeamOwner",
    organizationName: `Team Org ${run}`,
  };
  const regRes = await ownerApi.post("auth/register", { data: ownerCreds });
  expect(regRes.status()).toBe(201);

  recruiterCreds = await inviteAndAcceptMember(ownerApi, "recruiter", "RECRUITER");
  hiringManagerCreds = await inviteAndAcceptMember(ownerApi, "hiring-mgr", "HIRING_MANAGER");
});

test.afterAll(async () => {
  await ownerApi?.dispose();
});

test("unauthenticated visitors to /team are redirected to /login, and invalid login shows an error", async ({
  page,
}) => {
  await page.goto("/team");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "HR Workspace'ga kirish" })).toBeVisible();

  await page.getByLabel("Email").fill(ownerCreds.email);
  await page.getByLabel("Parol").fill("definitely-wrong-passphrase");
  await page.getByRole("button", { name: "Kirish" }).click();

  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Email yoki parol noto'g'ri.");
  await expect(page).toHaveURL(/\/login$/);
});

test("OWNER logs in, opens /team, validates invitation inputs, creates an invitation, and revokes it with confirmation", async ({
  page,
}) => {
  await loginViaUi(page, ownerCreds);

  const nav = page.getByRole("navigation", { name: "Asosiy navigatsiya" });
  await expect(nav.getByRole("link", { name: "Jamoa" })).toBeVisible();
  await nav.getByRole("link", { name: "Jamoa" }).click();
  await expect(page).toHaveURL(/\/team$/);

  // Member list renders existing members and protects the sole OWNER.
  await expect(page.getByRole("heading", { name: "Tashkilot a'zolari" })).toBeVisible();
  const ownerRow = page.getByRole("row").filter({ hasText: ownerCreds.email });
  await expect(ownerRow).toContainText(ownerCreds.fullName);
  await expect(ownerRow).toContainText("Yagona egasi");
  await expect(ownerRow).toContainText("Himoyalangan");

  // Validate missing/empty and invalid email on the invitation form.
  await page.getByRole("button", { name: "Taklif yuborish" }).click();
  await expect(page.getByText("Email manzil noto'g'ri.")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");

  await page.getByLabel("Email").fill("not-a-valid-email");
  await page.getByRole("button", { name: "Taklif yuborish" }).click();
  await expect(page.getByText("Email manzil noto'g'ri.")).toBeVisible();

  // Create a valid invitation with a supported role.
  const invitedEmail = `pending-invite-${run}@example.test`;
  await page.getByLabel("Email", { exact: true }).fill(invitedEmail);
  await page.getByLabel("Rol", { exact: true }).selectOption("RECRUITER");
  await page.getByRole("button", { name: "Taklif yuborish" }).click();

  await expect(page.getByRole("status")).toContainText(`${invitedEmail} uchun taklif yaratildi.`);
  await expect(page.getByLabel("Bir martalik taklif havolasi")).toHaveValue(/\/invite#token=/);

  const pendingRow = page.getByRole("row").filter({ hasText: invitedEmail });
  await expect(pendingRow).toContainText("Rekruter");
  await expect(pendingRow).toContainText("Kutilmoqda");

  // Revoke the pending invitation with modal confirmation.
  await pendingRow.getByRole("button", { name: "Bekor qilish" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Taklifni bekor qilish");
  await expect(dialog).toContainText(invitedEmail);
  await dialog.getByRole("button", { name: "Ha, bekor qilish" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText(`${invitedEmail} uchun taklif bekor qilindi.`);
  await expect(page.getByRole("row").filter({ hasText: invitedEmail })).toHaveCount(0);
});

test("OWNER updates a member's role and removes that member with confirmation while retaining the final OWNER", async ({
  page,
}) => {
  // Create a dedicated disposable member for this test so tests never depend on execution order.
  const tempMember = await inviteAndAcceptMember(ownerApi, "temp-manage", "RECRUITER");

  await loginViaUi(page, ownerCreds);
  await page.goto("/team");

  const memberRow = page.getByRole("row").filter({ hasText: tempMember.email });
  await expect(memberRow).toContainText(tempMember.fullName);

  const roleSelect = page.getByLabel(`${tempMember.fullName} roli`);
  await expect(roleSelect).toHaveValue("RECRUITER");
  await roleSelect.selectOption("HIRING_MANAGER");

  await expect(page.getByRole("status")).toContainText(`${tempMember.fullName} roli yangilandi`);
  await expect(roleSelect).toHaveValue("HIRING_MANAGER");

  // Remove the member through the confirmation dialog.
  await memberRow.getByRole("button", { name: "Chiqarish" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("A'zoni tashkilotdan chiqarish");
  await expect(dialog).toContainText(tempMember.email);
  await dialog.getByRole("button", { name: "Ha, chiqarish" }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText(`${tempMember.fullName} tashkilotdan chiqarildi.`);
  await expect(page.getByRole("row").filter({ hasText: tempMember.email })).toHaveCount(0);

  // Verify the sole OWNER remains intact and protected.
  const ownerRow = page.getByRole("row").filter({ hasText: ownerCreds.email });
  await expect(ownerRow).toContainText("Egasi");
  await expect(ownerRow).toContainText("Himoyalangan");
});

test("permission-restricted roles cannot access unauthorized member or invitation management actions", async ({
  page,
}) => {
  // 1. RECRUITER has members.read only: can view members on /team, but has no management or invite UI.
  await loginViaUi(page, recruiterCreds);
  await page.goto("/team");
  await expect(page.getByRole("heading", { name: "Tashkilot a'zolari" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: ownerCreds.email })).toBeVisible();
  await expect(page.getByRole("button", { name: "Chiqarish" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Yangi a'zoni taklif qilish" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Kutilayotgan takliflar" })).toHaveCount(0);

  await page.getByRole("button", { name: "Chiqish" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // 2. HIRING_MANAGER lacks members.read: Jamoa nav link is hidden, and direct /team navigation is blocked.
  await loginViaUi(page, hiringManagerCreds);
  const nav = page.getByRole("navigation", { name: "Asosiy navigatsiya" });
  await expect(nav.getByRole("link", { name: "Jamoa" })).toHaveCount(0);

  await page.goto("/team");
  await expect(page.getByRole("heading", { name: "Ruxsat yo'q" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tashkilot a'zolari" })).toHaveCount(0);
});
