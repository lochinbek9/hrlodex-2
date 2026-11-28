import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import type { MembershipRoleName } from "@hrlodex/contracts";

/**
 * B2.1 E2E coverage for Vacancies & Evaluation Criteria (`/vacancies` and `/vacancies/[id]`):
 * - Unauthenticated redirect to `/login`
 * - `HIRING_MANAGER` deferred assigned-scope denial (`Vakansiyalar` hidden + `Ruxsat yo'q` card)
 * - Authorized HR user creating a vacancy with weighted requirements, editing requirements (`v1 -> v2`),
 *   seeding and saving evaluation criteria (`Scorecard`), filtering vacancies, and verifying audit logs.
 */
const API = process.env.E2E_API_URL ?? "http://localhost:4100/api/v1";
const ORIGIN = process.env.E2E_BASE_URL ?? "http://localhost:3101";
const run = `vc${Date.now().toString(36)}`;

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
let hiringManagerCreds: Credentials;

test.beforeAll(async () => {
  ownerApi = await newApiContext();
  ownerCreds = {
    email: `vac-owner-${run}@example.test`,
    password: `vac owner passphrase ${run}`,
    fullName: "Nodira VacancyOwner",
    organizationName: `Vacancy Org ${run}`,
  };
  const regRes = await ownerApi.post("auth/register", { data: ownerCreds });
  expect(regRes.status()).toBe(201);

  hiringManagerCreds = await inviteAndAcceptMember(ownerApi, "vac-hm", "HIRING_MANAGER");
});

test.afterAll(async () => {
  await ownerApi?.dispose();
});

test("unauthenticated visitors and HIRING_MANAGER cannot access /vacancies", async ({ page }) => {
  await page.goto("/vacancies");
  await expect(page).toHaveURL(/\/login$/);

  const jobsRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/v1/jobs")) {
      jobsRequests.push(req.url());
    }
  });

  await loginViaUi(page, hiringManagerCreds);
  const nav = page.getByRole("navigation", { name: "Asosiy navigatsiya" });
  await expect(nav.getByRole("link", { name: "Vakansiyalar" })).toHaveCount(0);

  await page.goto("/vacancies");
  await expect(page.getByRole("heading", { name: "Ruxsat yo'q" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vakansiyalar ro'yxati" })).toHaveCount(0);
  expect(jobsRequests).toEqual([]);
});

test("OWNER creates a vacancy with requirements, updates requirements (v1 -> v2), configures evaluation criteria, and sees audit records", async ({
  page,
}) => {
  await loginViaUi(page, ownerCreds);

  const nav = page.getByRole("navigation", { name: "Asosiy navigatsiya" });
  await expect(nav.getByRole("link", { name: "Vakansiyalar" })).toBeVisible();
  await nav.getByRole("link", { name: "Vakansiyalar" }).click();
  await expect(page).toHaveURL(/\/vacancies$/);

  // Validate required fields on empty submit.
  await page.getByRole("button", { name: "Vakansiya yaratish" }).click();
  await expect(page.getByText("Lavozim nomi kamida 2 ta belgidan iborat bo'lishi kerak.")).toBeVisible();

  // Create a vacancy with two requirements.
  const jobTitle = `Backend Node.js ${run}`;
  await page.getByLabel("Lavozim nomi").fill(jobTitle);
  await page.getByLabel("Holat", { exact: true }).selectOption("PUBLISHED");
  await page.getByLabel("Vakansiya tavsifi").fill("Ko'p tenantli SaaS API va PostgreSQL RLS ishlanmalari.");

  await page.getByRole("button", { name: "Talab qo'shish" }).click();
  await page.getByLabel("Talab #1", { exact: true }).fill("TypeScript va NestJS bo'yicha 3+ yil tajriba");
  await page.locator("#new-req-weight-0").fill("4");

  await page.getByRole("button", { name: "Talab qo'shish" }).click();
  await page.getByLabel("Talab #2", { exact: true }).fill("Docker va CI/CD asoslari");
  await page.locator("#new-req-kind-1").selectOption("OPTIONAL");
  await page.locator("#new-req-weight-1").fill("2");

  await page.getByRole("button", { name: "Vakansiya yaratish" }).click();
  await expect(page.getByRole("status")).toContainText(`"${jobTitle}" vakansiyasi yaratildi.`);

  const row = page.getByRole("row").filter({ hasText: jobTitle });
  await expect(row).toContainText("E'lon qilingan");
  await expect(row).toContainText("Versiya v1");
  await expect(row).toContainText("2 ta talab");
  await expect(row).toContainText("Kiritilmagan");

  // Open detail page (/vacancies/[id]).
  await row.getByRole("link", { name: "Boshqarish" }).click();
  await expect(page).toHaveURL(/\/vacancies\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Versiya v1", { exact: true })).toBeVisible();

  // Update requirement weight to trigger version bump (v1 -> v2).
  await page.locator("#edit-req-weight-0").fill("5");
  await page.getByRole("button", { name: "Vakansiyani saqlash" }).click();
  await expect(page.getByRole("status")).toContainText("Vakansiya saqlandi (versiya v2).");
  await expect(page.getByText("Versiya v2", { exact: true })).toBeVisible();

  // Seed evaluation criteria from saved requirements and save scorecard.
  await page.getByRole("button", { name: "Talablardan mezon yaratish" }).click();
  await expect(page.getByLabel("Mezon #1 nomi", { exact: true })).toHaveValue("TypeScript va NestJS bo'yicha 3+ yil tajriba");
  await expect(page.getByLabel("Mezon #2 nomi", { exact: true })).toHaveValue("Docker va CI/CD asoslari");

  await page.getByRole("button", { name: "Mezonlarni saqlash" }).click();
  await expect(page.getByRole("status")).toContainText("Baholash mezonlari saqlandi (v1).");
  await expect(page.getByText("Mezonlar v1", { exact: true })).toBeVisible();

  // Return to list and verify scorecard status + status filter.
  await page.getByRole("link", { name: /Vakansiyalar ro'yxatiga qaytish/ }).click();
  await expect(page).toHaveURL(/\/vacancies$/);
  await expect(page.getByRole("row").filter({ hasText: jobTitle })).toContainText("Sozlangan (v1)");

  await page.getByLabel("Holat bo'yicha filtr").selectOption("CLOSED");
  await expect(page.getByText("Tanlangan holat bo'yicha vakansiyalar topilmadi.")).toBeVisible();
  await page.getByLabel("Holat bo'yicha filtr").selectOption("PUBLISHED");
  await expect(page.getByRole("row").filter({ hasText: jobTitle })).toBeVisible();

  // Verify consequential actions were recorded in Audit Logs (/audit-logs).
  await nav.getByRole("link", { name: "Audit jurnali" }).click();
  await expect(page).toHaveURL(/\/audit-logs$/);
  await page.getByLabel("Resurs turi").selectOption("scorecard");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr").first()).toContainText("Baholash mezonlarini saqlash");
});
