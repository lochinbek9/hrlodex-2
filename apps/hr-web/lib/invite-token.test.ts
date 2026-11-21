import { describe, expect, it } from "vitest";
import { takeInviteToken } from "./invite-token";

const token = "A".repeat(20) + "b_-".repeat(7) + "Z".repeat(2);

function fakeHistory() {
  const calls: unknown[][] = [];
  return { calls, history: { state: { keep: 1 }, replaceState: (...args: unknown[]) => calls.push(args) } as unknown as History & { calls: unknown[][] } };
}

describe("takeInviteToken", () => {
  it("returns the token and immediately removes the fragment from the URL", () => {
    const { calls, history } = fakeHistory();
    expect(token).toHaveLength(43);
    expect(takeInviteToken({ hash: `#token=${token}`, pathname: "/invite", search: "" }, history)).toBe(token);
    expect(calls).toEqual([[{ keep: 1 }, "", "/invite"]]);
  });

  it("keeps the query string but drops the fragment", () => {
    const { calls, history } = fakeHistory();
    takeInviteToken({ hash: `#token=${token}`, pathname: "/invite", search: "?lang=uz" }, history);
    expect(calls[0]?.[2]).toBe("/invite?lang=uz");
  });

  it("clears a malformed fragment too and returns null", () => {
    const { calls, history } = fakeHistory();
    expect(takeInviteToken({ hash: "#token=short", pathname: "/invite", search: "" }, history)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("does nothing without a fragment", () => {
    const { calls, history } = fakeHistory();
    expect(takeInviteToken({ hash: "", pathname: "/invite", search: "" }, history)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
