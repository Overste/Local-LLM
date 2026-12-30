import { expect, test } from "bun:test";
import { buildAgentPrompt, differenceLines, filesGivenByPlugin, measuredModelName, modelRows, questionRows, readBuildAgentRun, resultKey, variantRows } from "../src/build-agent-eval.ts";
import type { BuildAgentResult, Variant } from "../src/build-agent-eval.ts";

const QUESTION = "How fast does the pump run?";

function toEvents(events: unknown[]): string {
    return events.map((event) => JSON.stringify(event)).join("\n");
}

const STEP_FINISH = { type: "step_finish", part: { reason: "stop", tokens: { input: 900, output: 20, reasoning: 5, cache: { read: 100 } } } };
const ANSWER = { type: "text", part: { text: "The pump runs at 40, see src/pump.py." } };

function toolUse(tool: string): unknown {
    return { type: "tool_use", part: { tool, state: { status: "completed", input: {}, output: "" } } };
}

function makeResult(variant: Variant, isRight: boolean, changes: Partial<BuildAgentResult> = {}): BuildAgentResult {
    return {
        commit: "abc1234",
        model: "gemma",
        contextTokens: 32768,
        set: "linkding",
        question: "pump-speed",
        severalFiles: false,
        variant,
        attempt: 1,
        isRight,
        reason: "",
        answer: "",
        seconds: 10,
        searchSeconds: 0,
        foundFiles: [],
        stats: { steps: 2, toolCalls: 1, failedToolCalls: 0, outputTokens: 100, peakPromptTokens: 5000, lastFinishReason: "stop" },
        ...changes,
    };
}

test("buildAgentPrompt puts the found code before the question, with paths and line numbers", () => {
    const prompt = buildAgentPrompt(QUESTION, [{ path: "src/pump.py", lines: [{ number: 12, text: "PUMP_SPEED = 40" }] }]);
    expect(prompt).toContain("src/pump.py\n  12: PUMP_SPEED = 40");
    expect(prompt.indexOf("PUMP_SPEED")).toBeLessThan(prompt.indexOf(QUESTION));
});

test("buildAgentPrompt asks the same question in both variants", () => {
    const without = buildAgentPrompt(QUESTION, []);
    const withCode = buildAgentPrompt(QUESTION, [{ path: "src/pump.py", lines: [{ number: 12, text: "PUMP_SPEED = 40" }] }]);
    expect(without).toStartWith(QUESTION);
    expect(withCode).toEndWith(without);
});

test("buildAgentPrompt leaves out a search that found no code", () => {
    expect(buildAgentPrompt(QUESTION, [{ path: "logo.svg", lines: [] }])).toBe(buildAgentPrompt(QUESTION, []));
});

test("readBuildAgentRun gives the answer and how the model got there", () => {
    const run = readBuildAgentRun(toEvents([toolUse("grep"), STEP_FINISH, ANSWER, STEP_FINISH]), false);
    expect(run.answer).toBe("The pump runs at 40, see src/pump.py.");
    expect(run.noAnswerReason).toBeNull();
    expect(run.setupProblem).toBeNull();
    expect(run.changedFiles).toBe(false);
    expect(run.stats.steps).toBe(2);
    expect(run.stats.peakPromptTokens).toBe(1000);
});

test("readBuildAgentRun sees that the agent may have changed the project", () => {
    expect(readBuildAgentRun(toEvents([toolUse("edit"), STEP_FINISH, ANSWER]), false).changedFiles).toBe(true);
    expect(readBuildAgentRun(toEvents([toolUse("write"), STEP_FINISH, ANSWER]), false).changedFiles).toBe(true);
});

test("readBuildAgentRun counts a model that gives no answer as an outcome, not as a problem of the setup", () => {
    const silent = readBuildAgentRun(toEvents([STEP_FINISH]), false);
    expect(silent.noAnswerReason).toBe("stopped without an answer");
    expect(silent.setupProblem).toBeNull();

    const tooSlow = readBuildAgentRun("", true);
    expect(tooSlow.noAnswerReason).toBe("did not finish in time");
    expect(tooSlow.setupProblem).toBeNull();

    const failed = readBuildAgentRun(toEvents([ANSWER, STEP_FINISH, { type: "error", error: { message: "Compaction failed" } }]), false);
    expect(failed.noAnswerReason).toBe("stopped with an error: Compaction failed");
});

test("readBuildAgentRun reports a run that never reached the model as a problem of the setup", () => {
    expect(readBuildAgentRun("", false).setupProblem).toBe("OpenCode got no reply from the model");
    const refused = readBuildAgentRun(toEvents([{ type: "error", error: { message: "connection refused" } }]), false);
    expect(refused.setupProblem).toBe("connection refused");
});

test("resultKey differs per variant, attempt, model and commit, and not per outcome", () => {
    const result = makeResult("with_code", true);
    expect(resultKey(makeResult("with_code", false, { seconds: 99 }))).toBe(resultKey(result));
    expect(resultKey(makeResult("without_code", true))).not.toBe(resultKey(result));
    expect(resultKey(makeResult("with_code", true, { attempt: 2 }))).not.toBe(resultKey(result));
    expect(resultKey(makeResult("with_code", true, { model: "qwen" }))).not.toBe(resultKey(result));
    expect(resultKey(makeResult("with_code", true, { commit: "def5678" }))).not.toBe(resultKey(result));
});

test("the report compares only questions that each variant has answered", () => {
    const results = [
        makeResult("without_code", false),
        makeResult("with_code", true, { seconds: 14, searchSeconds: 2 }),
        // The measurement stopped before the other variant of this one.
        makeResult("without_code", true, { question: "tank-size", severalFiles: true }),
    ];
    const [header, without, withCode] = variantRows(results);
    expect(without[header.indexOf("right")]).toStartWith("0/1 ");
    expect(withCode[header.indexOf("right")]).toStartWith("1/1 ");
    expect(without[header.indexOf("several files")]).toBe("0/0");
    expect(withCode[header.indexOf("seconds")]).toBe("14.0");
    expect(withCode[header.indexOf("search seconds")]).toBe("2.0");
    expect(questionRows(results)).toEqual([
        ["project", "question", "without_code", "with_code"],
        ["linkding", "pump-speed", "0/1", "1/1"],
    ]);
});

test("differenceLines says how many more answers are right and how much time it takes", () => {
    const results = [makeResult("without_code", false), makeResult("with_code", true, { seconds: 14 })];
    expect(differenceLines(results)).toEqual(["with_code compared with without_code: +1 right of 1, +4.0 seconds per question"]);
    const worse = [makeResult("without_code", true), makeResult("with_code", false, { seconds: 7.5 })];
    expect(differenceLines(worse)).toEqual(["with_code compared with without_code: -1 right of 1, -2.5 seconds per question"]);
});

test("the report shows a variant that was measured on its own, without a comparison", () => {
    const results = [makeResult("plugin", true)];
    const [header, plugin, ...others] = variantRows(results);
    expect(plugin[header.indexOf("variant")]).toBe("plugin");
    expect(plugin[header.indexOf("right")]).toStartWith("1/1 ");
    expect(others).toEqual([]);
    expect(differenceLines(results)).toEqual([]);
});

test("filesGivenByPlugin reads the files from the session that opencode exports", () => {
    const session = {
        messages: [
            { type: "synthetic", text: "...", description: "Found code: src/pump.py, src/tank.py" },
            { type: "user", text: "Found code: not this one" },
        ],
    };
    expect(filesGivenByPlugin(JSON.stringify(session))).toEqual(["src/pump.py", "src/tank.py"]);
});

test("filesGivenByPlugin is empty when the agent got no code", () => {
    expect(filesGivenByPlugin(JSON.stringify({ messages: [{ type: "user", text: "Hello" }] }))).toEqual([]);
});

test("measuredModelName names the base model, because every agent model of Ollama has the same name", () => {
    expect(measuredModelName({ name: "agent", ollamaBase: "gemma4:e4b", reasoningEffort: null })).toBe("gemma4:e4b");
    expect(measuredModelName({ name: "agent", ollamaBase: "gemma4:e4b", reasoningEffort: "none" })).toBe("gemma4:e4b (thinking: none)");
    expect(measuredModelName({ name: "gpt-oss-120b", ollamaBase: null, reasoningEffort: null })).toBe("gpt-oss-120b");
});

test("modelRows compares the models on the runs with the plugin, best first", () => {
    const results = [
        makeResult("plugin", false, { model: "small" }),
        makeResult("without_code", true, { model: "small" }),
        makeResult("plugin", true, { model: "large", answer: "40", seconds: 20 }),
        makeResult("plugin", false, { model: "large", question: "tank-size", severalFiles: true, seconds: 40 }),
    ];
    const [header, first, second, ...others] = modelRows(results);
    expect(first[header.indexOf("model")]).toBe("large");
    expect(first[header.indexOf("right")]).toStartWith("1/2 ");
    expect(first[header.indexOf("several files")]).toBe("0/1");
    expect(first[header.indexOf("no answer")]).toBe("1");
    expect(first[header.indexOf("seconds")]).toBe("30.0");
    expect(second[header.indexOf("model")]).toBe("small");
    expect(second[header.indexOf("right")]).toStartWith("0/1 ");
    expect(others).toEqual([]);
});
