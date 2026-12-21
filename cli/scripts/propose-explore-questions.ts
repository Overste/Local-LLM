// Proposes questions for bin/eval-explore.sh from the code of a Symfony project.
//   bun cli/scripts/propose-explore-questions.ts <project> [--per-kind <n|auto>] [--kinds <a,b>] [--output <file>]
// --per-kind auto, the default, proposes more questions for a project with more routes, tables and
// other facts: the square root of their number per kind, from 2 to 10.
// Without --output it prints the list. Read the list before you use it: drop what is dull, and add
// a few questions of your own about how things work, which no search can find.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PROPOSE_OPTIONS, proposeQuestions, QUESTION_KINDS } from "../src/explore-propose.ts";
import type { ProjectFile, QuestionKind } from "../src/explore-propose.ts";

// Only these folders hold the facts it looks for. vendor/ and var/ are left out.
const SEARCHED_FOLDERS = ["src", "config"];
const SEARCHED_EXTENSIONS = [".php", ".yaml", ".yml"];

function fail(message: string): never {
    process.stderr.write(`error: ${message}\n`);
    process.exit(1);
}

function readProjectFiles(projectDir: string): ProjectFile[] {
    const files: ProjectFile[] = [];
    const folders = SEARCHED_FOLDERS.map((folder) => path.join(projectDir, folder)).filter((folder) => existsSync(folder));
    while (folders.length > 0) {
        const folder = folders.pop() as string;
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
            const fullPath = path.join(folder, entry.name);
            if (entry.isDirectory()) {
                folders.push(fullPath);
                continue;
            }
            if (!SEARCHED_EXTENSIONS.includes(path.extname(entry.name))) {
                continue;
            }
            const relativePath = path.relative(projectDir, fullPath).split(path.sep).join("/");
            files.push({ path: relativePath, content: readFileSync(fullPath, "utf8") });
        }
    }
    return files;
}

function parseKinds(value: string): QuestionKind[] {
    const kinds: QuestionKind[] = [];
    for (const name of value.split(",")) {
        const kind = QUESTION_KINDS.find((known) => known === name.trim());
        if (kind === undefined) {
            fail(`unknown kind '${name}'; the kinds are ${QUESTION_KINDS.join(", ")}`);
        }
        kinds.push(kind);
    }
    return kinds;
}

const args = process.argv.slice(2);
let projectDir: string | null = null;
let perKind: number | "auto" = DEFAULT_PROPOSE_OPTIONS.perKind;
let kinds: readonly QuestionKind[] = DEFAULT_PROPOSE_OPTIONS.kinds;
let outputFile: string | null = null;
for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    const value = args[index + 1];
    if (arg === "--per-kind" || arg === "--kinds" || arg === "--output") {
        if (value === undefined) {
            fail(`${arg} needs a value`);
        }
        index += 1;
        if (arg === "--per-kind") {
            if (value === "auto") {
                perKind = "auto";
            } else {
                perKind = Number(value);
                if (!Number.isInteger(perKind) || perKind < 1) {
                    fail(`--per-kind must be auto or a whole number of 1 or more, got '${value}'`);
                }
            }
        } else if (arg === "--kinds") {
            kinds = parseKinds(value);
        } else {
            outputFile = value;
        }
        continue;
    }
    if (arg.startsWith("-") || projectDir !== null) {
        fail(`unknown argument '${arg}'`);
    }
    projectDir = arg;
}

if (projectDir === null) {
    fail("name the project folder: bun cli/scripts/propose-explore-questions.ts <project>");
}
if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) {
    fail(`there is no folder at ${projectDir}`);
}

const questions = proposeQuestions(readProjectFiles(projectDir), { perKind, kinds });
if (questions.length === 0) {
    fail(`found no routes, commands, tables, parameters, transports, subscribers or voters in ${projectDir}/src and ${projectDir}/config`);
}
const json = `${JSON.stringify(questions, null, 4)}\n`;
if (outputFile === null) {
    process.stdout.write(json);
} else {
    if (existsSync(outputFile)) {
        fail(`${outputFile} exists already; remove it or name another file`);
    }
    writeFileSync(outputFile, json);
    process.stderr.write(`Wrote ${questions.length} questions to ${outputFile}. Read them before you use them.\n`);
}
