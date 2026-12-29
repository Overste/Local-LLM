// The parts of cli/scripts/measure-claude-code.ts that need no Claude: what each session is asked,
// what its output says, whether its answer is right, and the table at the end.
import { formatShare } from "./explore-search-score.ts";

// How Claude Code may look at the project. In each of them it can search and read files itself.
//   none          without explore_code
//   explore_code  explore_code as "local-llm mcp" serves it: the local model's answer and the found code
//   search        explore_code as "local-llm mcp --search-only" serves it: only the found code
export const VARIANTS = ["none", "explore_code", "search"] as const;
export type Variant = (typeof VARIANTS)[number];

export const MCP_SERVER_NAME = "local-llm";
export const EXPLORE_TOOL_NAME = `mcp__${MCP_SERVER_NAME}__explore_code`;

const FILE_TOOLS = ["Read", "Grep", "Glob"];
const ANSWER_INSTRUCTION = "Answer in a few sentences, and name the files that the answer comes from.";
// Without this line, a session may never call the tool, and then it measures nothing.
const TOOL_INSTRUCTION =
    "For a question about this project's code, call the tool explore_code first. " +
    "Search and read files yourself only for what its result does not settle.";

export interface EvalQuestion {
    // The project the question is about, such as linkding.
    set: string;
    id: string;
    question: string;
    // Regular expressions, matched without regard to case. A right answer holds each of expect and
    // none of reject.
    expect: string[];
    reject: string[];
    // True when the answer needs code of more than one file.
    severalFiles: boolean;
}

export interface ClaudeRun {
    answer: string;
    // Why there is no usable answer, or null.
    error: string | null;
    // The model that answered, as the session itself names it.
    model: string;
    claudeCodeVersion: string;
    // Whether the session had the tool explore_code.
    hasExploreTool: boolean;
    exploreCalls: number;
    // The calls of explore_code that gave an error instead of an answer.
    failedExploreCalls: number;
    fileToolCalls: number;
    turns: number;
    seconds: number;
    // Everything the models read and wrote in all turns together. A turn reads the whole
    // conversation again, mostly from the cache, and that counts here too.
    tokens: number;
    // What these tokens cost at the prices of the API, as Claude Code estimates it.
    dollars: number;
}

// One line of the results file.
export interface EvalResult {
    commit: string;
    // As given to --model, such as sonnet.
    requestedModel: string;
    set: string;
    question: string;
    severalFiles: boolean;
    variant: Variant;
    attempt: number;
    isRight: boolean;
    // Why the answer is wrong, or empty.
    reason: string;
    run: ClaudeRun;
}

// The arguments of "claude" for one session. It starts without the user's own settings, memory and
// MCP servers, so that each session is the same except for explore_code.
export function claudeArguments(question: string, variant: Variant, model: string, mcpConfigFile: string): string[] {
    const allowedTools = [...FILE_TOOLS];
    const variantArguments: string[] = [];
    if (variant !== "none") {
        allowedTools.push(EXPLORE_TOOL_NAME);
        variantArguments.push("--mcp-config", mcpConfigFile, "--append-system-prompt", TOOL_INSTRUCTION);
    }
    return [
        "--print",
        `${question}\n\n${ANSWER_INSTRUCTION}`,
        "--model",
        model,
        "--output-format",
        "stream-json",
        // Claude Code refuses stream-json without it.
        "--verbose",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--permission-prompts",
        "none",
        "--tools",
        FILE_TOOLS.join(","),
        "--allowedTools",
        allowedTools.join(","),
        ...variantArguments,
    ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberOf(value: unknown): number {
    if (typeof value === "number") {
        return value;
    }
    return 0;
}

function textOf(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    return "";
}

// The messages of "claude --output-format stream-json", one per line.
function parseMessages(output: string): Record<string, unknown>[] {
    const messages: Record<string, unknown>[] = [];
    for (const line of output.split("\n")) {
        if (line.trim() === "") {
            continue;
        }
        try {
            const message: unknown = JSON.parse(line);
            if (isRecord(message)) {
                messages.push(message);
            }
        } catch {
            // A session that was stopped can end in the middle of a line.
        }
    }
    return messages;
}

// The content blocks of one type, such as tool_use, in a message of Claude or of a tool.
function contentBlocks(message: Record<string, unknown>, type: string): Record<string, unknown>[] {
    if (!isRecord(message.message) || !Array.isArray(message.message.content)) {
        return [];
    }
    return message.message.content.filter((block: unknown) => isRecord(block) && block.type === type);
}

// modelUsage also counts the models that a session uses besides the one that answers.
function countTokens(modelUsage: unknown): number {
    if (!isRecord(modelUsage)) {
        return 0;
    }
    let tokens = 0;
    for (const usage of Object.values(modelUsage)) {
        if (isRecord(usage)) {
            tokens += numberOf(usage.inputTokens);
            tokens += numberOf(usage.cacheReadInputTokens);
            tokens += numberOf(usage.cacheCreationInputTokens);
            tokens += numberOf(usage.outputTokens);
        }
    }
    return tokens;
}

export function parseClaudeRun(output: string): ClaudeRun {
    const run: ClaudeRun = {
        answer: "",
        error: "the session ended without a result",
        model: "",
        claudeCodeVersion: "",
        hasExploreTool: false,
        exploreCalls: 0,
        failedExploreCalls: 0,
        fileToolCalls: 0,
        turns: 0,
        seconds: 0,
        tokens: 0,
        dollars: 0,
    };
    const exploreCallIds = new Set<string>();
    for (const message of parseMessages(output)) {
        if (message.type === "system" && message.subtype === "init") {
            run.model = textOf(message.model);
            run.claudeCodeVersion = textOf(message.claude_code_version);
            run.hasExploreTool = Array.isArray(message.tools) && message.tools.includes(EXPLORE_TOOL_NAME);
        }
        if (message.type === "assistant") {
            for (const call of contentBlocks(message, "tool_use")) {
                if (call.name === EXPLORE_TOOL_NAME) {
                    run.exploreCalls += 1;
                    exploreCallIds.add(textOf(call.id));
                } else {
                    run.fileToolCalls += 1;
                }
            }
        }
        if (message.type === "user") {
            for (const toolResult of contentBlocks(message, "tool_result")) {
                if (toolResult.is_error === true && exploreCallIds.has(textOf(toolResult.tool_use_id))) {
                    run.failedExploreCalls += 1;
                }
            }
        }
        if (message.type === "result") {
            run.answer = textOf(message.result);
            run.turns = numberOf(message.num_turns);
            run.seconds = numberOf(message.duration_ms) / 1000;
            run.tokens = countTokens(message.modelUsage);
            run.dollars = numberOf(message.total_cost_usd);
            run.error = null;
            if (message.is_error === true && run.answer !== "") {
                run.error = run.answer;
            } else if (message.is_error === true || message.subtype !== "success") {
                run.error = `the session ended with ${textOf(message.subtype)}`;
            } else if (run.answer.trim() === "") {
                run.error = "the answer is empty";
            }
        }
    }
    return run;
}

// Nothing for a right answer, or else the patterns that decided it. The same check as in
// bin/eval-explore.sh.
export function answerProblem(answer: string, question: Pick<EvalQuestion, "expect" | "reject">): string {
    const problems: string[] = [];
    for (const pattern of question.expect) {
        if (!new RegExp(pattern, "i").test(answer)) {
            problems.push(`missing /${pattern}/`);
        }
    }
    for (const pattern of question.reject) {
        if (new RegExp(pattern, "i").test(answer)) {
            problems.push(`rejected /${pattern}/`);
        }
    }
    return problems.join("; ");
}

// The first, third, fifth question and so on: a choice that does not look at how hard a question is.
export function everySecond<Item>(items: Item[]): Item[] {
    return items.filter((_, index) => index % 2 === 0);
}

// The session of a result, without its outcome. A run that starts again skips the sessions it has.
export function sessionKey(session: Pick<EvalResult, "commit" | "requestedModel" | "set" | "question" | "variant" | "attempt">): string {
    return [session.commit, session.requestedModel, session.set, session.question, session.variant, session.attempt].join(" ");
}

// The results of the questions that every variant has answered, so that the variants are compared on
// the same questions, also when a run stopped halfway.
export function comparableResults(results: EvalResult[], variants: Variant[]): EvalResult[] {
    const variantsOfQuestion = new Map<string, Set<Variant>>();
    const questionKey = (result: EvalResult): string => `${result.set} ${result.question} ${result.attempt}`;
    for (const result of results) {
        const answeredBy = variantsOfQuestion.get(questionKey(result)) ?? new Set<Variant>();
        answeredBy.add(result.variant);
        variantsOfQuestion.set(questionKey(result), answeredBy);
    }
    return results.filter((result) => variantsOfQuestion.get(questionKey(result))?.size === variants.length);
}

function sum(numbers: number[]): number {
    let total = 0;
    for (const number of numbers) {
        total += number;
    }
    return total;
}

function formatRight(results: EvalResult[]): string {
    const right = results.filter((result) => result.isRight).length;
    return `${right}/${results.length}`;
}

// Such as "-31%" for a variant that needs 31% less than the sessions without explore_code.
function formatDifference(value: number, valueWithout: number): string {
    if (valueWithout === 0) {
        return "-";
    }
    const percentage = Math.round((100 * (value - valueWithout)) / valueWithout);
    if (percentage > 0) {
        return `+${percentage}%`;
    }
    return `${percentage}%`;
}

// Of the questions of a variant, how many took fewer tokens than the same question without
// explore_code. One long session can move the average, but not this count.
function countCheaper(ofVariant: EvalResult[], without: EvalResult[]): number {
    let cheaper = 0;
    for (const result of ofVariant) {
        const same = without.find((other) => other.set === result.set && other.question === result.question && other.attempt === result.attempt);
        if (same !== undefined && result.run.tokens < same.run.tokens) {
            cheaper += 1;
        }
    }
    return cheaper;
}

// The table of one commit and model. Each cell after the counts is the average of one question.
export function reportRows(results: EvalResult[]): string[][] {
    const variants = VARIANTS.filter((variant) => results.some((result) => result.variant === variant));
    const compared = comparableResults(results, variants);
    const rows = [["variant", "right", "one file", "several files", "tokens", "", "fewer tokens", "dollars", "", "turns", "seconds", "called explore_code", "failed calls"]];
    const without = compared.filter((result) => result.variant === "none");
    const tokensWithout = sum(without.map((result) => result.run.tokens));
    const dollarsWithout = sum(without.map((result) => result.run.dollars));
    for (const variant of variants) {
        const ofVariant = compared.filter((result) => result.variant === variant);
        if (ofVariant.length === 0) {
            continue;
        }
        const tokens = sum(ofVariant.map((result) => result.run.tokens));
        const dollars = sum(ofVariant.map((result) => result.run.dollars));
        const turns = sum(ofVariant.map((result) => result.run.turns));
        const seconds = sum(ofVariant.map((result) => result.run.seconds));
        const sessionsWithCall = ofVariant.filter((result) => result.run.exploreCalls > 0).length;
        let tokenDifference = "";
        let dollarDifference = "";
        let cheaper = "";
        if (variant !== "none") {
            tokenDifference = formatDifference(tokens, tokensWithout);
            dollarDifference = formatDifference(dollars, dollarsWithout);
            cheaper = `${countCheaper(ofVariant, without)}/${ofVariant.length}`;
        }
        rows.push([
            variant,
            formatShare(ofVariant.filter((result) => result.isRight).length, ofVariant.length),
            formatRight(ofVariant.filter((result) => !result.severalFiles)),
            formatRight(ofVariant.filter((result) => result.severalFiles)),
            String(Math.round(tokens / ofVariant.length)),
            tokenDifference,
            cheaper,
            (dollars / ofVariant.length).toFixed(3),
            dollarDifference,
            (turns / ofVariant.length).toFixed(1),
            (seconds / ofVariant.length).toFixed(0),
            `${sessionsWithCall}/${ofVariant.length}`,
            String(sum(ofVariant.map((result) => result.run.failedExploreCalls))),
        ]);
    }
    return rows;
}
