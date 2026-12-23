// How well the search of explore-search.ts did on a list of questions: how often a file that
// holds the answer is the first hit, among the first three, and among all hits.

import { MAXIMUM_HIT_FILES } from "./explore-search.ts";
import type { SearchHit } from "./explore-search.ts";

export interface SearchScore {
    // The questions that name at least one file to find.
    questions: number;
    // Of those, the questions with such a file as the first hit.
    top1: number;
    top3: number;
    // The search gives at most 8 files, so this counts each question with such a file among them.
    top8: number;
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
    const score: SearchScore = { questions: places.length, top1: 0, top3: 0, top8: 0 };
    for (const place of places) {
        if (place === null) {
            continue;
        }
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

// True when a line that the search shows of this file holds one of the expected patterns, so the
// explore agent sees a fact of the answer before it reads a file.
export function lineIsShown(hit: SearchHit, expectPatterns: string[]): boolean {
    for (const pattern of expectPatterns) {
        const expression = new RegExp(pattern, "i");
        if (hit.lines.some((line) => expression.test(line.text))) {
            return true;
        }
    }
    return false;
}
