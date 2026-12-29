// What the measurements that ask questions about existing projects share: the projects, the
// questions, the commands they run and the table they print. See measure-claude-code.ts and
// measure-build-agent.ts. measure-build-agent-tasks.ts uses the parts that are not about questions.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { EvalQuestion } from "../src/eval-questions.ts";

export const REPO_ROOT = path.resolve(import.meta.dir, "../..");
export const LOCAL_LLM = path.join(REPO_ROOT, "bin/local-llm");
export const ALL_SETS = ["linkding", "umami"];

const SINGLE_FILE_SETS_DIR = path.join(REPO_ROOT, "eval/explore-projects");
const SEVERAL_FILES_SETS_DIR = path.join(REPO_ROOT, "eval/claude-code");
// out/ is not in git.
const PROJECTS_SOURCE_DIR = path.join(REPO_ROOT, "out/explore-projects");

export class EvalError extends Error {
    readonly fix: string;

    constructor(message: string, fix: string) {
        super(message);
        this.fix = fix;
    }
}

export function info(message: string): void {
    console.log(`==> ${message}`);
}

export function readJson(file: string): any {
    return JSON.parse(readFileSync(file, "utf8"));
}

function readQuestions(set: string, questionsFile: string, severalFiles: boolean): EvalQuestion[] {
    const questions: EvalQuestion[] = [];
    for (const entry of readJson(questionsFile)) {
        questions.push({ set, id: entry.id, question: entry.question, expect: entry.expect, reject: entry.reject, severalFiles });
    }
    return questions;
}

// The questions of one file each, which bin/eval-explore.sh asks the explore agent too.
export function readSingleFileQuestions(set: string): EvalQuestion[] {
    return readQuestions(set, path.join(SINGLE_FILE_SETS_DIR, set, "questions.json"), false);
}

// The questions that need several files.
export function readSeveralFilesQuestions(set: string): EvalQuestion[] {
    return readQuestions(set, path.join(SEVERAL_FILES_SETS_DIR, set, "questions.json"), true);
}

// The questions with these ids, or all of them when there are no ids.
export function selectQuestions(questions: EvalQuestion[], ids: string[]): EvalQuestion[] {
    if (ids.length === 0) {
        return questions;
    }
    for (const id of ids) {
        if (!questions.some((question) => question.id === id)) {
            throw new EvalError(`unknown question '${id}'`, `use one or more of: ${questions.map((question) => question.id).join(", ")}`);
        }
    }
    return questions.filter((question) => ids.includes(question.id));
}

export function checkSetNames(sets: string[]): void {
    for (const set of sets) {
        if (!ALL_SETS.includes(set)) {
            throw new EvalError(`unknown question set '${set}'`, `use one or more of: ${ALL_SETS.join(",")}`);
        }
    }
}

// Runs a command to its end and gives what it printed. Each program that a measurement starts gets a
// folder of its own: in WSL, a terminal can lose track of its folder on a Windows drive, and Claude
// Code then stops with "The current working directory was deleted".
// An exported session of OpenCode holds every file that the agent read in it.
const MAXIMUM_OUTPUT_BYTES = 256 * 1024 * 1024;

export function run(command: string, args: string[], fix: string): string {
    const result = spawnSync(command, args, { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: MAXIMUM_OUTPUT_BYTES });
    if (result.error !== undefined) {
        throw new EvalError(`could not run ${command}: ${result.error.message}`, fix);
    }
    if (result.status !== 0) {
        throw new EvalError(`${command} ${args.join(" ")} failed: ${result.stderr.trim()}`, fix);
    }
    return result.stdout.trim();
}

export function readCommit(): string {
    const commit = run("git", ["-C", REPO_ROOT, "rev-parse", "--short", "HEAD"], "run this from a git checkout of the repo");
    const changes = run("git", ["-C", REPO_ROOT, "status", "--porcelain"], "run this from a git checkout of the repo");
    if (changes !== "") {
        return `${commit}-dirty`;
    }
    return commit;
}

// The results of earlier runs, one JSON object per line.
export function readResults<Result>(resultsFile: string): Result[] {
    if (!existsSync(resultsFile)) {
        return [];
    }
    const lines = readFileSync(resultsFile, "utf8").split("\n");
    return lines.filter((line) => line !== "").map((line) => JSON.parse(line));
}

// The same start as bin/eval-explore.sh: a stopped Docker or a broken model server stops the
// measurement, instead of giving sessions that fail.
export function checkLocalModel(): void {
    info("Checking the setup of the local model: local-llm verify --no-agent");
    const verify = spawnSync(LOCAL_LLM, ["verify", "--no-agent"], { cwd: REPO_ROOT, stdio: ["ignore", "inherit", "inherit"] });
    if (verify.status !== 0) {
        throw new EvalError("verify found a problem, see the failed checks above", "fix it, then run: local-llm verify --no-agent");
    }
}

// Fetches the one commit that a set.json names. A checkout of an earlier run is used again.
export function fetchProject(setFile: string, projectDir: string): void {
    const repository = readJson(setFile).repository;
    if (existsSync(path.join(projectDir, ".git"))) {
        const head = spawnSync("git", ["-C", projectDir, "rev-parse", "--verify", "--quiet", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" });
        if (head.stdout.trim() === repository.commit) {
            return;
        }
    }
    info(`Fetching ${repository.url} at ${repository.commit}`);
    const fix = "check your internet connection and the room on your disk, and run this again";
    rmSync(projectDir, { recursive: true, force: true });
    run("git", ["init", "--quiet", projectDir], fix);
    run("git", ["-C", projectDir, "fetch", "--quiet", "--depth", "1", repository.url, repository.commit], fix);
    run("git", ["-C", projectDir, "-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"], fix);
}

// Makes a new copy of the project, or replaces the one that is there. The container of the agent only
// sees the projects folder, so copiesDir must be in it.
export function copyProject(set: string, copiesDir: string): void {
    const source = path.join(PROJECTS_SOURCE_DIR, set);
    fetchProject(path.join(SINGLE_FILE_SETS_DIR, set, "set.json"), source);
    const copy = path.join(copiesDir, set);
    info(`Copying ${set} to ${copy}`);
    rmSync(copy, { recursive: true, force: true });
    cpSync(source, copy, {
        recursive: true,
        filter: (file) => file !== path.join(source, ".git"),
    });
}

export function printTable(rows: string[][]): void {
    const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
    for (const row of rows) {
        const cells = row.map((cell, column) => cell.padEnd(widths[column]));
        console.log(cells.join("  ").trimEnd());
    }
}
