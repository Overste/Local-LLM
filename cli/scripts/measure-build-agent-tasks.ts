// Measures whether the build agent of OpenCode changes code better when it gets the code that the
// search of the project finds: it gives the agent small tasks in existing projects without that code
// and with it, and compares the solved tasks. See bin/eval-build-agent-tasks.sh, which starts this
// script.
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { measuredModelName, resultKey, withFoundCode } from "../src/build-agent-eval.ts";
import type { BuildAgentRun, Variant } from "../src/build-agent-eval.ts";
import { changedFilesProblem, hasRightFiles, taskDifferenceLine, taskModelRows, taskRows, TASK_VARIANTS, taskVariantRows } from "../src/build-agent-tasks-eval.ts";
import type { BuildAgentTaskResult } from "../src/build-agent-tasks-eval.ts";
import type { HarnessConfig } from "../src/config.ts";
import { formatError, HarnessError } from "../src/output.ts";
import { checkWholeModelOnGpu, findCode, loadModel, MAXIMUM_PROBLEMS_IN_A_ROW, NO_CODE, startBuildAgent } from "./build-agent-runs.ts";
import type { FoundCode } from "./build-agent-runs.ts";
import {
    checkLocalModel,
    EvalError,
    fetchProject,
    info,
    LOCAL_LLM,
    printTable,
    readCommit,
    readJson,
    readResults,
    REPO_ROOT,
    run,
} from "./project-questions.ts";

const USAGE =
    "usage: bin/eval-build-agent-tasks.sh [--tasks <id>,<id>] [--variants <name>,<name>] [--repeat <n>] [--require-gpu] [--report] [--check-tasks]";

const TASKS_DIR = path.join(REPO_ROOT, "eval/build-agent/tasks");
// The checks of TypeScript files import this one.
const TYPESCRIPT_LOADER = path.join(REPO_ROOT, "eval/build-agent/load-typescript.mjs");
const SETS_DIR = path.join(REPO_ROOT, "eval/explore-search");
// out/ is not in git: these files hold code of the projects.
const PROJECTS_SOURCE_DIR = path.join(REPO_ROOT, "out/build-agent-projects");
const RESULTS_FILE = path.join(REPO_ROOT, "out/build-agent-task-results.jsonl");
const RUNS_DIR = path.join(REPO_ROOT, "out/build-agent-task-runs");

const DEFAULT_REPEAT = 3;
const TIME_LIMIT_SECONDS = 600;
const GIT_FIX = "check that git works and that your disk has room, and run this again";

interface Options {
    // Empty for all tasks.
    taskIds: string[];
    variants: Variant[];
    repeat: number;
    // Stop when a part of the model runs on the CPU.
    requireGpu: boolean;
    onlyReport: boolean;
    onlyCheckTasks: boolean;
}

interface Task {
    id: string;
    project: string;
    prompt: string;
    // The files that a solution changes.
    files: string[];
    // The command that checks the changed project. It starts in the project, and its file is in the
    // folder above.
    check: string[];
}

interface PlannedRun {
    task: Task;
    variant: Variant;
    attempt: number;
}

function parseVariants(value: string): Variant[] {
    const variants: Variant[] = [];
    for (const name of value.split(",")) {
        const variant = TASK_VARIANTS.find((knownVariant) => knownVariant === name);
        if (variant === undefined) {
            throw new EvalError(`unknown variant ${name}; use ${TASK_VARIANTS.join(", ")}`, USAGE);
        }
        variants.push(variant);
    }
    return variants;
}

function parseOptions(args: string[]): Options {
    const options: Options = {
        taskIds: [],
        variants: TASK_VARIANTS,
        repeat: DEFAULT_REPEAT,
        requireGpu: false,
        onlyReport: false,
        onlyCheckTasks: false,
    };
    for (let index = 0; index < args.length; index++) {
        const name = args[index];
        if (name === "--report") {
            options.onlyReport = true;
            continue;
        }
        if (name === "--check-tasks") {
            options.onlyCheckTasks = true;
            continue;
        }
        if (name === "--require-gpu") {
            options.requireGpu = true;
            continue;
        }
        index += 1;
        const value = args[index];
        if (value === undefined) {
            throw new EvalError(`unknown option, or no value for ${name}`, USAGE);
        }
        if (name === "--tasks") {
            options.taskIds = value.split(",");
        } else if (name === "--variants") {
            options.variants = parseVariants(value);
        } else if (name === "--repeat") {
            options.repeat = Number(value);
        } else {
            throw new EvalError(`unknown option ${name}`, USAGE);
        }
    }
    if (!Number.isInteger(options.repeat) || options.repeat < 1) {
        throw new EvalError("--repeat must be a whole number of 1 or more", USAGE);
    }
    return options;
}

function readTasks(): Task[] {
    const tasks: Task[] = [];
    for (const id of readdirSync(TASKS_DIR).sort()) {
        const { project, files, check } = readJson(path.join(TASKS_DIR, id, "task.json"));
        const prompt = readFileSync(path.join(TASKS_DIR, id, "prompt.txt"), "utf8").trim();
        tasks.push({ id, project, prompt, files, check });
    }
    return tasks;
}

// The tasks with these ids, or all of them when there are no ids.
function selectTasks(tasks: Task[], ids: string[]): Task[] {
    if (ids.length === 0) {
        return tasks;
    }
    for (const id of ids) {
        if (!tasks.some((task) => task.id === id)) {
            throw new EvalError(`unknown task '${id}'`, `use one or more of: ${tasks.map((task) => task.id).join(", ")}`);
        }
    }
    return tasks.filter((task) => ids.includes(task.id));
}

// Each attempt does all tasks in each variant, right after each other. So a measurement that stops
// halfway still compares the same tasks.
function planRuns(tasks: Task[], variants: Variant[], repeat: number): PlannedRun[] {
    const planned: PlannedRun[] = [];
    for (let attempt = 1; attempt <= repeat; attempt++) {
        for (const task of tasks) {
            for (const variant of variants) {
                planned.push({ task, variant, attempt });
            }
        }
    }
    return planned;
}

// Docker Desktop on Windows can show another file mode than WSL does, which is no change of the agent.
function runGit(projectDir: string, args: string[]): string {
    return run("git", ["-C", projectDir, "-c", "core.fileMode=false", ...args], GIT_FIX);
}

// The container of the agent only sees the projects folder, so copiesDir must be in it.
function copyProjects(tasks: Task[], copiesDir: string): void {
    for (const project of new Set(tasks.map((task) => task.project))) {
        const source = path.join(PROJECTS_SOURCE_DIR, project);
        const copy = path.join(copiesDir, project);
        fetchProject(path.join(SETS_DIR, project, "set.json"), source);
        info(`Copying ${project} to ${copy}`);
        cpSync(source, copy, { recursive: true });
    }
}

// Removes what an earlier run changed, its commits and the files that git ignores included.
function restoreProject(projectDir: string, startCommit: string): void {
    runGit(projectDir, ["reset", "--quiet", "--hard", startCommit]);
    runGit(projectDir, ["clean", "--quiet", "-ffdx"]);
}

function listChangedFiles(projectDir: string, startCommit: string): string[] {
    runGit(projectDir, ["add", "--all"]);
    const names = runGit(projectDir, ["diff", "--cached", "--name-only", "--no-renames", startCommit]);
    return names.split("\n").filter((name) => name !== "");
}

// Runs the check of a task in the container, which has PHP, Python and Node. Gives the reason that
// the project does not pass, or empty. The files of the check are there only now, so the agent cannot
// read them during its run.
function checkProject(task: Task, projectDir: string): string {
    const checksDir = path.dirname(projectDir);
    const [program, checkFile] = task.check;
    const checkCopy = path.join(checksDir, checkFile);
    const loaderCopy = path.join(checksDir, path.basename(TYPESCRIPT_LOADER));
    copyFileSync(path.join(TASKS_DIR, task.id, checkFile), checkCopy);
    copyFileSync(TYPESCRIPT_LOADER, loaderCopy);
    const command = ["exec", "--workdir", projectDir, program, `../${checkFile}`];
    const result = spawnSync(LOCAL_LLM, command, { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    rmSync(checkCopy);
    rmSync(loaderCopy);
    if (result.error !== undefined) {
        throw new EvalError(`could not start ${LOCAL_LLM}: ${result.error.message}`, "run: local-llm verify");
    }
    if (result.status === 0) {
        return "";
    }
    // A check prints its reason. A project with a syntax error gives the error of the language.
    const output = result.stdout.trim() || result.stderr.trim();
    return output.split("\n").at(-1) || "the check failed";
}

// Tests the tasks, not a model: each check must refuse the untouched project and accept the solution.
function checkTasks(tasks: Task[], config: HarnessConfig): number {
    const copiesDir = path.join(config.projectsDir, `.local-llm-eval-build-agent.${process.pid}`);
    let problems = 0;
    try {
        copyProjects(tasks, copiesDir);
        for (const task of tasks) {
            const projectDir = path.join(copiesDir, task.project);
            const startCommit = runGit(projectDir, ["rev-parse", "HEAD"]);
            const untouchedReason = checkProject(task, projectDir);
            runGit(projectDir, ["apply", path.join(TASKS_DIR, task.id, "solution.patch")]);
            const solvedReason = changedFilesProblem(listChangedFiles(projectDir, startCommit), task.files) || checkProject(task, projectDir);
            restoreProject(projectDir, startCommit);
            let verdict = `ok     ${untouchedReason}`;
            if (untouchedReason === "") {
                verdict = "WRONG  the check passes without any change";
            } else if (solvedReason !== "") {
                verdict = `WRONG  the solution fails: ${solvedReason}`;
            }
            if (verdict.startsWith("WRONG")) {
                problems += 1;
            }
            console.log(`${task.id.padEnd(24)}  ${verdict}`);
        }
    } finally {
        rmSync(copiesDir, { recursive: true, force: true });
    }
    if (problems > 0) {
        throw new EvalError(`${problems} task(s) do not tell a solved project from an untouched one`, "fix the check or solution.patch of each task above");
    }
    info("Each check refuses the untouched project and accepts the solution");
    return 0;
}

function printReport(results: BuildAgentTaskResult[]): void {
    const groups = new Map<string, BuildAgentTaskResult[]>();
    for (const result of results) {
        const name = `commit ${result.commit}, ${result.model}, context ${result.contextTokens}`;
        groups.set(name, [...(groups.get(name) ?? []), result]);
    }
    for (const [name, groupResults] of groups) {
        const hasBothVariants = TASK_VARIANTS.every((variant) => groupResults.some((result) => result.variant === variant));
        if (!hasBothVariants) {
            continue;
        }
        console.log(`\n${name}`);
        printTable(taskRows(groupResults));
        console.log("");
        printTable(taskVariantRows(groupResults));
        console.log("");
        console.log(taskDifferenceLine(groupResults));
    }
    console.log("\nPer model, with the found code");
    printTable(taskModelRows(results));
    console.log("");
    console.log("Two variants are compared only on the runs that both have done. solved, right files: of all runs, with the 95% interval.");
    console.log("right files: the agent changed each file that the task needs, also when the change is wrong.");
    console.log("seconds: of the whole run, the search included.");
}

// Why the task is not solved, or empty. A run that stopped early can still have solved it.
function taskProblem(task: Task, agentRun: BuildAgentRun, changedFiles: string[], projectDir: string): string {
    const problem = changedFilesProblem(changedFiles, task.files) || checkProject(task, projectDir);
    if (problem !== "" && agentRun.noAnswerReason !== null) {
        return `${problem}; the agent ${agentRun.noAnswerReason}`;
    }
    return problem;
}

async function doTasks(plannedRuns: PlannedRun[], config: HarnessConfig, commit: string, requireGpu: boolean, signal: AbortSignal): Promise<void> {
    checkLocalModel();
    if (requireGpu) {
        await checkWholeModelOnGpu(config);
    }
    await loadModel(config);
    const runDir = path.join(RUNS_DIR, new Date().toISOString().replaceAll(":", "").slice(0, 17));
    mkdirSync(runDir, { recursive: true });
    const copiesDir = path.join(config.projectsDir, `.local-llm-eval-build-agent.${process.pid}`);
    let problemsInARow = 0;
    let started = 0;
    try {
        copyProjects(
            plannedRuns.map((plannedRun) => plannedRun.task),
            copiesDir,
        );
        for (const { task, variant, attempt } of plannedRuns) {
            started += 1;
            const projectDir = path.join(copiesDir, task.project);
            const startCommit = run("git", ["-C", path.join(PROJECTS_SOURCE_DIR, task.project), "rev-parse", "HEAD"], GIT_FIX);
            restoreProject(projectDir, startCommit);
            const fileStart = path.join(runDir, `${task.id}.${variant}.${attempt}`);
            let found: FoundCode = NO_CODE;
            if (variant === "with_code") {
                found = await findCode(config, projectDir, task.prompt, signal);
            }
            const prompt = withFoundCode(task.prompt, found.hits);
            writeFileSync(`${fileStart}.prompt.txt`, prompt);
            const startedAt = Date.now();
            const agentRun = await startBuildAgent(prompt, projectDir, `${fileStart}.events.jsonl`, TIME_LIMIT_SECONDS, "off", signal);
            const seconds = found.seconds + (Date.now() - startedAt) / 1000;
            if (signal.aborted) {
                return;
            }

            const label = `${String(started).padStart(3)}/${plannedRuns.length}  ${task.id.padEnd(22)}  ${variant.padEnd(12)}`;
            if (agentRun.setupProblem !== null) {
                console.log(`${label}  ERROR  ${agentRun.setupProblem}`);
                problemsInARow += 1;
                if (problemsInARow === MAXIMUM_PROBLEMS_IN_A_ROW) {
                    throw new EvalError(`${problemsInARow} runs in a row did not reach the model`, `run: local-llm verify, and see ${runDir}`);
                }
                continue;
            }
            problemsInARow = 0;
            const changedFiles = listChangedFiles(projectDir, startCommit);
            runGit(projectDir, ["diff", "--cached", `--output=${fileStart}.diff`, startCommit]);
            const reason = taskProblem(task, agentRun, changedFiles, projectDir);
            const result: BuildAgentTaskResult = {
                commit,
                model: measuredModelName(config.model),
                contextTokens: config.model.contextTokens,
                set: task.project,
                question: task.id,
                variant,
                attempt,
                isSolved: reason === "",
                hasRightFiles: hasRightFiles(changedFiles, task.files),
                reason,
                changedFiles,
                seconds,
                searchSeconds: found.seconds,
                foundFiles: found.hits.map((hit) => hit.path),
                stats: agentRun.stats,
            };
            appendFileSync(RESULTS_FILE, `${JSON.stringify(result)}\n`);
            let verdict = "solved";
            if (!result.isSolved) {
                verdict = "FAILED";
            }
            console.log(`${label}  ${verdict}  ${seconds.toFixed(0).padStart(4)} s  ${reason}`);
        }
    } finally {
        rmSync(copiesDir, { recursive: true, force: true });
    }
}

async function main(): Promise<number> {
    const options = parseOptions(process.argv.slice(2));
    if (options.onlyReport) {
        printReport(readResults<BuildAgentTaskResult>(RESULTS_FILE));
        return 0;
    }
    const tasks = selectTasks(readTasks(), options.taskIds);
    const config: HarnessConfig = JSON.parse(run(LOCAL_LLM, ["config"], "run: local-llm setup"));
    if (options.onlyCheckTasks) {
        return checkTasks(tasks, config);
    }
    const model = measuredModelName(config.model);
    const contextTokens = config.model.contextTokens;
    const commit = readCommit();
    const done = new Set(readResults<BuildAgentTaskResult>(RESULTS_FILE).map(resultKey));
    const planned = planRuns(tasks, options.variants, options.repeat);
    const plannedRuns = planned.filter(
        ({ task, variant, attempt }) => !done.has(resultKey({ commit, model, contextTokens, set: task.project, question: task.id, variant, attempt })),
    );
    info(`${plannedRuns.length} run(s) of the build agent with ${model}; ${planned.length - plannedRuns.length} of ${planned.length} are done already`);

    // Ctrl-C ends the running task, and then the copies are removed.
    const stop = new AbortController();
    process.on("SIGINT", () => stop.abort());
    process.on("SIGTERM", () => stop.abort());
    if (plannedRuns.length > 0) {
        await doTasks(plannedRuns, config, commit, options.requireGpu, stop.signal);
    }
    if (stop.signal.aborted) {
        info("Stopped. The same command goes on where this one stopped");
        return 130;
    }
    const isOfThisSetup = (result: BuildAgentTaskResult): boolean =>
        result.commit === commit && result.model === model && result.contextTokens === contextTokens;
    printReport(readResults<BuildAgentTaskResult>(RESULTS_FILE).filter(isOfThisSetup));
    return 0;
}

try {
    process.exit(await main());
} catch (error) {
    if (error instanceof EvalError) {
        console.error(`error: ${error.message}\n  fix: ${error.fix}`);
        process.exit(1);
    }
    if (error instanceof HarnessError) {
        console.error(formatError(error));
        process.exit(1);
    }
    throw error;
}
