import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Variant } from "../src/build-agent-eval.ts";
import { changedFilesProblem, hasRightFiles, taskDifferenceLine, taskModelRows, taskRows, taskVariantRows } from "../src/build-agent-tasks-eval.ts";
import type { BuildAgentTaskResult } from "../src/build-agent-tasks-eval.ts";

const TASKS_DIR = path.join(import.meta.dir, "../../eval/build-agent/tasks");
const NEEDED = ["src/pump.py", "templates/pump.html"];

function makeResult(variant: Variant, isSolved: boolean, changes: Partial<BuildAgentTaskResult> = {}): BuildAgentTaskResult {
    return {
        commit: "abc1234",
        model: "gemma",
        contextTokens: 32768,
        set: "bookstack",
        question: "faster-pump",
        variant,
        attempt: 1,
        isSolved,
        hasRightFiles: isSolved,
        reason: "",
        changedFiles: [],
        seconds: 10,
        searchSeconds: 0,
        foundFiles: [],
        stats: { steps: 2, toolCalls: 1, failedToolCalls: 0, outputTokens: 100, peakPromptTokens: 5000, lastFinishReason: "stop" },
        ...changes,
    };
}

test("changedFilesProblem accepts the needed files, also with a changed test", () => {
    expect(changedFilesProblem(NEEDED, NEEDED)).toBe("");
    expect(changedFilesProblem([...NEEDED, "src/tests/test_pump.py"], NEEDED)).toBe("");
    expect(changedFilesProblem([...NEEDED, "src/pump.test.ts"], NEEDED)).toBe("");
});

test("changedFilesProblem says which file is missing or too many", () => {
    expect(changedFilesProblem([], NEEDED)).toBe("changed nothing");
    expect(changedFilesProblem(["src/pump.py"], NEEDED)).toBe("did not change templates/pump.html");
    expect(changedFilesProblem([...NEEDED, "src/latest.py"], NEEDED)).toBe("also changed src/latest.py");
});

test("hasRightFiles needs each file, and allows others", () => {
    expect(hasRightFiles(["src/pump.py"], NEEDED)).toBe(false);
    expect(hasRightFiles([...NEEDED, "src/tank.py"], NEEDED)).toBe(true);
});

test("the report compares only runs that both variants have done", () => {
    const results = [
        makeResult("without_code", false, { hasRightFiles: true }),
        makeResult("with_code", true, { seconds: 14, searchSeconds: 2 }),
        // The measurement stopped before the other variant of this one.
        makeResult("without_code", true, { attempt: 2 }),
    ];
    const [header, without, withCode] = taskVariantRows(results);
    expect(without[header.indexOf("solved")]).toStartWith("0/1 ");
    expect(without[header.indexOf("right files")]).toStartWith("1/1 ");
    expect(withCode[header.indexOf("solved")]).toStartWith("1/1 ");
    expect(withCode[header.indexOf("seconds")]).toBe("14.0");
    expect(taskRows(results)[1]).toEqual(["bookstack", "faster-pump", "0/1", "1/1", "1/1", "1/1"]);
    expect(taskDifferenceLine(results)).toBe("with_code compared with without_code: +1 solved and 0 with the right files, of 1");
});

test("taskModelRows compares the models on the runs with the found code, best first", () => {
    const results = [
        makeResult("with_code", false, { model: "small", hasRightFiles: true }),
        makeResult("without_code", true, { model: "small" }),
        makeResult("with_code", true, { model: "large", seconds: 30 }),
    ];
    const [header, first, second, ...others] = taskModelRows(results);
    expect(first[header.indexOf("model")]).toBe("large");
    expect(first[header.indexOf("solved")]).toStartWith("1/1 ");
    expect(first[header.indexOf("seconds")]).toBe("30.0");
    expect(second[header.indexOf("model")]).toBe("small");
    expect(second[header.indexOf("solved")]).toStartWith("0/1 ");
    expect(second[header.indexOf("right files")]).toStartWith("1/1 ");
    expect(others).toEqual([]);
});

test("each task has a prompt that does not name its files, a check and a solution of those files", () => {
    const taskIds = readdirSync(TASKS_DIR);
    expect(taskIds).toHaveLength(10);
    for (const id of taskIds) {
        const taskDir = path.join(TASKS_DIR, id);
        const { files, check } = JSON.parse(readFileSync(path.join(taskDir, "task.json"), "utf8"));
        const prompt = readFileSync(path.join(taskDir, "prompt.txt"), "utf8");
        const solution = readFileSync(path.join(taskDir, "solution.patch"), "utf8");
        const changedFiles = [...solution.matchAll(/^diff --git a\/(\S+) /gm)].map((match) => match[1]);
        expect(changedFiles.sort()).toEqual([...files].sort());
        expect(existsSync(path.join(taskDir, check[1]))).toBe(true);
        for (const file of files) {
            expect(prompt).not.toContain(path.basename(file));
        }
    }
});
