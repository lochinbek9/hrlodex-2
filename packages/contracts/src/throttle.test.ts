import { describe, expect, it } from "vitest";
import { createOnceReporter } from "./throttle.js";

describe("createOnceReporter", () => {
  it("reports only the first error until reset", () => {
    const messages: string[] = [];
    const reporter = createOnceReporter((m) => messages.push(m));
    const err = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

    reporter.error(err);
    reporter.error(err);
    reporter.error(err);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("ECONNREFUSED");

    reporter.reset();
    reporter.error(err);
    expect(messages).toHaveLength(2);
  });

  it("does not include the error message, which may contain connection details", () => {
    const messages: string[] = [];
    const reporter = createOnceReporter((m) => messages.push(m));
    reporter.error(new Error("redis://user:secret@host failed"));
    expect(messages[0]).not.toContain("secret");
  });
});
