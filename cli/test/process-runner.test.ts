import { expect, test } from "bun:test";
import { runCommand } from "../src/process-runner.ts";

test("a command may print more than 1 MB, such as the log of a build", () => {
    const length = 3_000_000;
    const result = runCommand(process.execPath, ["-e", `process.stdout.write("x".repeat(${length}))`]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout.length).toBe(length);
});
