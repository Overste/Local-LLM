import { expect, test } from "bun:test";
import { noAnswerProblem, stoppedWithoutTrying } from "../src/commands/mcp.ts";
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

const NO_ANSWER = { text: null, error: null };

test("a model that stopped after one turn without a tool call or text is asked again", () => {
    const stats: RunStats = { ...NO_TURNS, steps: 1, outputTokens: 300, lastFinishReason: "stop" };
    expect(stoppedWithoutTrying(0, NO_ANSWER, stats)).toBe(true);
});

test("a run that searched, answered, failed or timed out is not asked again", () => {
    const searched: RunStats = { ...NO_TURNS, steps: 3, toolCalls: 2 };
    const oneTurn: RunStats = { ...NO_TURNS, steps: 1 };
    expect(stoppedWithoutTrying(0, NO_ANSWER, searched)).toBe(false);
    expect(stoppedWithoutTrying(0, { text: "In config/packages/messenger.yaml.", error: null }, oneTurn)).toBe(false);
    expect(stoppedWithoutTrying(0, { text: null, error: "Compaction produced no summary" }, oneTurn)).toBe(false);
    expect(stoppedWithoutTrying(124, NO_ANSWER, oneTurn)).toBe(false);
    expect(stoppedWithoutTrying(1, NO_ANSWER, NO_TURNS)).toBe(false);
});
