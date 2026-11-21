import { expect, test, type Page } from "@playwright/test";

const run = Date.now().toString(36);
const user = {
  fullName: "E2E Demo",
  organizationName: `E2E Kompaniya ${run}`,
  email: `e2e-${run}@example.test`,
  password: `e2e passphrase ${run}`,
};

async function fillRegister(page: Page, overrides: Partial<typeof user> = {}) {
  const values = { ...user, ...overrides };
  await page.getByLabel("Ism va familiya").fill(values.fullName);
  await page.getByLabel("Tashkilot nomi").fill(values.organizationName);
  await page.getByLabel("Email").fill(values.email);
  await page.getByLabel("Parol (kamida 10 belgi)").fill(values.password);
}

/** The form's error box (Next.js also renders an empty role="alert" route announcer outside <main>). */
function formAlert(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Parol").fill(password);
  await page.getByRole("button", { name: "Kirish" }).click();
}

test.describe.configure({ mode: "serial" });

test("an anonymous visitor is sent from / to /login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "HR Workspace'ga kirish" })).toBeVisible();
});

test("register shows a field error for a short password and sends nothing", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/auth/register")) requests.push(request.url());
  });
  await page.goto("/register");
  await fillRegister(page, { password: "short" });
  await page.getByRole("button", { name: "Ro'yxatdan o'tish" }).click();
  await expect(page.getByText("Parol kamida 10 ta belgidan iborat bo'lishi kerak.")).toBeVisible();
  await expect(page.getByLabel("Parol (kamida 10 belgi)")).toHaveAttribute("aria-invalid", "true");
  expect(requests).toEqual([]);
});

test("register creates the account and organization, then opens the workspace", async ({ page }) => {
  await page.goto("/register");
  await fillRegister(page);
  await page.getByRole("button", { name: "Ro'yxatdan o'tish" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(user.email)).toBeVisible();
  await expect(page.getByText(`${user.organizationName} · Egasi`)).toBeVisible();
});

test("the session token is not readable by page scripts and nothing is put in web storage", async ({ page, context }) => {
  await login(page, user.email, user.password);
  await expect(page.getByText(user.email)).toBeVisible();
  const visible = await page.evaluate(() => ({
    cookie: document.cookie.includes("hrlodex_hr_session"),
    local: Object.keys(localStorage).filter((k) => /hrlodex|session|token/i.test(k)),
    session: Object.keys(sessionStorage),
  }));
  expect(visible).toEqual({ cookie: false, local: [], session: [] });
  const cookie = (await context.cookies()).find((c) => c.name === "hrlodex_hr_session");
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe("Lax");
});

test("registering the same email again shows the conflict message", async ({ page }) => {
  await page.goto("/register");
  await fillRegister(page, { email: user.email.toUpperCase() });
  await page.getByRole("button", { name: "Ro'yxatdan o'tish" }).click();
  await expect(formAlert(page)).toHaveText("Bu email bilan akkaunt allaqachon mavjud.");
  await expect(page).toHaveURL(/\/register$/);
});

test("a wrong password and an unknown email give the same message", async ({ page }) => {
  await login(page, user.email, "wrong passphrase here");
  await expect(formAlert(page)).toHaveText("Email yoki parol noto'g'ri.");
  await login(page, `nobody-${run}@example.test`, "whatever passphrase");
  await expect(formAlert(page)).toHaveText("Email yoki parol noto'g'ri.");
});

test("logout ends the session: / goes back to /login", async ({ page }) => {
  await login(page, user.email, user.password);
  await expect(page.getByText(user.email)).toBeVisible();
  await page.getByRole("button", { name: "Chiqish" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("too many wrong passwords lock the email with a rate-limit message", async ({ page }) => {
  // The successful login in the previous test reset this email's counter; the limit is 5 per 15 minutes.
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) {
    await page.goto("/login");
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Parol").fill(`wrong passphrase ${i}`);
    const response = page.waitForResponse((r) => r.url().endsWith("/auth/login"));
    await page.getByRole("button", { name: "Kirish" }).click();
    statuses.push((await response).status());
  }
  expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  await expect(formAlert(page)).toContainText("Juda ko'p urinish");
});
