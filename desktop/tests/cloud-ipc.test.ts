import { describe, expect, it, vi } from "vitest";

import { createCloudApiUnavailableError, isCloudApiUnavailableError } from "../src/main/ipc/cloud";

describe("cloud ipc errors", () => {
  it("recognizes refused fetch failures as cloud-api unavailable", () => {
    const error = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:43210"), {
        code: "ECONNREFUSED",
      }),
    });

    expect(isCloudApiUnavailableError(error)).toBe(true);
  });

  it("formats unavailable cloud-api errors with endpoint context", () => {
    const error = createCloudApiUnavailableError("http://localhost:43210/api", "/skills");

    expect(error.message).toContain("cloud-api 未连接");
    expect(error.message).toContain("http://localhost:43210/api/skills");
  });
});
