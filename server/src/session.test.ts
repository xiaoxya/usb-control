import { describe, expect, it } from "vitest";
import { SessionTokens, type User } from "./session.js";

const user: User = {
  id: "52ddeea0-c870-47ac-a7a6-1dbfc7f2232a",
  username: "admin",
  role: "admin",
  sessionVersion: 1,
};

describe("SessionTokens", () => {
  it("signs and verifies a bounded admin session", async () => {
    const sessions = new SessionTokens("a-production-length-secret-that-is-safe-for-tests");
    const token = await sessions.sign(user);
    await expect(sessions.verify(token)).resolves.toEqual(user);
  });

  it("rejects a token signed with a different secret", async () => {
    const signer = new SessionTokens("first-production-length-secret-for-testing-only");
    const verifier = new SessionTokens("second-production-length-secret-for-testing-only");
    await expect(verifier.verify(await signer.sign(user))).rejects.toThrow();
  });
});
