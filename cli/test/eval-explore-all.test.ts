import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dir, "..", "..");

let tempDir = "";

// The evals are bash scripts, for Linux, macOS and WSL.
const testOnUnix = test.skipIf(process.platform === "win32");

// A copy of the script with three empty sets and an eval-explore.sh that only prints how it was called.
beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-explore-all-test-"));
    fs.mkdirSync(path.join(tempDir, "bin"));
    fs.copyFileSync(path.join(repoRoot, "bin", "eval-explore-all.sh"), path.join(tempDir, "bin", "eval-explore-all.sh"));
    fs.writeFileSync(
        path.join(tempDir, "bin", "eval-explore.sh"),
        '#!/usr/bin/env bash\nif [ "${EVAL_REPORT:-0}" = 1 ]; then echo "run: report"; exit; fi\n' +
            'echo "run: $(basename "$EVAL_EXPLORE_SET") $EVAL_HINTS"\n',
        { mode: 0o755 },
    );
    for (const setDir of ["eval/explore", "eval/explore-projects/linkding", "eval/explore-projects/umami"]) {
        fs.mkdirSync(path.join(tempDir, setDir), { recursive: true });
        fs.writeFileSync(path.join(tempDir, setDir, "questions.json"), "[]");
    }
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function runAll(args: string[], settings: Record<string, string>): { status: number | null; stderr: string; runs: string[] } {
    const env: Record<string, string | undefined> = { ...process.env, ...settings };
    const result = spawnSync("bash", [path.join(tempDir, "bin", "eval-explore-all.sh"), ...args], { encoding: "utf8", env });
    const runs = result.stdout.split("\n").filter((line) => line.startsWith("run: ")).map((line) => line.slice("run: ".length));
    return { status: result.status, stderr: result.stderr, runs };
}

testOnUnix("without arguments it measures each set once, then reports", () => {
    expect(runAll([], {}).runs).toEqual(["explore 0", "linkding 0", "umami 0", "report"]);
});

testOnUnix("it measures only the named sets, once for each value of EVAL_HINTS", () => {
    const result = runAll(["linkding", "umami"], { EVAL_HINTS: "0 source" });
    expect(result.runs).toEqual(["linkding 0", "umami 0", "linkding source", "umami source", "report"]);
});

testOnUnix("a wrong set or hints value stops it before the first run", () => {
    const wrongSet = runAll(["linkding", "umamii"], {});
    expect(wrongSet.status).toBe(1);
    expect(wrongSet.stderr).toContain("explore linkding umami");
    expect(wrongSet.runs).toEqual([]);

    const wrongHints = runAll(["linkding"], { EVAL_HINTS: "0 sources" });
    expect(wrongHints.status).toBe(1);
    expect(wrongHints.runs).toEqual([]);
});

testOnUnix("the test of the checks runs once for each set and has no report", () => {
    expect(runAll(["umami"], { EVAL_ORACLE: "1", EVAL_HINTS: "0 source" }).runs).toEqual(["umami 0"]);
});
