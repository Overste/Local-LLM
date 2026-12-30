// The parts of cli/scripts/measure-build-agent-tasks.ts that need no model: how a change of the
// build agent is judged, and the tables at the end.
import { average, withSign } from "./build-agent-eval.ts";
import type { Variant } from "./build-agent-eval.ts";
import { comparableResults } from "./eval-questions.ts";
import { formatShare } from "./explore-search-score.ts";
import type { RunStats } from "./verify-events.ts";

// A new or changed test is no reason to refuse a change.
const TEST_FILE = /(^|\/)(tests?|__tests__)\/|\.test\.[a-z]+$/i;

// What the tasks are measured with, see VARIANTS in build-agent-eval.ts.
export const TASK_VARIANTS: Variant[] = ["without_code", "with_code"];

// One line of the results file. set and question have the names of the results of
// measure-build-agent.ts: the project, and the id of the task.
export interface BuildAgentTaskResult {
    commit: string;
    model: string;
    contextTokens: number;
    set: string;
    question: string;
    variant: Variant;
    attempt: number;
    isSolved: boolean;
    // True when each file that the task needs was changed, also when the change is wrong.
    hasRightFiles: boolean;
    // Why the task is not solved, or empty.
    reason: string;
    changedFiles: string[];
    // The search included.
    seconds: number;
    searchSeconds: number;
    // The files that the search gave the agent, best first.
    foundFiles: string[];
    stats: RunStats;
}

export function hasRightFiles(changedFiles: string[], neededFiles: string[]): boolean {
    return neededFiles.every((file) => changedFiles.includes(file));
}

// Why the changed files alone already say that the task is not solved, or empty.
export function changedFilesProblem(changedFiles: string[], neededFiles: string[]): string {
    if (changedFiles.length === 0) {
        return "changed nothing";
    }
    const missingFiles = neededFiles.filter((file) => !changedFiles.includes(file));
    if (missingFiles.length > 0) {
        return `did not change ${missingFiles.join(", ")}`;
    }
    const otherFiles = changedFiles.filter((file) => !neededFiles.includes(file) && !TEST_FILE.test(file));
    if (otherFiles.length > 0) {
        return `also changed ${otherFiles.join(", ")}`;
    }
    return "";
}

function countSolved(results: BuildAgentTaskResult[]): number {
    return results.filter((result) => result.isSolved).length;
}

function countRightFiles(results: BuildAgentTaskResult[]): number {
    return results.filter((result) => result.hasRightFiles).length;
}

// One row per variant. Each cell after the counts is the average of one run.
export function taskVariantRows(results: BuildAgentTaskResult[]): string[][] {
    const compared = comparableResults(results, TASK_VARIANTS);
    const rows = [["variant", "solved", "right files", "seconds", "search seconds", "turns", "tool calls", "peak prompt tokens"]];
    for (const variant of TASK_VARIANTS) {
        const ofVariant = compared.filter((result) => result.variant === variant);
        rows.push([
            variant,
            formatShare(countSolved(ofVariant), ofVariant.length),
            formatShare(countRightFiles(ofVariant), ofVariant.length),
            average(ofVariant.map((result) => result.seconds)).toFixed(1),
            average(ofVariant.map((result) => result.searchSeconds)).toFixed(1),
            average(ofVariant.map((result) => result.stats.steps)).toFixed(1),
            average(ofVariant.map((result) => result.stats.toolCalls)).toFixed(1),
            average(ofVariant.map((result) => result.stats.peakPromptTokens)).toFixed(0),
        ]);
    }
    return rows;
}

// One row per task, with the solved runs and the runs that changed the right files.
export function taskRows(results: BuildAgentTaskResult[]): string[][] {
    const compared = comparableResults(results, TASK_VARIANTS);
    const rows = [["project", "task", "solved without", "solved with", "right files without", "right files with"]];
    for (const task of new Set(compared.map((result) => result.question))) {
        const ofTask = compared.filter((result) => result.question === task);
        const without = ofTask.filter((result) => result.variant === "without_code");
        const withCode = ofTask.filter((result) => result.variant === "with_code");
        rows.push([
            ofTask[0].set,
            task,
            `${countSolved(without)}/${without.length}`,
            `${countSolved(withCode)}/${withCode.length}`,
            `${countRightFiles(without)}/${without.length}`,
            `${countRightFiles(withCode)}/${withCode.length}`,
        ]);
    }
    return rows;
}

// One row per model and context, best first, for the runs with the found code, as in daily use.
export function taskModelRows(results: BuildAgentTaskResult[]): string[][] {
    const groups = new Map<string, BuildAgentTaskResult[]>();
    for (const result of results) {
        if (result.variant !== "with_code") {
            continue;
        }
        const key = `${result.commit} ${result.model} ${result.contextTokens}`;
        groups.set(key, [...(groups.get(key) ?? []), result]);
    }
    const sortedGroups = [...groups.values()].sort((first, second) => countSolved(second) / second.length - countSolved(first) / first.length);
    const rows = [["model", "context", "commit", "solved", "right files", "seconds", "tool calls", "failed tool calls", "output tokens"]];
    for (const group of sortedGroups) {
        rows.push([
            group[0].model,
            String(group[0].contextTokens),
            group[0].commit,
            formatShare(countSolved(group), group.length),
            formatShare(countRightFiles(group), group.length),
            average(group.map((result) => result.seconds)).toFixed(1),
            average(group.map((result) => result.stats.toolCalls)).toFixed(1),
            average(group.map((result) => result.stats.failedToolCalls)).toFixed(1),
            average(group.map((result) => result.stats.outputTokens)).toFixed(0),
        ]);
    }
    return rows;
}

// What decides whether the search helps, see eval/build-agent/README.md.
export function taskDifferenceLine(results: BuildAgentTaskResult[]): string {
    const compared = comparableResults(results, TASK_VARIANTS);
    const without = compared.filter((result) => result.variant === "without_code");
    const withCode = compared.filter((result) => result.variant === "with_code");
    const moreSolved = withSign(countSolved(withCode) - countSolved(without), 0);
    const moreRightFiles = withSign(countRightFiles(withCode) - countRightFiles(without), 0);
    return `with_code compared with without_code: ${moreSolved} solved and ${moreRightFiles} with the right files, of ${withCode.length}`;
}
