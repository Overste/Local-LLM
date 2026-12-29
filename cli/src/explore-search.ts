// Searches a project for the words of a question before the explore agent starts, so the agent
// begins with the files that hold them and the code around those words. A small local model searched once or twice, for
// a phrase the code does not use, and then answered that the code did not exist. A plain search
// over every file does not give up, and it costs no model time.

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { questionWords } from "./explore-listing.ts";
import { passageAround, splitIndentedLines } from "./explore-passages.ts";
import type { LineRange } from "./explore-passages.ts";

// The most files the search gives, best first.
export const MAXIMUM_HIT_FILES = 8;

// The most pieces of code shown of one file.
export const MAXIMUM_PASSAGES_PER_FILE = 3;

// The most lines of one piece of code. A longer function is shown in part, see passageAround.
export const MAXIMUM_PASSAGE_LINES = 60;

// The most characters of code shown for all files together: roughly 5,000 tokens, which leaves
// most of a context of 32,000 tokens for the agent's own reading. On eval/explore-search, 24,000
// characters showed the right code hardly more often, and 12,000 less often.
export const MAXIMUM_SHOWN_CHARACTERS = 16000;

// The most files that only the extra words find. They come after the files that the words of
// the question find, see searchFiles.
export const MAXIMUM_EXTRA_HIT_FILES = 3;

// The most characters of code shown for those extra files together, one piece of code of each.
export const MAXIMUM_EXTRA_SHOWN_CHARACTERS = 3000;

// A longer line is cut off: a minified or generated line would fill the prompt.
export const MAXIMUM_LINE_CHARACTERS = 160;

// A larger file is not searched: it is mostly data, a dump or generated code.
const MAXIMUM_FILE_BYTES = 256 * 1024;

// The search stops reading after this many bytes, so a huge project does not keep the question
// waiting.
const MAXIMUM_SEARCHED_BYTES = 64 * 1024 * 1024;

// The number of files read at the same time. Each file on a Windows drive takes WSL some
// milliseconds, so reading 2,000 files one by one took 6 to 8 seconds per question.
const FILES_READ_TOGETHER = 32;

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

// An extra word is a guess of the model at what the code says, so it counts for less than a
// word of the question.
const EXTRA_TERM_FACTOR = 0.75;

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
    // The pieces of code that fit best, in the order of the file.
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
async function readSearchableText(absolutePath: string): Promise<string | null> {
    let content: Buffer;
    try {
        const fileStats = await stat(absolutePath);
        if (fileStats.size > MAXIMUM_FILE_BYTES) {
            return null;
        }
        content = await readFile(absolutePath);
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
    text: string;
    // The terms the file holds, in its text or its path.
    terms: Set<string>;
    // The terms its path holds.
    pathTerms: string[];
    // Each line that holds a term, with the terms it holds.
    lines: { number: number; terms: string[] }[];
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
                lines.push({ number: index + 1, terms: lineTerms });
            }
        }
    }
    return { path: file.path, text: file.text, terms: new Set([...pathTerms, ...textTerms]), pathTerms, lines, lineCount: textLines.length };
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
export async function readSearchedFiles(projectDir: string, paths: string[]): Promise<SearchedFile[]> {
    const pathsToRead = paths.filter((filePath) => !isSkippedByName(filePath));
    const files: SearchedFile[] = [];
    let readBytes = 0;
    for (let start = 0; start < pathsToRead.length; start += FILES_READ_TOGETHER) {
        const pathsReadTogether = pathsToRead.slice(start, start + FILES_READ_TOGETHER);
        const texts = await Promise.all(pathsReadTogether.map((filePath) => readSearchableText(path.join(projectDir, filePath))));
        // The files keep the order of the list, whichever was read first.
        for (let index = 0; index < pathsReadTogether.length; index++) {
            const text = texts[index];
            if (text === null) {
                continue;
            }
            if (readBytes > MAXIMUM_SEARCHED_BYTES) {
                return files;
            }
            readBytes += text.length;
            files.push({ path: pathsReadTogether[index], text, lowerText: text.toLowerCase() });
        }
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
// best, best first, each with its pieces of code that fit best, in the order of the file.
//
// The best files for a list of terms, best first, and the weight each term had.
interface RankedFiles {
    matches: FileMatch[];
    weights: Map<string, number>;
}

// A term that few files hold counts for more than one that most files hold. A file's score is
// what its text adds, see textScore, plus the terms in its path, plus the terms of its best
// line: so a file with the words together on one line comes before a file that has them spread,
// and a short file about the subject before a long one that mentions it. extraTerms are the
// terms among terms that count for less, see EXTRA_TERM_FACTOR.
function rankFiles(files: SearchedFile[], terms: string[], extraTerms: string[]): RankedFiles {
    const matches: FileMatch[] = [];
    let matchedLineCount = 0;
    for (const file of files) {
        const match = matchFile(file, terms);
        if (match !== null) {
            matches.push(match);
            matchedLineCount += match.lineCount;
        }
    }
    const weights = new Map<string, number>();
    if (matches.length === 0) {
        return { matches: [], weights };
    }
    const averageLineCount = matchedLineCount / matches.length;

    // The weight of each term: high for a term that few of the searched files hold.
    for (const term of terms) {
        const filesWithTerm = matches.filter((match) => match.terms.has(term)).length;
        if (filesWithTerm > 0) {
            let weight = Math.log(1 + files.length / filesWithTerm);
            if (extraTerms.includes(term)) {
                weight *= EXTRA_TERM_FACTOR;
            }
            weights.set(term, weight);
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

    const bestMatches: FileMatch[] = [];
    for (const { match, score } of scored.slice(0, MAXIMUM_HIT_FILES)) {
        if (score < scored[0].score * MINIMUM_SHARE_OF_BEST_SCORE) {
            break;
        }
        bestMatches.push(match);
    }
    return { matches: bestMatches, weights };
}

// The files that hold the words of the question and the hints, best first, with their code.
//
// extraWords are words that the code may use for what the question asks, see explore-words.ts.
// They never change what the words of the question find: a guessed word that many files hold
// would push the right file out. A second search, with the extra words added, only adds the
// best files that the first one did not give, after those.
export function searchFiles(files: SearchedFile[], question: string, hints: string | null, extraWords: string[] = []): SearchHit[] {
    const questionTerms = searchTerms(question, hints);
    const byQuestion = rankFiles(files, questionTerms, []);
    const hits = hitsWithCode(byQuestion.matches, byQuestion.weights, MAXIMUM_PASSAGES_PER_FILE, MAXIMUM_SHOWN_CHARACTERS);

    const extraTerms = searchTerms(extraWords.join(" "), null).filter((term) => !questionTerms.includes(term));
    if (extraTerms.length === 0) {
        return hits;
    }
    const byAllWords = rankFiles(files, [...questionTerms, ...extraTerms], extraTerms);
    const pathsOfHits = hits.map((hit) => hit.path);
    const extraMatches = byAllWords.matches.filter((match) => !pathsOfHits.includes(match.path)).slice(0, MAXIMUM_EXTRA_HIT_FILES);
    const extraHits = hitsWithCode(extraMatches, byAllWords.weights, 1, MAXIMUM_EXTRA_SHOWN_CHARACTERS);
    return [...hits, ...extraHits];
}

// Reads the files in paths and searches them, see readSearchedFiles and searchFiles.
export async function searchProject(
    projectDir: string,
    paths: string[],
    question: string,
    hints: string | null,
    extraWords: string[] = [],
): Promise<SearchHit[]> {
    const files = await readSearchedFiles(projectDir, paths);
    return searchFiles(files, question, hints, extraWords);
}

// A piece of code that can be shown, with the terms its lines hold.
interface Passage {
    ranges: LineRange[];
    terms: Set<string>;
}

// The pieces of code around the lines that hold a term, the ones that hold the most of the
// question first.
function bestPassages(match: FileMatch, weights: Map<string, number>): Passage[] {
    const lines = splitIndentedLines(match.text);
    // Lines in the same function lead to the same piece of code.
    const passages = new Map<string, Passage>();
    for (const line of match.lines) {
        const ranges = passageAround(lines, line.number - 1, MAXIMUM_PASSAGE_LINES);
        const main = ranges[ranges.length - 1];
        const key = `${main.first}-${main.last}`;
        const passage = passages.get(key) ?? { ranges, terms: new Set<string>() };
        for (const term of line.terms) {
            passage.terms.add(term);
        }
        passages.set(key, passage);
    }
    // A file that the search found by its name alone: its start says what it is.
    if (match.lines.length === 0 && match.text.trim() !== "") {
        passages.set("start", { ranges: passageAround(lines, 0, MAXIMUM_PASSAGE_LINES), terms: new Set<string>() });
    }
    const scoredPassages = [...passages.values()].map((passage) => ({ passage, score: sumOfWeights(passage.terms, weights) }));
    // The sort keeps the order of the file for passages with the same score.
    scoredPassages.sort((first, second) => second.score - first.score);
    return scoredPassages.slice(0, MAXIMUM_PASSAGES_PER_FILE).map((scoredPassage) => scoredPassage.passage);
}

// The files with the code to show of each. The best piece of every file comes before the second
// piece of any, until maximumCharacters is reached.
function hitsWithCode(
    matches: FileMatch[],
    weights: Map<string, number>,
    maximumPassagesPerFile: number,
    maximumCharacters: number,
): SearchHit[] {
    const files = matches.map((match) => ({
        path: match.path,
        textLines: match.text.split("\n"),
        passages: bestPassages(match, weights),
        shownIndexes: new Set<number>(),
    }));
    let shownCharacters = 0;
    for (let round = 0; round < maximumPassagesPerFile; round++) {
        for (const file of files) {
            if (round >= file.passages.length) {
                continue;
            }
            const newIndexes: number[] = [];
            let newCharacters = 0;
            for (const range of file.passages[round].ranges) {
                for (let index = range.first; index <= range.last; index++) {
                    if (!file.shownIndexes.has(index)) {
                        newIndexes.push(index);
                        newCharacters += shownText(file.textLines[index]).length;
                    }
                }
            }
            if (shownCharacters + newCharacters > maximumCharacters) {
                continue;
            }
            shownCharacters += newCharacters;
            for (const index of newIndexes) {
                file.shownIndexes.add(index);
            }
        }
    }
    return files.map((file) => {
        const indexes = [...file.shownIndexes].sort((first, second) => first - second);
        return { path: file.path, lines: indexes.map((index) => ({ number: index + 1, text: shownText(file.textLines[index]) })) };
    });
}

function shownText(line: string): string {
    return line.trimEnd().slice(0, MAXIMUM_LINE_CHARACTERS);
}
