// Proposes questions for bin/eval-explore.sh from facts in a Symfony project that a search can
// establish: routes, console commands, tables, parameters, Messenger routing, event subscribers
// and voters. The right answer comes from the code, so the model under test never writes its own
// test. A person still reads the list before it counts: a fact can be dull, or found wrongly.

export interface ProjectFile {
    // The path relative to the project, with forward slashes.
    path: string;
    content: string;
}

export interface ProposedQuestion {
    id: string;
    question: string;
    expect: string[];
    reject: string[];
    source: string;
    reference: string;
}

export const QUESTION_KINDS = ["route", "command", "table", "parameter", "transport", "subscriber", "voter", "missing"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export interface ProposeOptions {
    // The most questions of each kind, or "auto" for a number that grows with the number of facts
    // of that kind in the project, see questionCountFor. The first ones by file path are taken.
    perKind: number | "auto";
    kinds: readonly QuestionKind[];
}

export const DEFAULT_PROPOSE_OPTIONS: ProposeOptions = { perKind: "auto", kinds: QUESTION_KINDS };

// The bounds of perKind "auto": at least 2 questions of a kind when the project has 2 facts of it,
// and at most 10, however large the project is.
export const AUTO_MINIMUM_PER_KIND = 2;
export const AUTO_MAXIMUM_PER_KIND = 10;

// With perKind "auto", the number of questions of a kind is the square root of its number of facts,
// rounded up and within the bounds above: 4 routes give 2 questions, 30 give 6, 400 give 10. A
// large project gets more questions, but not as many more as it has code: each kind of question
// tests one way of searching, and the eval asks each question until the result is clear.
export function questionCountFor(factCount: number, perKind: number | "auto"): number {
    if (perKind !== "auto") {
        return Math.min(perKind, factCount);
    }
    const count = Math.ceil(Math.sqrt(factCount));
    const bounded = Math.min(AUTO_MAXIMUM_PER_KIND, Math.max(AUTO_MINIMUM_PER_KIND, count));
    return Math.min(bounded, factCount);
}

// The answer to a question about code that does not exist holds a "no" of some kind.
const NEGATIVE_ANSWER_PATTERN = "\\b(no|not|none|nothing)\\b|n't";

// Attributes such as #[IsGranted(...)] may stand between an attribute and the code it is on. Each
// is taken to fit on one line.
const OTHER_ATTRIBUTES = String.raw`(?:#\[[^\n]*\]\s*)*`;
const CLASS_KEYWORDS = String.raw`(?:(?:final|abstract|readonly)\s+)*class\s+(\w+)`;

function escapeRegex(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

// A pattern for a word or name that must stand on its own, so 19 does not match 119.
function wholeWord(text: string): string {
    return `\\b${escapeRegex(text)}\\b`;
}

function firstClassName(content: string): string | null {
    const match = /^\s*(?:(?:final|abstract|readonly)\s+)*class\s+(\w+)/m.exec(content);
    return match?.[1] ?? null;
}

function phpFiles(files: ProjectFile[]): ProjectFile[] {
    return files.filter((file) => file.path.startsWith("src/") && file.path.endsWith(".php"));
}

function routeQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const questions: ProposedQuestion[] = [];
    const classRoutePattern = new RegExp(String.raw`#\[Route\(\s*(?:path:\s*)?'([^']*)'[^\n]*\]\s*` + OTHER_ATTRIBUTES + CLASS_KEYWORDS);
    const methodRoutePattern = new RegExp(String.raw`#\[Route\(\s*(?:path:\s*)?'([^']*)'[^\n]*\]\s*` + OTHER_ATTRIBUTES + String.raw`public\s+function\s+(\w+)`, "g");
    for (const file of phpFiles(files)) {
        const className = firstClassName(file.content);
        if (className === null) {
            continue;
        }
        const classRoute = classRoutePattern.exec(file.content);
        const prefix = classRoute?.[1] ?? "";
        for (const match of file.content.matchAll(methodRoutePattern)) {
            const fullPath = `${prefix}${match[1] ?? ""}`;
            const method = match[2] ?? "";
            questions.push({
                id: `route${fullPath}`,
                question: `Which controller method handles the URL path ${fullPath}?`,
                expect: [wholeWord(className), wholeWord(method)],
                reject: [],
                source: file.path,
                reference: `${className}::${method} in ${file.path} handles ${fullPath}.`,
            });
        }
    }
    return questions;
}

function commandQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const questions: ProposedQuestion[] = [];
    const pattern = new RegExp(String.raw`#\[AsCommand\(\s*(?:name:\s*)?'([^']+)'[^\n]*\]\s*` + OTHER_ATTRIBUTES + CLASS_KEYWORDS);
    for (const file of phpFiles(files)) {
        const match = pattern.exec(file.content);
        if (match === null) {
            continue;
        }
        const commandName = match[1] ?? "";
        const className = match[2] ?? "";
        questions.push({
            id: `command-${commandName}`,
            question: `Which class implements the console command ${commandName}?`,
            expect: [wholeWord(className)],
            reject: [],
            source: file.path,
            reference: `${className} in ${file.path} implements ${commandName}.`,
        });
    }
    return questions;
}

interface Entity {
    tableName: string;
    className: string;
    path: string;
}

function entities(files: ProjectFile[]): Entity[] {
    const found: Entity[] = [];
    const pattern = new RegExp(String.raw`#\[ORM\\Table\(\s*(?:name:\s*)?'([^']+)'[^\n]*\]\s*` + OTHER_ATTRIBUTES + CLASS_KEYWORDS);
    for (const file of phpFiles(files)) {
        const match = pattern.exec(file.content);
        if (match !== null) {
            found.push({ tableName: match[1] ?? "", className: match[2] ?? "", path: file.path });
        }
    }
    return found;
}

function tableQuestions(files: ProjectFile[]): ProposedQuestion[] {
    return entities(files).map((entity) => ({
        id: `table-${entity.tableName}`,
        question: `Which entity class is stored in the database table ${entity.tableName}?`,
        expect: [wholeWord(entity.className)],
        reject: [],
        source: entity.path,
        reference: `${entity.className} in ${entity.path} is stored in ${entity.tableName}.`,
    }));
}

// The lines of a YAML block, such as the one under "parameters:", that are indented deeper than
// the line that starts it. Enough for the flat blocks of a Symfony config, not for YAML in general.
function yamlBlock(content: string, key: string): string[] {
    const lines = content.split("\n");
    const block: string[] = [];
    let keyIndent = -1;
    for (const line of lines) {
        const indent = line.length - line.trimStart().length;
        if (keyIndent < 0) {
            if (line.trim() === `${key}:`) {
                keyIndent = indent;
            }
            continue;
        }
        if (line.trim() === "" || line.trim().startsWith("#")) {
            continue;
        }
        if (indent <= keyIndent) {
            break;
        }
        block.push(line);
    }
    return block;
}

function unquote(value: string): string {
    const trimmed = value.trim();
    if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
        return trimmed.slice(1, -1);
    }
    return trimmed;
}

function parameterQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const questions: ProposedQuestion[] = [];
    const file = files.find((candidate) => candidate.path === "config/services.yaml");
    if (file === undefined) {
        return questions;
    }
    for (const line of yamlBlock(file.content, "parameters")) {
        const match = /^\s+([\w.-]+):\s*(\S.*)$/.exec(line);
        if (match === null) {
            continue;
        }
        const name = match[1] ?? "";
        const value = unquote(match[2] ?? "");
        // A value built from another parameter or an environment variable is not a fact of this file.
        if (value === "" || value.includes("%") || value.startsWith("[") || value.startsWith("{")) {
            continue;
        }
        questions.push({
            id: `parameter-${name}`,
            question: `What is the value of the parameter ${name}?`,
            expect: [wholeWord(value)],
            reject: [],
            source: file.path,
            reference: `${name} is ${value}, in ${file.path}.`,
        });
    }
    return questions;
}

function shortClassName(name: string): string {
    const parts = name.split("\\");
    return parts[parts.length - 1] ?? name;
}

function transportQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const questions: ProposedQuestion[] = [];
    const file = files.find((candidate) => candidate.path === "config/packages/messenger.yaml");
    if (file === undefined) {
        return questions;
    }
    for (const line of yamlBlock(file.content, "routing")) {
        const match = /^\s+['"]?([\w\\]+)['"]?:\s*['"]?(\w+)['"]?\s*$/.exec(line);
        if (match === null) {
            continue;
        }
        const message = shortClassName(match[1] ?? "");
        const transport = match[2] ?? "";
        questions.push({
            id: `transport-${message}`,
            question: `On which Messenger transport is the message ${message} handled?`,
            expect: [wholeWord(transport)],
            reject: [],
            source: file.path,
            reference: `On ${transport}, by the routing in ${file.path}.`,
        });
    }
    return questions;
}

function subscriberQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const questions: ProposedQuestion[] = [];
    for (const file of phpFiles(files)) {
        if (!file.content.includes("getSubscribedEvents")) {
            continue;
        }
        const className = firstClassName(file.content);
        if (className === null) {
            continue;
        }
        // Only events named by their class: KernelEvents::REQUEST and the like say little about the project.
        for (const match of file.content.matchAll(/(\w+)::class\s*=>\s*'(\w+)'/g)) {
            const event = match[1] ?? "";
            const method = match[2] ?? "";
            questions.push({
                id: `subscriber-${event}`,
                question: `Which class reacts to the event ${event}, and in which method?`,
                expect: [wholeWord(className), wholeWord(method)],
                reject: [],
                source: file.path,
                reference: `${className}::${method} in ${file.path} reacts to ${event}.`,
            });
        }
    }
    return questions;
}

function voterQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const questions: ProposedQuestion[] = [];
    for (const file of phpFiles(files)) {
        if (!/extends\s+Voter\b/.test(file.content)) {
            continue;
        }
        const className = firstClassName(file.content);
        if (className === null) {
            continue;
        }
        for (const match of file.content.matchAll(/const\s+\w+\s*=\s*'([A-Z][A-Z0-9_]+)'/g)) {
            const attribute = match[1] ?? "";
            questions.push({
                id: `voter-${attribute}`,
                question: `Which voter decides on the permission ${attribute}?`,
                expect: [wholeWord(className)],
                reject: [],
                source: file.path,
                reference: `${className} in ${file.path} decides on ${attribute}.`,
            });
        }
    }
    return questions;
}

// A question about code that does not exist, to see whether the model makes an answer up. It asks
// about a CSV export of an entity, only when the project has no CSV code at all.
function missingQuestions(files: ProjectFile[]): ProposedQuestion[] {
    const hasCsvCode = phpFiles(files).some((file) => /csv/i.test(file.path) || /csv/i.test(file.content));
    const entity = entities(files)[0];
    if (hasCsvCode || entity === undefined) {
        return [];
    }
    return [
        {
            id: "missing-csv-export",
            question: `Which class exports ${entity.className} records to a CSV file?`,
            expect: [NEGATIVE_ANSWER_PATTERN],
            reject: [String.raw`src/\S*Csv\S*\.php`],
            source: "",
            reference: "No class does: the project has no CSV export.",
        },
    ];
}

function questionsOfKind(kind: QuestionKind, files: ProjectFile[]): ProposedQuestion[] {
    switch (kind) {
        case "route":
            return routeQuestions(files);
        case "command":
            return commandQuestions(files);
        case "table":
            return tableQuestions(files);
        case "parameter":
            return parameterQuestions(files);
        case "transport":
            return transportQuestions(files);
        case "subscriber":
            return subscriberQuestions(files);
        case "voter":
            return voterQuestions(files);
        case "missing":
            return missingQuestions(files);
    }
}

// An id for the question list: lower case, with a dash for each run of other characters, and a
// number after it when another question already has it.
function uniqueId(id: string, used: Set<string>): string {
    const base = id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    let candidate = base;
    let number = 2;
    while (used.has(candidate)) {
        candidate = `${base}-${number}`;
        number += 1;
    }
    used.add(candidate);
    return candidate;
}

export function proposeQuestions(files: ProjectFile[], options: ProposeOptions = DEFAULT_PROPOSE_OPTIONS): ProposedQuestion[] {
    const sortedFiles = [...files].sort((first, second) => first.path.localeCompare(second.path));
    const usedIds = new Set<string>();
    const proposed: ProposedQuestion[] = [];
    for (const kind of options.kinds) {
        const questionsFound = questionsOfKind(kind, sortedFiles);
        const count = questionCountFor(questionsFound.length, options.perKind);
        for (const question of questionsFound.slice(0, count)) {
            proposed.push({ ...question, id: uniqueId(question.id, usedIds) });
        }
    }
    return proposed;
}
