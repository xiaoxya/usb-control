import { describe, expect, it } from "vitest";
import { copyRequestSchema } from "./copy-request.js";

describe("copyRequestSchema", () => {
  const request = {
    clientId: "52ddeea0-c870-47ac-a7a6-1dbfc7f2232a",
    requestToken: "request-token-that-is-long-enough",
    volumeRoot: "E:\\",
    sourcePath: "C:\\Users\\Finance\\Documents\\report.xlsx",
    destinationPath: "E:\\Approved copies",
  };

  it("accepts a bounded USB copy request", () => {
    expect(copyRequestSchema.parse(request)).toMatchObject(request);
  });

  it("rejects a non-drive volume root", () => {
    expect(() => copyRequestSchema.parse({ ...request, volumeRoot: "\\\\server\\share" })).toThrow();
  });

  it("rejects a destination outside of the claimed USB volume", () => {
    expect(() => copyRequestSchema.parse({ ...request, destinationPath: "C:\\Users\\Finance\\Documents" })).toThrow();
  });
});
