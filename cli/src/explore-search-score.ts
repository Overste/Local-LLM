// How well the search of explore-search.ts did on a list of questions: how often a file that
// holds the answer is the first hit, among the first three, and among all hits.

import { MAXIMUM_HIT_FILES } from "../../opencode/config/search/explore-search.ts";
import type { SearchedFile, SearchHit } from "../../opencode/config/search/explore-search.ts";

export interface SearchScore {
    // The questions that name at least one file to find.
    questions: number;
    // Of those, the questions with such a file as the first hit.
    top1: number;
    top3: number;
    // The words of the question give at most 8 files, so without extra words this counts each
    // question with such a file among the hits.
    top8: number;
    // The questions with such a file among all hits, so also the files that only the extra words
    // find, which come after the others.
    shown: number;
}

// The place of the first hit that is one of the gold files, counted from 1, or null when none is.
export function placeOfGoldFile(hitPaths: string[], goldFiles: string[]): number | null {
    const index = hitPaths.findIndex((hitPath) => goldFiles.includes(hitPath));
    if (index === -1) {
        return null;
    }
    return index + 1;
}

export function scoreOfPlaces(places: (number | null)[]): SearchScore {
    const score: SearchScore = { questions: places.length, top1: 0, top3: 0, top8: 0, shown: 0 };
    for (const place of places) {
        if (place === null) {
            continue;
        }
        score.shown += 1;
        if (place <= 1) {
            score.top1 += 1;
        }
        if (place <= 3) {
            score.top3 += 1;
        }
        if (place <= MAXIMUM_HIT_FILES) {
            score.top8 += 1;
        }
    }
    return score;
}

// The 95% Wilson interval of passed out of total, in whole percents: the range the real share
// lies in. The same as in bin/eval-explore.sh.
export function wilsonInterval(passed: number, total: number): { low: number; high: number } {
    const z = 1.96;
    const rate = passed / total;
    const denominator = 1 + (z * z) / total;
    const center = (rate + (z * z) / (2 * total)) / denominator;
    const margin = (z * Math.sqrt((rate * (1 - rate)) / total + (z * z) / (4 * total * total))) / denominator;
    return { low: Math.round(100 * (center - margin)), high: Math.round(100 * (center + margin)) };
}

// Such as "50/100 50% (40-60%)", or a dash when there is nothing to count.
export function formatShare(passed: number, total: number): string {
    if (total === 0) {
        return "-";
    }
    const interval = wilsonInterval(passed, total);
    return `${passed}/${total} ${Math.round((100 * passed) / total)}% (${interval.low}-${interval.high}%)`;
}

// The text that the search shows: the path of each file and its lines.
function shownText(hits: SearchHit[]): string {
    const lines: string[] = [];
    for (const hit of hits) {
        lines.push(hit.path);
        for (const line of hit.lines) {
            lines.push(line.text);
        }
    }
    return lines.join("\n");
}

// How many of the facts of an answer the shown code holds. A fact is an expected pattern of the
// question set.
export function countShownFacts(hits: SearchHit[], factPatterns: string[]): number {
    const text = shownText(hits);
    return factPatterns.filter((pattern) => new RegExp(pattern, "i").test(text)).length;
}

// The facts that a file of the project holds, in its path or its text. An answer can also need a
// fact that no file holds as such: a URL path in two parts, or a number of minutes that the code
// writes in seconds. No search can show those.
export function factsInFiles(files: SearchedFile[], factPatterns: string[]): string[] {
    return factPatterns.filter((pattern) => {
        const expression = new RegExp(pattern, "i");
        return files.some((file) => expression.test(file.path) || expression.test(file.text));
    });
}

// True when the shown code of a gold file holds one of the changed lines.
export function changedLineIsShown(hits: SearchHit[], goldFiles: string[], changedLines: string[]): boolean {
    for (const hit of hits) {
        if (goldFiles.includes(hit.path) && hit.lines.some((line) => changedLines.includes(line.text.trim()))) {
            return true;
        }
    }
    return false;
}
