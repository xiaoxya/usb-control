import { describe, expect, it } from "vitest";
import { policyStatusSchema } from "./client-policy.js";

const validStatus = {
  clientId: "52ddeea0-c870-47ac-a7a6-1dbfc7f2232a",
  apiKey: "client-api-key",
  state: "enabled" as const,
};

describe("policyStatusSchema", () => {
  it("accepts the null detail sent after a successful Windows policy change", () => {
    expect(policyStatusSchema.parse({ ...validStatus, detail: null })).toEqual(validStatus);
  });

  it("accepts a bounded failure detail", () => {
    expect(policyStatusSchema.parse({ ...validStatus, state: "enable_failed", detail: "Access denied" }))
      .toMatchObject({ state: "enable_failed", detail: "Access denied" });
  });

  it("rejects oversized details", () => {
    expect(() => policyStatusSchema.parse({ ...validStatus, detail: "x".repeat(1001) })).toThrow();
  });
});
