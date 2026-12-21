import { expect, test } from "bun:test";
import { noAnswerProblem } from "../src/commands/mcp.ts";
import type { RunStats } from "../src/verify-events.ts";

const NO_TURNS: RunStats = { steps: 0, toolCalls: 0, failedToolCalls: 0, outputTokens: 0, peakPromptTokens: 0, lastFinishReason: "" };

test("a run without turns says that the model never replied, with the end of stderr", () => {
    const run = { status: 1, stdout: "", stderr: "Error: connect ECONNREFUSED\n" };
    expect(noAnswerProblem(run, NO_TURNS)).toBe(
        "the local model gave no answer: OpenCode got no reply from it and exited with status 1: Error: connect ECONNREFUSED",
    );
});

test("an empty reply says what the model did in its turns", () => {
    const run = { status: 0, stdout: "", stderr: " Image local-llm-opencode Built\n" };
    const stats: RunStats = { ...NO_TURNS, steps: 1, outputTokens: 3, lastFinishReason: "stop" };
    expect(noAnswerProblem(run, stats)).toBe(
        'the local model wrote no answer text in 1 turn(s) with 0 tool call(s) and 3 output tokens, the last ended with "stop"',
    );
});
