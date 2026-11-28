import { describe, expect, it } from "vitest";
import { describeApiError } from "./api-client";

describe("describeApiError", () => {
  it("uses one message for wrong password and unknown email on login", () => {
    expect(describeApiError(401, { message: "Invalid email or password" }, "login").message).toBe("Email yoki parol noto'g'ri.");
  });

  it("maps validation issues to field messages without echoing values", () => {
    const error = describeApiError(400, {
      issues: [
        { path: "password", message: "must be at least 10 characters" },
        { path: "email", message: "Invalid email" },
      ],
    });
    expect(error.fields).toEqual({
      password: "Parol kamida 10 ta belgidan iborat bo'lishi kerak.",
      email: "Email manzil noto'g'ri.",
    });
  });

  it("explains a taken email on register and a rate limit with minutes", () => {
    expect(describeApiError(409, {}, "register").message).toBe("Bu email bilan akkaunt allaqachon mavjud.");
    expect(describeApiError(429, { retryAfterSeconds: 610 }).message).toContain("11 daqiqadan");
  });

  it("never shows raw server text for unexpected errors", () => {
    const error = describeApiError(500, { message: "PrismaClientKnownRequestError at /srv/app" });
    expect(error.message).not.toContain("Prisma");
    expect(describeApiError(0, null).message).toContain("Serverga ulanib bo'lmadi");
  });

  it("tolerates non-object bodies", () => {
    expect(describeApiError(400, "oops").fields).toEqual({});
    expect(describeApiError(400, null).message).toBe("Ma'lumotlarni tekshiring.");
  });

  it("has invite-specific messages that do not reveal why a token is unusable", () => {
    expect(describeApiError(400, { message: "Invitation is invalid or has expired" }, "invite").message).toContain("Taklif yaroqsiz yoki muddati o'tgan");
    expect(describeApiError(403, {}, "invite").message).toBe("Bu taklif boshqa email uchun yuborilgan.");
    expect(describeApiError(401, { code: "login_required" }, "invite").message).toContain("Avval tizimga kiring");
  });

  it("maps member and invitation management 403/404/409 responses to clear Uzbek messages", () => {
    expect(describeApiError(403, {}, "member-manage").message).toContain("ruxsat yo'q");
    expect(describeApiError(404, {}, "member-manage").message).toContain("A'zo topilmadi");
    expect(describeApiError(409, { message: "Organization must retain at least one owner" }, "member-manage").message).toContain(
      "kamida bitta egasi",
    );
    expect(describeApiError(409, { message: "This person is already a member" }, "invite-create").message).toContain(
      "allaqachon tashkilot a'zosi",
    );
    expect(
      describeApiError(409, { message: "A pending invitation for this email already exists" }, "invite-create").message,
    ).toContain("faol taklif allaqachon mavjud");
    expect(describeApiError(409, { message: "Invitation is no longer pending" }, "invite-revoke").message).toContain(
      "qabul qilingan, bekor qilingan yoki muddati tugagan",
    );
  });
});
