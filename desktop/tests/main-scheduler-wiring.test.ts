import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("main scheduler wiring", () => {
  it("passes scheduler ledgerRecordId into the time job executor for workflow ledger binding", () => {
    const source = readFileSync(join(__dirname, "../src/main/index.ts"), "utf8");

    expect(source).toContain("timeJobExecutor.execute(job, {");
    expect(source).toContain("ledgerRecordId: options?.ledgerRecordId");
  });
});
