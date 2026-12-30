// The parts of cli/scripts/measure-build-agent.ts that need no model: what the build agent is asked,
// how its run ended, and the tables at the end.
import type { SearchHit } from "../../opencode/config/search/explore-search.ts";
import { filesOfFoundCodeTitle, foundCodeBeforeRequest } from "../../opencode/config/search/found-code.ts";
import type { ModelSettings } from "./config.ts";
import { comparableResults, sum } from "./eval-questions.ts";
import { formatShare } from "./explore-search-score.ts";
import { parseRunAnswer, parseRunStats, parseSessionId, parseToolUses } from "./verify-events.ts";
import type { RunStats } from "./verify-events.ts";

// What the build agent gets. In each it can search and read files itself.
//   without_code  only the question
//   with_code     first the code that the search of explore-search.ts finds, then the question, as
//                 one message of this measurement
//   plugin        only the question, and the plugin found-code.ts adds the code, as in daily use
export const VARIANTS = ["without_code", "with_code", "plugin"] as const;
export type Variant = (typeof VARIANTS)[number];

const ANSWER_INSTRUCTION = "Answer in a few sentences, and name the files that the answer comes from. Do not change any file.";
const TOOLS_THAT_CHANGE_FILES = ["edit", "write"];

export interface BuildAgentRun {
    // OpenCode's id of the session, or null when it started none.
    sessionId: string | null;
    answer: string;
    // Why the agent gave no answer, or null. A model that thinks and stops, or that does not finish
    // in time, is an outcome to measure.
    noAnswerReason: string | null;
    // Why the model was never reached, or null. Such a run says nothing about the model.
    setupProblem: string | null;
    changedFiles: boolean;
    stats: RunStats;
}

// One line of the results file.
export interface BuildAgentResult {
    commit: string;
    model: string;
    contextTokens: number;
    set: string;
    question: string;
    severalFiles: boolean;
    variant: Variant;
    attempt: number;
    isRight: boolean;
    // Why the answer is wrong, or empty.
    reason: string;
    answer: string;
    // The search included.
    seconds: number;
    searchSeconds: number;
    // The files that the search gave the agent, best first.
    foundFiles: string[];
    stats: RunStats;
}

export function buildAgentPrompt(question: string, hits: SearchHit[]): string {
    return withFoundCode(`${question}\n\n${ANSWER_INSTRUCTION}`, hits);
}

// hits is empty for without_code, and when the search finds nothing.
export function withFoundCode(request: string, hits: SearchHit[]): string {
    const code = foundCodeBeforeRequest(hits);
    if (code === null) {
        return request;
    }
    return `${code}\n${request}`;
}

// timedOut is true when the time limit ended the run.
export function readBuildAgentRun(eventsJsonl: string, timedOut: boolean): BuildAgentRun {
    const { text, error } = parseRunAnswer(eventsJsonl);
    const stats = parseRunStats(eventsJsonl);
    const toolUses = parseToolUses(eventsJsonl);
    const run: BuildAgentRun = {
        sessionId: parseSessionId(eventsJsonl),
        answer: text ?? "",
        noAnswerReason: null,
        setupProblem: null,
        changedFiles: toolUses.some((toolUse) => TOOLS_THAT_CHANGE_FILES.includes(toolUse.tool)),
        stats,
    };
    if (timedOut) {
        run.noAnswerReason = "did not finish in time";
    } else if (stats.steps === 0) {
        run.setupProblem = error ?? "OpenCode got no reply from the model";
    } else if (error !== null) {
        run.noAnswerReason = `stopped with an error: ${error}`;
    } else if (text === null) {
        run.noAnswerReason = "stopped without an answer";
    }
    return run;
}

// The files whose code the plugin found-code.ts gave the agent, from the output of "opencode session
// export". The events of a run do not hold them.
export function filesGivenByPlugin(exportedSession: string): string[] {
    const session: { messages: { type: string; description?: string }[] } = JSON.parse(exportedSession);
    for (const message of session.messages) {
        if (message.type !== "synthetic" || message.description === undefined) {
            continue;
        }
        const files = filesOfFoundCodeTitle(message.description);
        if (files !== null) {
            return files;
        }
    }
    return [];
}

// The name of the model in the results. For Ollama that is the model that "up" builds the agent model
// from: the agent model itself has the same name for every base model. How long it thinks is part of the
// name, because the same model is measured with several values.
export function measuredModelName(model: Pick<ModelSettings, "name" | "ollamaBase" | "reasoningEffort">): string {
    const name = model.ollamaBase ?? model.name;
    if (model.reasoningEffort === null) {
        return name;
    }
    return `${name} (thinking: ${model.reasoningEffort})`;
}

// The run of a result, without its outcome. A measurement that starts again skips the runs it has.
export function resultKey(
    result: Pick<BuildAgentResult, "commit" | "model" | "contextTokens" | "set" | "question" | "variant" | "attempt">,
): string {
    return [result.commit, result.model, result.contextTokens, result.set, result.question, result.variant, result.attempt].join(" ");
}

function countRight(results: BuildAgentResult[]): number {
    return results.filter((result) => result.isRight).length;
}

function rightOfAll(results: BuildAgentResult[]): string {
    return `${countRight(results)}/${results.length}`;
}

export function average(numbers: number[]): number {
    if (numbers.length === 0) {
        return 0;
    }
    return sum(numbers) / numbers.length;
}

// The variants that were measured, in the order of VARIANTS.
function measuredVariants(results: BuildAgentResult[]): Variant[] {
    return VARIANTS.filter((variant) => results.some((result) => result.variant === variant));
}

// One row per variant. Each cell after the counts is the average of one run.
export function variantRows(results: BuildAgentResult[]): string[][] {
    const variants = measuredVariants(results);
    const compared = comparableResults(results, variants);
    const sets = [...new Set(compared.map((result) => result.set))];
    const rows = [["variant", "right", ...sets, "one file", "several files", "seconds", "search seconds", "turns", "tool calls", "peak prompt tokens"]];
    for (const variant of variants) {
        const ofVariant = compared.filter((result) => result.variant === variant);
        rows.push([
            variant,
            formatShare(countRight(ofVariant), ofVariant.length),
            ...sets.map((set) => rightOfAll(ofVariant.filter((result) => result.set === set))),
            rightOfAll(ofVariant.filter((result) => !result.severalFiles)),
            rightOfAll(ofVariant.filter((result) => result.severalFiles)),
            average(ofVariant.map((result) => result.seconds)).toFixed(1),
            average(ofVariant.map((result) => result.searchSeconds)).toFixed(1),
            average(ofVariant.map((result) => result.stats.steps)).toFixed(1),
            average(ofVariant.map((result) => result.stats.toolCalls)).toFixed(1),
            average(ofVariant.map((result) => result.stats.peakPromptTokens)).toFixed(0),
        ]);
    }
    return rows;
}

// One row per question, with the right answers of each variant.
export function questionRows(results: BuildAgentResult[]): string[][] {
    const variants = measuredVariants(results);
    const compared = comparableResults(results, variants);
    const rows = [["project", "question", ...variants]];
    const names = new Set(compared.map((result) => `${result.set} ${result.question}`));
    for (const name of names) {
        const ofQuestion = compared.filter((result) => `${result.set} ${result.question}` === name);
        const cells = variants.map((variant) => rightOfAll(ofQuestion.filter((result) => result.variant === variant)));
        rows.push([ofQuestion[0].set, ofQuestion[0].question, ...cells]);
    }
    return rows;
}

// One row per model and context, best first, for the runs with the plugin, as in daily use.
export function modelRows(results: BuildAgentResult[]): string[][] {
    const groups = new Map<string, BuildAgentResult[]>();
    for (const result of results) {
        if (result.variant !== "plugin") {
            continue;
        }
        const key = `${result.commit} ${result.model} ${result.contextTokens}`;
        groups.set(key, [...(groups.get(key) ?? []), result]);
    }
    const sortedGroups = [...groups.values()].sort((first, second) => countRight(second) / second.length - countRight(first) / first.length);
    const rows = [["model", "context", "commit", "right", "one file", "several files", "no answer", "seconds", "tool calls", "output tokens"]];
    for (const group of sortedGroups) {
        rows.push([
            group[0].model,
            String(group[0].contextTokens),
            group[0].commit,
            formatShare(countRight(group), group.length),
            rightOfAll(group.filter((result) => !result.severalFiles)),
            rightOfAll(group.filter((result) => result.severalFiles)),
            String(group.filter((result) => result.answer === "").length),
            average(group.map((result) => result.seconds)).toFixed(1),
            average(group.map((result) => result.stats.toolCalls)).toFixed(1),
            average(group.map((result) => result.stats.outputTokens)).toFixed(0),
        ]);
    }
    return rows;
}

// What decides whether the code helps, see eval/build-agent/README.md: each variant with code
// compared with the one without.
export function differenceLines(results: BuildAgentResult[]): string[] {
    const variants = measuredVariants(results);
    if (!variants.includes("without_code")) {
        return [];
    }
    const compared = comparableResults(results, variants);
    const without = compared.filter((result) => result.variant === "without_code");
    const lines: string[] = [];
    for (const variant of variants) {
        if (variant === "without_code") {
            continue;
        }
        const withCode = compared.filter((result) => result.variant === variant);
        const moreRight = countRight(withCode) - countRight(without);
        const moreSeconds = average(withCode.map((result) => result.seconds)) - average(without.map((result) => result.seconds));
        lines.push(
            `${variant} compared with without_code: ${withSign(moreRight, 0)} right of ${withCode.length}, ${withSign(moreSeconds, 1)} seconds per question`,
        );
    }
    return lines;
}

export function withSign(value: number, decimals: number): string {
    const text = value.toFixed(decimals);
    if (value > 0) {
        return `+${text}`;
    }
    return text;
}
