// Searches a project for the words of a question before the explore agent starts, so the agent
// begins with the files and lines that hold them. A small local model searched once or twice, for
// a phrase the code does not use, and then answered that the code did not exist. A plain search
// over every file does not give up, and it costs no model time.

import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { questionWords } from "./explore-listing.ts";

// The most files the search gives, best first.
export const MAXIMUM_HIT_FILES = 8;

// The most lines shown of one file.
export const MAXIMUM_LINES_PER_FILE = 4;

// A longer line is cut off: a minified or generated line would fill the prompt.
export const MAXIMUM_LINE_CHARACTERS = 160;

// A larger file is not searched: it is mostly data, a dump or generated code.
const MAXIMUM_FILE_BYTES = 256 * 1024;

// The search stops reading after this many bytes, so a huge project does not keep the question
// waiting.
const MAXIMUM_SEARCHED_BYTES = 64 * 1024 * 1024;

// A file that scores less than this share of the best file is left out.
const MINIMUM_SHARE_OF_BEST_SCORE = 0.3;

// How the lines that hold a term count toward a file's score, as in the BM25 ranking of search
// engines. More lines with the term count for more, but each one for less: with 1.2, a term on
// many lines counts for at most 2.2 times a term on one line.
const TERM_LINES_SATURATION = 1.2;

// How much the length of a file counts, from 0, not at all, to 1, in full. A long file holds
// most words somewhere, so a term in a long file says less than the same term in a short one.
const LENGTH_NORMALIZATION = 0.5;

// Tests, documentation, generated code and translations hold the same words as the code they are
// about, but the answer should come from that code, so their score counts for half.
const BESIDE_THE_CODE_FACTOR = 0.5;

// Files that package managers and build tools write. They hold many names and no answers.
const SKIPPED_NAME_ENDINGS = [".lock", "-lock.json", "-lock.yaml", ".min.js", ".min.css", ".map", ".snap"];

const TEST_FOLDERS = new Set(["test", "tests", "__tests__", "spec", "specs", "fixtures"]);
const DOCUMENTATION_FOLDERS = new Set(["doc", "docs", "documentation"]);
const DOCUMENTATION_ENDINGS = [".md", ".rst", ".txt"];
const GENERATED_FOLDERS = new Set(["generated", "gen"]);
const TRANSLATION_FOLDERS = new Set(["translations", "locales", "locale", "lang", "i18n", "intl", "l10n"]);

export interface HitLine {
    // Counted from 1, as editors and grep do.
    number: number;
    text: string;
}

export interface SearchHit {
    // Relative to the project folder.
    path: string;
    lines: HitLine[];
}

// A name that code writes as one word, such as pump_speed or SeatPlanner.
export const WHOLE_NAME_PATTERN = /[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+|[A-Za-z][a-z0-9]+[A-Z][A-Za-z0-9]*/g;

// uploaded -> upload, sending -> send, so the word also matches upload_file and send().
function withoutEnding(word: string): string {
    for (const ending of ["ing", "ed"]) {
        if (word.endsWith(ending) && word.length - ending.length >= 4) {
            return word.slice(0, -ending.length);
        }
    }
    return word;
}

// What to search for, in lower case: the words of the question and the hints without their
// endings, then the whole names in them, such as pump_speed. The search looks for each term
// anywhere in a line, so "lockout" also finds LOCKOUT_MINUTES.
export function searchTerms(question: string, hints: string | null): string[] {
    let text = question;
    if (hints !== null) {
        text = `${question} ${hints}`;
    }
    const terms: string[] = [];
    for (const word of questionWords(text)) {
        const term = withoutEnding(word);
        if (!terms.includes(term)) {
            terms.push(term);
        }
    }
    for (const name of text.match(WHOLE_NAME_PATTERN) ?? []) {
        const term = name.toLowerCase();
        if (!terms.includes(term)) {
            terms.push(term);
        }
    }
    return terms;
}

function isSkippedByName(filePath: string): boolean {
    const lowerPath = filePath.toLowerCase();
    return SKIPPED_NAME_ENDINGS.some((ending) => lowerPath.endsWith(ending));
}

// True for a test, documentation, generated code or a translation.
export function isBesideTheCode(filePath: string): boolean {
    const lowerPath = filePath.toLowerCase();
    const segments = lowerPath.split("/");
    const fileName = segments[segments.length - 1];
    const folders = segments.slice(0, -1);
    for (const folder of folders) {
        if (TEST_FOLDERS.has(folder) || DOCUMENTATION_FOLDERS.has(folder) || GENERATED_FOLDERS.has(folder) || TRANSLATION_FOLDERS.has(folder)) {
            return true;
        }
    }
    if (fileName.includes(".generated.")) {
        return true;
    }
    if (fileName.includes(".test.") || fileName.includes(".spec.") || fileName.includes("_test.") || fileName.startsWith("test_")) {
        return true;
    }
    return DOCUMENTATION_ENDINGS.some((ending) => fileName.endsWith(ending));
}

// The text of a file, or null for a file that is too large, not text, or cannot be read.
function readSearchableText(absolutePath: string): string | null {
    let content: Buffer;
    try {
        if (statSync(absolutePath).size > MAXIMUM_FILE_BYTES) {
            return null;
        }
        content = readFileSync(absolutePath);
    } catch {
        return null;
    }
    // A zero byte near the start means an image, an archive or another binary file.
    if (content.subarray(0, 1024).includes(0)) {
        return null;
    }
    return content.toString("utf8");
}

// What the search found in one file, before the files are compared.
interface FileMatch {
    path: string;
    // The terms the file holds, in its text or its path.
    terms: Set<string>;
    // The terms its path holds.
    pathTerms: string[];
    // Each line that holds a term, with the terms it holds.
    lines: { number: number; text: string; terms: string[] }[];
    // The number of lines of the file.
    lineCount: number;
}

function matchFile(file: SearchedFile, terms: string[]): FileMatch | null {
    const lowerPath = file.path.toLowerCase();
    const pathTerms = terms.filter((term) => lowerPath.includes(term));
    const textTerms = terms.filter((term) => file.lowerText.includes(term));
    if (pathTerms.length === 0 && textTerms.length === 0) {
        return null;
    }

    const lines: FileMatch["lines"] = [];
    const textLines = file.text.split("\n");
    if (textTerms.length > 0) {
        for (let index = 0; index < textLines.length; index++) {
            const lowerLine = textLines[index].toLowerCase();
            const lineTerms = textTerms.filter((term) => lowerLine.includes(term));
            if (lineTerms.length > 0) {
                lines.push({ number: index + 1, text: textLines[index], terms: lineTerms });
            }
        }
    }
    return { path: file.path, terms: new Set([...pathTerms, ...textTerms]), pathTerms, lines, lineCount: textLines.length };
}

function sumOfWeights(terms: Iterable<string>, weights: Map<string, number>): number {
    let sum = 0;
    for (const term of terms) {
        sum += weights.get(term) ?? 0;
    }
    return sum;
}

// A file the search reads: its path relative to the project folder, and its text.
export interface SearchedFile {
    path: string;
    text: string;
    // The text in lower case, made once: each question searches it again.
    lowerText: string;
}

// Reads the files in paths, which are relative to projectDir as listProjectFiles gives them.
// Leaves out what the search skips: lock files, binary files and files that are too large.
export function readSearchedFiles(projectDir: string, paths: string[]): SearchedFile[] {
    const files: SearchedFile[] = [];
    let readBytes = 0;
    for (const filePath of paths) {
        if (readBytes > MAXIMUM_SEARCHED_BYTES) {
            break;
        }
        if (isSkippedByName(filePath)) {
            continue;
        }
        const text = readSearchableText(path.join(projectDir, filePath));
        if (text === null) {
            continue;
        }
        readBytes += text.length;
        files.push({ path: filePath, text, lowerText: text.toLowerCase() });
    }
    return files;
}

// What the text of a file adds to its score: for each term, its weight times a factor that grows
// with the number of lines that hold the term and shrinks with the length of the file. The
// factor is 1 for a term on one line of a file of average length.
function textScore(match: FileMatch, weights: Map<string, number>, averageLineCount: number): number {
    const linesWithTerm = new Map<string, number>();
    for (const line of match.lines) {
        for (const term of line.terms) {
            linesWithTerm.set(term, (linesWithTerm.get(term) ?? 0) + 1);
        }
    }
    const relativeLength = match.lineCount / averageLineCount;
    const lengthPenalty = TERM_LINES_SATURATION * (1 - LENGTH_NORMALIZATION + LENGTH_NORMALIZATION * relativeLength);
    let score = 0;
    for (const [term, lineCount] of linesWithTerm) {
        const factor = (lineCount * (TERM_LINES_SATURATION + 1)) / (lineCount + lengthPenalty);
        score += (weights.get(term) ?? 0) * factor;
    }
    return score;
}

// Searches the files for the words of the question and the hints. Gives the files that fit
// best, best first, each with its lines that fit best, in the order of the file.
//
// A term that few files hold counts for more than one that most files hold. A file's score is
// what its text adds, see textScore, plus the terms in its path, plus the terms of its best
// line: so a file with the words together on one line comes before a file that has them spread,
// and a short file about the subject before a long one that mentions it.
export function searchFiles(files: SearchedFile[], question: string, hints: string | null): SearchHit[] {
    const terms = searchTerms(question, hints);
    const matches: FileMatch[] = [];
    let matchedLineCount = 0;
    for (const file of files) {
        const match = matchFile(file, terms);
        if (match !== null) {
            matches.push(match);
            matchedLineCount += match.lineCount;
        }
    }
    if (matches.length === 0) {
        return [];
    }
    const averageLineCount = matchedLineCount / matches.length;

    // The weight of each term: high for a term that few of the searched files hold.
    const weights = new Map<string, number>();
    for (const term of terms) {
        const filesWithTerm = matches.filter((match) => match.terms.has(term)).length;
        if (filesWithTerm > 0) {
            weights.set(term, Math.log(1 + files.length / filesWithTerm));
        }
    }

    const scored = matches.map((match) => {
        let bestLineScore = 0;
        for (const line of match.lines) {
            bestLineScore = Math.max(bestLineScore, sumOfWeights(line.terms, weights));
        }
        let score = textScore(match, weights, averageLineCount) + sumOfWeights(match.pathTerms, weights) + bestLineScore;
        if (isBesideTheCode(match.path)) {
            score *= BESIDE_THE_CODE_FACTOR;
        }
        return { match, score };
    });
    // The sort keeps the order of the file list for files with the same score.
    scored.sort((first, second) => second.score - first.score);

    const hits: SearchHit[] = [];
    for (const { match, score } of scored.slice(0, MAXIMUM_HIT_FILES)) {
        if (score < scored[0].score * MINIMUM_SHARE_OF_BEST_SCORE) {
            break;
        }
        hits.push({ path: match.path, lines: bestLines(match, weights) });
    }
    return hits;
}

// Reads the files in paths and searches them, see readSearchedFiles and searchFiles.
export function searchProject(projectDir: string, paths: string[], question: string, hints: string | null): SearchHit[] {
    return searchFiles(readSearchedFiles(projectDir, paths), question, hints);
}

// The lines of a file that hold the most of the question, in the order of the file.
function bestLines(match: FileMatch, weights: Map<string, number>): HitLine[] {
    const scoredLines = match.lines.map((line) => ({ line, score: sumOfWeights(line.terms, weights) }));
    // The sort keeps the order of the file for lines with the same score.
    scoredLines.sort((first, second) => second.score - first.score);
    const chosen = scoredLines.slice(0, MAXIMUM_LINES_PER_FILE).map((scoredLine) => scoredLine.line);
    chosen.sort((first, second) => first.number - second.number);
    return chosen.map((line) => ({ number: line.number, text: line.text.trim().slice(0, MAXIMUM_LINE_CHARACTERS) }));
}
