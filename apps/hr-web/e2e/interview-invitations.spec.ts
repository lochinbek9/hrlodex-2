import { expect, request, test, type APIRequestContext } from "@playwright/test";

/**
 * B2.2 Cross-Portal Playwright E2E coverage:
 * 1. HR (`OWNER`) configures deterministic interview questions on `/vacancies/[id]`, adds a candidate,
 *    and obtains a copyable `#token=...` Candidate Portal link.
 * 2. Candidate opens the `#token=...` link in an isolated browser context (`:3102`), verifies immediate
 *    URL fragment removal, `HttpOnly` cookie isolation, separate `RECORDING_CONSENT` & `AI_PROCESSING_CONSENT`
 *    validation/submission, session persistence across reload, interview start (`Question 1`), and consent withdrawal.
 * 3. Replaying the already-consumed `#token=...` link in another browser context is rejected with generic error.
 */
const API = process.env.E2E_API_URL ?? "http://localhost:4100/api/v1";
const HR_ORIGIN = process.env.E2E_BASE_URL ?? "http://localhost:3101";
const CANDIDATE_ORIGIN = process.env.E2E_CANDIDATE_BASE_URL ?? "http://localhost:3102";
const run = `iv${Date.now().toString(36)}`;

interface Credentials {
  email: string;
  password: string;
  fullName: string;
  organizationName: string;
}

let ownerApi: APIRequestContext;
let ownerCreds: Credentials;

test.beforeAll(async () => {
  ownerApi = await request.newContext({
    baseURL: `${API}/`,
    extraHTTPHeaders: { origin: HR_ORIGIN },
  });
  ownerCreds = {
    email: `iv-e2e-owner-${run}@example.test`,
    password: `iv owner passphrase ${run}`,
    fullName: "Nigora InterviewOwner",
    organizationName: `Interview Org ${run}`,
  };
  const regRes = await ownerApi.post("auth/register", { data: ownerCreds });
  expect(regRes.status()).toBe(201);
});

test.afterAll(async () => {
  await ownerApi?.dispose();
});

test("HR configures deterministic questions & invites candidate; candidate claims #token link, consents, starts Q1, blocks replay, and withdraws consent", async ({
  browser,
  page,
}) => {
  // 1. Seed a PUBLISHED vacancy + evaluation criterion via API, then configure questions & invite candidate in HR UI!
  const jobRes = await ownerApi.post("jobs", {
    data: {
      title: `Fullstack Engineer ${run}`,
      description: "TypeScript va PostgreSQL suhbati",
      status: "PUBLISHED",
      requirements: [{ text: "PostgreSQL RLS", kind: "MANDATORY", weight: 4 }],
    },
  });
  expect(jobRes.status()).toBe(201);
  const job = (await jobRes.json()) as { id: string; title: string; requirements: { id: string }[] };

  const scRes = await ownerApi.put(`jobs/${job.id}/scorecard`, {
    data: {
      name: "Asosiy texnik mezonlar",
      criteria: [{ name: "PostgreSQL RLS bilimi", weight: 4, jobRequirementId: job.requirements[0]!.id }],
    },
  });
  expect(scRes.status()).toBe(200);

  // HR logs in on HR Workspace (:3101) and opens /vacancies/[id].
  await page.goto("/login");
  await page.getByLabel("Email").fill(ownerCreds.email);
  await page.getByLabel("Parol").fill(ownerCreds.password);
  await page.getByRole("button", { name: "Kirish" }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto(`/vacancies/${job.id}`);
  await expect(page.getByRole("heading", { name: "Intervyu savollari" })).toBeVisible();

  // Configure 2 deterministic questions in the UI.
  await page.getByRole("button", { name: "Savol qo'shish" }).click();
  await page.getByLabel("Savol #1 matni", { exact: true }).fill(
    "PostgreSQL RLS ko'p tenantli tizimda ma'lumotlarni qanday himoya qiladi?",
  );
  await page.getByRole("button", { name: "Savol qo'shish" }).click();
  await page.getByLabel("Savol #2 matni", { exact: true }).fill(
    "Tranzaksiya va indeks optimizatsiyasi bo'yicha tajribangizni so'zlab bering.",
  );
  await page.getByRole("button", { name: "Savollarni saqlash" }).click();
  await expect(page.getByRole("status")).toContainText("Intervyu savollari saqlandi (v1).");

  // Add a candidate and generate a one-time candidate interview link.
  const candEmail = `cand-portal-${run}@example.test`;
  await page.getByLabel("Nomzod ism va familiyasi").fill("Sardor Nomzod");
  await page.getByLabel("Nomzod emaili").fill(candEmail);
  await page.getByRole("button", { name: "Nomzodni qo'shish" }).click();
  await expect(page.getByRole("status")).toContainText("Sardor Nomzod vakansiyaga qo'shildi.");

  const candRow = page.getByRole("row").filter({ hasText: candEmail });
  await candRow.getByRole("button", { name: "Suhbat yaratish" }).click();
  await expect(page.getByRole("status")).toContainText("Suhbat sessiyasi va bir martalik havola yaratildi.");

  const inviteInput = page.getByLabel("Bir martalik nomzod suhbat havolasi");
  const inviteUrl = await inviteInput.inputValue();
  expect(inviteUrl).toContain(`${CANDIDATE_ORIGIN}/interview#token=`);

  // 2. Candidate opens the invite link in a clean, isolated browser context on Candidate Portal (:3102).
  const candidateContext = await browser.newContext();
  const candPage = await candidateContext.newPage();
  try {
    await candPage.goto(inviteUrl);

    // Fragment token is immediately stripped from the address bar, and cookie is HttpOnly (unreadable by JS).
    await expect(candPage).toHaveURL(`${CANDIDATE_ORIGIN}/interview`);
    await expect(candPage.getByRole("heading", { name: job.title })).toBeVisible();
    await expect(candPage.getByText(ownerCreds.organizationName)).toBeVisible();
    expect(await candPage.evaluate(() => document.cookie)).toBe("");

    // Submitting without checking BOTH separate consents shows an error and stays on consent step.
    await candPage.getByRole("button", { name: "Rozilik berish va davom etish" }).click();
    await expect(candPage.locator('p[role="alert"]')).toContainText("ikkala rozilik bandini ham belgilang");

    const checkboxes = candPage.locator('input[type="checkbox"]');
    await expect(checkboxes).toHaveCount(2);
    await checkboxes.nth(0).check();
    await candPage.getByRole("button", { name: "Rozilik berish va davom etish" }).click();
    await expect(candPage.locator('p[role="alert"]')).toContainText("ikkala rozilik bandini ham belgilang");

    // Check second consent as well -> transitions to CONSENTED.
    await checkboxes.nth(1).check();
    await candPage.getByRole("button", { name: "Rozilik berish va davom etish" }).click();
    await expect(candPage.getByRole("heading", { name: "Rozilik tasdiqlandi" })).toBeVisible();

    // Reloading without `#token` seamlessly resumes via `hrlodex_candidate_session` cookie!
    await candPage.reload();
    await expect(candPage.getByRole("heading", { name: "Rozilik tasdiqlandi" })).toBeVisible();

    // Start the interview -> unlocks Question 1 in exact deterministic order!
    await candPage.getByRole("button", { name: "Suhbatni boshlash" }).click();
    await expect(candPage.getByRole("heading", { name: "Savol 1 / 2" })).toBeVisible();
    await expect(
      candPage.getByText("PostgreSQL RLS ko'p tenantli tizimda ma'lumotlarni qanday himoya qiladi?"),
    ).toBeVisible();

    // 3. Replay check in a third browser context: already-consumed `#token` link is rejected!
    const replayContext = await browser.newContext();
    const replayPage = await replayContext.newPage();
    try {
      await replayPage.goto(inviteUrl);
      await expect(replayPage).toHaveURL(`${CANDIDATE_ORIGIN}/interview`);
      await expect(replayPage.getByRole("heading", { name: "Suhbatga kirib bo'lmadi" })).toBeVisible();
      await expect(replayPage.locator('p[role="alert"]')).toContainText(
        "yaroqsiz, allaqachon ishlatilgan yoki muddati tugagan",
      );
    } finally {
      await replayContext.close();
    }

    // 4. Candidate withdraws consent -> interview cancels and session closes.
    await candPage.getByRole("button", { name: "Rozilikni qaytarib olish" }).click();
    await expect(candPage.getByRole("heading", { name: "Rozilik qaytarib olindi" })).toBeVisible();
  } finally {
    await candidateContext.close();
  }

  // HR refreshes applications on /vacancies/[id] and sees `Bekor qilingan`.
  await page.getByRole("button", { name: "Yangilash" }).click();
  await expect(page.getByRole("row").filter({ hasText: candEmail })).toContainText("Bekor qilingan");
});
