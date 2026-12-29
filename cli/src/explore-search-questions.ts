// Questions to measure the search of explore-search.ts with, without a model. A question names
// the files that a good search finds for it. They come from a question set, or from the history
// of a project: the subject of a commit says in a person's words what changed, and the files it
// changed are where to look. That gives a hundred questions about a project nobody wrote
// questions for.

import { isBesideTheCode, WHOLE_NAME_PATTERN } from "../../opencode/config/search/explore-search.ts";

// The format for "git log --name-only": a record separator before each commit, and a unit
// separator after its hash and after its subject. A subject cannot hold either character.
export const GIT_LOG_FORMAT = "%x1e%H%x1f%s%x1f";
const RECORD_SEPARATOR = "\x1e";
const FIELD_SEPARATOR = "\x1f";

// A commit that changed more files is a rename or a clean-up of the whole project: its subject
// does not lead to one place.
const MAXIMUM_CHANGED_FILES = 10;

// A shorter subject, such as "Fix test", says too little to search for.
const MINIMUM_QUESTION_WORDS = 4;

// Subjects about dependencies, merges, releases and reverts: nobody asks where that code is.
const DULL_SUBJECT_PATTERN = /^(bump|deps|dependencies|merge|revert|release|version|new crowdin|(chore|build)\(deps)/i;

// "(#12)" at the end of a subject: the number of its pull request.
const PULL_REQUEST_NUMBER_PATTERN = /\s*\(#\d+\)\s*$/;

// A file name such as pump.py, or a name between backticks.
const FILE_NAME_PATTERN = /\b[\w-]{2,}\.[a-z]{2,4}\b/;
const BACKTICKS_PATTERN = /`[^`]+`/;

const QUESTION_ID_CHARACTERS = 8;

const MINIMUM_CHANGED_LINE_CHARACTERS = 12;

export interface Commit {
    hash: string;
    subject: string;
    // Relative to the project folder.
    files: string[];
}

export interface SearchQuestion {
    id: string;
    question: string;
    hints: string | null;
    // The files a good search finds, relative to the project folder. Empty for a question about
    // code that does not exist.
    goldFiles: string[];
    // The text of the lines that the commit added to the gold files, without the white space around
    // it. Empty for a question that does not come from a commit.
    changedLines: string[];
    // Patterns of the facts in the answer, as in questions.json. Empty when they are not known.
    expect: string[];
}

// Reads the output of "git log --name-only --format=<GIT_LOG_FORMAT>".
export function parseGitLog(output: string): Commit[] {
    const commits: Commit[] = [];
    for (const record of output.split(RECORD_SEPARATOR)) {
        const fields = record.split(FIELD_SEPARATOR);
        if (fields.length < 3) {
            continue;
        }
        const files: string[] = [];
        for (const line of fields[2].split("\n")) {
            if (line.trim() !== "") {
                files.push(line.trim());
            }
        }
        commits.push({ hash: fields[0], subject: fields[1], files });
    }
    return commits;
}

// The subject of a commit as a question for the search, or null for a subject that says too
// little about where the code is.
export function questionFromSubject(subject: string): string | null {
    const question = subject.replace(PULL_REQUEST_NUMBER_PATTERN, "").trim();
    if (DULL_SUBJECT_PATTERN.test(question)) {
        return null;
    }
    const words = question.split(/\s+/);
    if (words.length < MINIMUM_QUESTION_WORDS) {
        return null;
    }
    return question;
}

// Makes at most maximum questions from the commits, in their order. projectPaths are the files
// the search looks in, as listProjectFiles gives them: a changed file that is not among them was
// removed since, or is not searched. Tests and documentation change along with the code, but the
// search should find the code.
export function mineQuestions(commits: Commit[], projectPaths: string[], maximum: number): SearchQuestion[] {
    const searchedPaths = new Set(projectPaths);
    const askedQuestions = new Set<string>();
    const questions: SearchQuestion[] = [];
    for (const commit of commits) {
        if (questions.length >= maximum) {
            break;
        }
        if (commit.files.length > MAXIMUM_CHANGED_FILES) {
            continue;
        }
        const question = questionFromSubject(commit.subject);
        if (question === null || askedQuestions.has(question)) {
            continue;
        }
        const goldFiles = commit.files.filter((file) => searchedPaths.has(file) && !isBesideTheCode(file));
        if (goldFiles.length === 0) {
            continue;
        }
        askedQuestions.add(question);
        questions.push({ id: commit.hash.slice(0, QUESTION_ID_CHARACTERS), question, hints: null, goldFiles, changedLines: [], expect: [] });
    }
    return questions;
}

// The text of the lines that a commit added, from the output of "git show --unified=0". A line of
// a few characters, such as a closing bracket, is left out: it occurs everywhere.
export function addedLines(patch: string): string[] {
    const lines: string[] = [];
    for (const line of patch.split("\n")) {
        if (!line.startsWith("+") || line.startsWith("+++ ")) {
            continue;
        }
        const text = line.slice(1).trim();
        if (text.length >= MINIMUM_CHANGED_LINE_CHARACTERS) {
            lines.push(text);
        }
    }
    return lines;
}

// One question of a questions.json, as far as the search needs it.
interface SetQuestion {
    id: string;
    question: string;
    hints?: string | null;
    expect?: string[];
    source?: string | null;
}

// The questions of a question set of bin/eval-explore.sh.
export function questionsFromSet(set: SetQuestion[]): SearchQuestion[] {
    const questions: SearchQuestion[] = [];
    for (const entry of set) {
        const goldFiles: string[] = [];
        if (entry.source !== undefined && entry.source !== null && entry.source !== "") {
            goldFiles.push(entry.source);
        }
        let hints: string | null = null;
        if (entry.hints !== undefined && entry.hints !== null && entry.hints !== "") {
            hints = entry.hints;
        }
        questions.push({ id: entry.id, question: entry.question, hints, goldFiles, changedLines: [], expect: entry.expect ?? [] });
    }
    return questions;
}

// True for a question that holds a name as the code writes it, such as pump_speed, SeatPlanner,
// pump.py or a name between backticks. Such a question is easy for a search on words. One in
// plain words is what a person asks who has not seen the code yet.
export function holdsCodeName(question: string): boolean {
    if (question.match(WHOLE_NAME_PATTERN) !== null) {
        return true;
    }
    return FILE_NAME_PATTERN.test(question) || BACKTICKS_PATTERN.test(question);
}
