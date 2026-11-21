import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * B1.5b invite flows in the browser. Invitations are created through the API with a separate
 * request context (its own cookies), then opened in the page like a link from an email.
 */
const API = process.env.E2E_API_URL ?? "http://localhost:4100/api/v1";
const ORIGIN = process.env.E2E_BASE_URL ?? "http://localhost:3101";
const run = Date.now().toString(36);

async function apiAs(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: `${API}/`, extraHTTPHeaders: { origin: ORIGIN } });
}

async function registerViaApi(api: APIRequestContext, label: string) {
  const account = { email: `${label}-${run}@example.test`, password: `${label} passphrase ${run}`, fullName: label, organizationName: `${label} org ${run}` };
  const response = await api.post("auth/register", { data: account });
  expect(response.status()).toBe(201);
  return account;
}

async function inviteViaApi(api: APIRequestContext, email: string): Promise<string> {
  const response = await api.post("invitations", { data: { email, role: "RECRUITER" } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { inviteUrl: string }).inviteUrl;
}

function inviteUrlForPage(inviteUrl: string): string {
  // The API builds links for its configured HR origin; the test page runs on E2E_BASE_URL.
  const url = new URL(inviteUrl);
  return `${ORIGIN}${url.pathname}${url.hash}`;
}

/** The "Faol tashkilot" card's description (the membership list below repeats the same text). */
function activeOrganization(page: Page) {
  return page.getByRole("heading", { name: "Faol tashkilot" }).locator("xpath=following-sibling::p[1]");
}

function formAlert(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

let owner: APIRequestContext;
const ownerAccount = { organizationName: "" };

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  owner = await apiAs();
  const account = await registerViaApi(owner, "e2eowner");
  ownerAccount.organizationName = account.organizationName;
});

test.afterAll(async () => {
  await owner.dispose();
});

test("the token is removed from the address bar as soon as the page reads it", async ({ page }) => {
  const link = inviteUrlForPage(await inviteViaApi(owner, `fragment-${run}@example.test`));
  expect(link).toContain("#token=");
  await page.goto(link);
  await expect(page.getByText(`${ownerAccount.organizationName} jamoasiga taklif`)).toBeVisible();
  expect(page.url()).toBe(`${ORIGIN}/invite`);
  expect(await page.evaluate(() => window.location.hash)).toBe("");
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/[A-Za-z0-9_-]{43}/);
});

test("a new person creates an account from the invitation and lands in the inviting organization", async ({ page }) => {
  const email = `newbie-${run}@example.test`;
  await page.goto(inviteUrlForPage(await inviteViaApi(owner, email)));
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByLabel("Ism va familiya").fill("Yangi Xodim");
  await page.getByLabel("Parol (kamida 10 belgi)").fill(`newbie passphrase ${run}`);
  await page.getByRole("button", { name: "Akkaunt yaratish va qo'shilish" }).click();
  await expect(page).toHaveURL(`${ORIGIN}/`);
  await expect(page.getByText(email)).toBeVisible();
  await expect(activeOrganization(page)).toHaveText(`${ownerAccount.organizationName} · Rekruter`);
});

test("a person with an existing account logs in on the invite page, then joins", async ({ page }) => {
  const other = await apiAs();
  const existing = await registerViaApi(other, "e2eexisting");
  await other.dispose();
  await page.goto(inviteUrlForPage(await inviteViaApi(owner, existing.email)));
  await expect(page.getByText("Bu email bilan akkaunt bor")).toBeVisible();
  await page.getByLabel("Parol").fill(existing.password);
  await page.getByRole("button", { name: "Kirish va qabul qilish" }).click();
  await expect(page).toHaveURL(`${ORIGIN}/`);
  await expect(activeOrganization(page)).toHaveText(`${ownerAccount.organizationName} · Rekruter`);
});

test("someone signed in with a different email is told so and cannot accept", async ({ page }) => {
  const stranger = await apiAs();
  const account = await registerViaApi(stranger, "e2estranger");
  await stranger.dispose();
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Parol").fill(account.password);
  await page.getByRole("button", { name: "Kirish" }).click();
  await expect(page).toHaveURL(`${ORIGIN}/`);

  await page.goto(inviteUrlForPage(await inviteViaApi(owner, `intended-${run}@example.test`)));
  await expect(formAlert(page)).toContainText("Siz boshqa akkaunt bilan kirgansiz");
  await expect(page.getByRole("button", { name: "Taklifni qabul qilish" })).toHaveCount(0);
});

test("a used invitation link shows the same message as an invalid one", async ({ page }) => {
  const link = inviteUrlForPage(await inviteViaApi(owner, `once-${run}@example.test`));
  await page.goto(link);
  await page.getByLabel("Ism va familiya").fill("Bir Marta");
  await page.getByLabel("Parol (kamida 10 belgi)").fill(`once passphrase ${run}`);
  await page.getByRole("button", { name: "Akkaunt yaratish va qo'shilish" }).click();
  await expect(page).toHaveURL(`${ORIGIN}/`);

  await page.context().clearCookies();
  await page.goto(link);
  await expect(formAlert(page)).toContainText("Taklif yaroqsiz yoki muddati o'tgan");
  await page.goto(`${ORIGIN}/invite#token=${"Q".repeat(43)}`);
  await expect(formAlert(page)).toContainText("Taklif yaroqsiz yoki muddati o'tgan");
});
