import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { searchOnlyResult } from "../src/commands/mcp.ts";

let projectDir = "";

beforeAll(() => {
    projectDir = mkdtempSync(path.join(tmpdir(), "search-only-"));
    writeFileSync(path.join(projectDir, "pump.py"), "PUMP_SPEED = 40\n\n\ndef start_pump():\n    return PUMP_SPEED\n");
});

afterAll(() => {
    rmSync(projectDir, { recursive: true, force: true });
});

test("searchOnlyResult gives the found code as its only text", async () => {
    const result = await searchOnlyResult(projectDir, "What is the speed of the pump?", null);
    expect(result.isError).toBe(false);
    expect(result.content.length).toBe(1);
    expect(result.content[0].text).toContain("pump.py\n  1: PUMP_SPEED = 40");
});

test("searchOnlyResult says so when the search finds no code", async () => {
    const result = await searchOnlyResult(projectDir, "Where are invoices printed?", null);
    expect(result.isError).toBe(false);
    expect(result.content.map((content) => content.text)).toEqual([
        "The search found no code for this question. Ask again with other words, or find the answer yourself.",
    ]);
});
