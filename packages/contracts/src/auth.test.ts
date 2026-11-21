import { describe, expect, it } from "vitest";
import { loginRequestSchema, registerRequestSchema } from "./auth.js";

const valid = {
  email: "  Owner@Example.TEST ",
  password: "long enough passphrase",
  fullName: "Aziza",
  organizationName: "Demo",
};

describe("auth contracts", () => {
  it("normalizes email to trimmed lower case", () => {
    expect(registerRequestSchema.parse(valid).email).toBe("owner@example.test");
  });

  it("rejects short passwords, bad emails and unknown shapes", () => {
    expect(registerRequestSchema.safeParse({ ...valid, password: "short" }).success).toBe(false);
    expect(registerRequestSchema.safeParse({ ...valid, email: "not-an-email" }).success).toBe(false);
    expect(registerRequestSchema.safeParse({ ...valid, organizationName: "   " }).success).toBe(false);
    expect(loginRequestSchema.safeParse({ email: "a@example.test", password: "x".repeat(129) }).success).toBe(false);
  });

  it("does not accept organizationId or role from the client on register", () => {
    const parsed = registerRequestSchema.parse({ ...valid, organizationId: "x", role: "OWNER" });
    expect(parsed).not.toHaveProperty("organizationId");
    expect(parsed).not.toHaveProperty("role");
  });
});
