import { describe, expect, it } from "vitest";
import { digest, hashSecret, verifySecret } from "./security.js";

describe("secret helpers", () => {
  it("verifies the original secret but not a different one", () => {
    const stored = hashSecret("correct horse battery staple");
    expect(verifySecret("correct horse battery staple", stored)).toBe(true);
    expect(verifySecret("incorrect", stored)).toBe(false);
  });
  it("produces stable digests for API-key lookups", () => {
    expect(digest("key")).toBe(digest("key"));
  });
});
