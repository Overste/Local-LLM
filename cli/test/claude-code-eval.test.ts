import { expect, test } from "bun:test";
import {
    claudeArguments,
    everySecond,
    EXPLORE_TOOL_NAME,
    parseClaudeRun,
    reportRows,
    sessionKey,
} from "../src/claude-code-eval.ts";
import type { EvalResult, Variant } from "../src/claude-code-eval.ts";
import { answerProblem, comparableResults } from "../src/eval-questions.ts";

// What "claude --output-format stream-json" prints for a session that calls explore_code, reads a
// file and answers.
const SESSION_MESSAGES = [
    { type: "system", subtype: "init", model: "claude-sonnet", claude_code_version: "2.1.358", tools: ["Read", EXPLORE_TOOL_NAME] },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "call-1", name: EXPLORE_TOOL_NAME, input: {} }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "call-1", content: "No answer", is_error: true }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "call-2", name: "Read", input: {} }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "call-2", content: "File not found", is_error: true }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "The pump runs at 40." }] } },
    {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "The pump runs at 40.",
        num_turns: 3,
        duration_ms: 12500,
        total_cost_usd: 0.02,
        modelUsage: {
            "claude-sonnet": { inputTokens: 10, cacheReadInputTokens: 1000, cacheCreationInputTokens: 200, outputTokens: 30 },
            "claude-haiku": { inputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 1 },
        },
    },
];

function toOutput(messages: unknown[]): string {
    return messages.map((message) => JSON.stringify(message)).join("\n");
}

test("claudeArguments gives explore_code only to the variants that measure it", () => {
    const without = claudeArguments("How fast is the pump?", "none", "sonnet", "/runs/mcp.json");
    expect(without).not.toContain("--mcp-config");
    expect(without).not.toContain("--append-system-prompt");
    expect(without[without.indexOf("--allowedTools") + 1]).toBe("Read,Grep,Glob");

    for (const variant of ["explore_code", "search"] as const) {
        const withTool = claudeArguments("How fast is the pump?", variant, "sonnet", "/runs/mcp.json");
        expect(withTool[withTool.indexOf("--mcp-config") + 1]).toBe("/runs/mcp.json");
        expect(withTool[withTool.indexOf("--allowedTools") + 1]).toBe(`Read,Grep,Glob,${EXPLORE_TOOL_NAME}`);
    }
});

test("claudeArguments asks the same question in each variant, without the user's own settings", () => {
    const without = claudeArguments("How fast is the pump?", "none", "sonnet", "/runs/mcp.json");
    const withTool = claudeArguments("How fast is the pump?", "search", "sonnet", "/runs/mcp.json");
    expect(without[1]).toStartWith("How fast is the pump?\n");
    expect(withTool[1]).toBe(without[1]);
    expect(without[without.indexOf("--setting-sources") + 1]).toBe("");
});

test("parseClaudeRun gives the answer, the tokens of all models and the tool calls", () => {
    expect(parseClaudeRun(toOutput(SESSION_MESSAGES))).toEqual({
        answer: "The pump runs at 40.",
        error: null,
        model: "claude-sonnet",
        claudeCodeVersion: "2.1.358",
        hasExploreTool: true,
        exploreCalls: 1,
        failedExploreCalls: 1,
        fileToolCalls: 1,
        turns: 3,
        seconds: 12.5,
        tokens: 1246,
        dollars: 0.02,
    });
});

test("parseClaudeRun gives an error for a session that ended without a result", () => {
    const output = `${toOutput(SESSION_MESSAGES.slice(0, 2))}\n{"type":"assis`;
    expect(parseClaudeRun(output).error).toBe("the session ended without a result");
    expect(parseClaudeRun("").error).toBe("the session ended without a result");
});

test("parseClaudeRun gives what Claude Code says about an error, such as a usage limit", () => {
    const limit = { type: "result", subtype: "success", is_error: true, result: "You have hit your limit" };
    expect(parseClaudeRun(toOutput([limit])).error).toBe("You have hit your limit");
    const turns = { type: "result", subtype: "error_max_turns", is_error: true };
    expect(parseClaudeRun(toOutput([turns])).error).toBe("the session ended with error_max_turns");
});

test("parseClaudeRun gives an error for an empty answer", () => {
    const empty = { type: "result", subtype: "success", is_error: false, result: " " };
    expect(parseClaudeRun(toOutput([empty])).error).toBe("the answer is empty");
});

test("answerProblem names each missing and each rejected pattern", () => {
    const question = { expect: ["\\b40\\b", "PUMP_SPEED"], reject: ["valve"] };
    expect(answerProblem("pump_speed is 40", question)).toBe("");
    expect(answerProblem("the valve is at 41", question)).toBe("missing /\\b40\\b/; missing /PUMP_SPEED/; rejected /valve/");
});

test("everySecond takes the first, the third and so on", () => {
    expect(everySecond(["a", "b", "c", "d", "e"])).toEqual(["a", "c", "e"]);
});

function result(question: string, variant: Variant, isRight: boolean, tokens: number, severalFiles = false): EvalResult {
    const run = { ...parseClaudeRun(toOutput(SESSION_MESSAGES)), tokens };
    if (variant === "none") {
        run.exploreCalls = 0;
        run.failedExploreCalls = 0;
    }
    return { commit: "abc1234", requestedModel: "sonnet", set: "plant", question, severalFiles, variant, attempt: 1, isRight, reason: "", run };
}

test("sessionKey tells apart sessions of another variant, attempt, model or commit", () => {
    const session = result("pump-speed", "none", true, 100);
    const others = [
        { ...session, variant: "search" as const },
        { ...session, attempt: 2 },
        { ...session, requestedModel: "opus" },
        { ...session, commit: "def5678" },
    ];
    expect(new Set([session, ...others].map(sessionKey)).size).toBe(5);
    const sameSession = { ...session, isRight: false };
    expect(sessionKey(sameSession)).toBe(sessionKey(session));
});

test("comparableResults leaves out a question that a variant has not answered yet", () => {
    const results = [result("pump-speed", "none", true, 100), result("pump-speed", "search", true, 60), result("valve", "none", true, 900)];
    expect(comparableResults(results, ["none", "search"]).map((entry) => entry.question)).toEqual(["pump-speed", "pump-speed"]);
});

test("reportRows compares the right answers and the tokens with the sessions without explore_code", () => {
    const rows = reportRows([
        result("pump-speed", "none", true, 1000),
        result("pump-stop", "none", false, 3000, true),
        result("pump-speed", "search", true, 1500),
        result("pump-stop", "search", true, 500, true),
        // Not in the table: the variant search has no answer to it.
        result("valve", "none", true, 90000),
    ]);
    const cells = rows.map((row) => row.filter((_, column) => [0, 2, 3, 4, 5, 6, 11, 12].includes(column)));
    expect(cells).toEqual([
        ["variant", "one file", "several files", "tokens", "", "fewer tokens", "called explore_code", "failed calls"],
        ["none", "1/1", "0/1", "2000", "", "", "0/2", "0"],
        ["search", "1/1", "1/1", "1000", "-50%", "1/2", "2/2", "2"],
    ]);
});
