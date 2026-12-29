// Measures whether the build agent of OpenCode answers better when it gets the code that the search
// of explore_code finds: it asks the agent questions about existing projects without that code and
// with it, and compares the right answers. See bin/eval-build-agent.sh, which starts this script.
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildAgentPrompt, differenceLine, questionRows, readBuildAgentRun, resultKey, variantRows, VARIANTS } from "../src/build-agent-eval.ts";
import type { BuildAgentResult, BuildAgentRun, Variant } from "../src/build-agent-eval.ts";
import type { HarnessConfig } from "../src/config.ts";
import { answerProblem } from "../src/eval-questions.ts";
import type { EvalQuestion } from "../src/eval-questions.ts";
import { listProjectFiles } from "../src/explore-prompt.ts";
import { searchProject } from "../src/explore-search.ts";
import type { SearchHit } from "../src/explore-search.ts";
import { askExtraWords } from "../src/explore-words.ts";
import { setOllamaKeepAlive } from "../src/model-server.ts";
import { formatError, HarnessError } from "../src/output.ts";
import {
    ALL_SETS,
    checkLocalModel,
    checkSetNames,
    copyProject,
    EvalError,
    info,
    LOCAL_LLM,
    printTable,
    readCommit,
    readResults,
    readSeveralFilesQuestions,
    readSingleFileQuestions,
    REPO_ROOT,
    run,
    selectQuestions,
} from "./project-questions.ts";

const USAGE = "usage: bin/eval-build-agent.sh [--sets <name>,<name>] [--questions <id>,<id>] [--repeat <n>] [--report]";

// out/ is not in git: the answers quote the projects.
const RESULTS_FILE = path.join(REPO_ROOT, "out/build-agent-results.jsonl");
const RUNS_DIR = path.join(REPO_ROOT, "out/build-agent-runs");

const DEFAULT_REPEAT = 2;
const TIME_LIMIT_SECONDS = 300;
// The exit status of "timeout" when it stopped the command.
const TIMEOUT_EXIT_STATUS = 124;
// OpenCode's own requests keep the model loaded after this one.
const LOAD_KEEP_ALIVE_SECONDS = 600;
// After this many runs in a row that did not reach the model, something is wrong.
const MAXIMUM_PROBLEMS_IN_A_ROW = 2;

interface Options {
    sets: string[];
    // Empty for all questions.
    questionIds: string[];
    repeat: number;
    onlyReport: boolean;
}

interface PlannedRun {
    question: EvalQuestion;
    variant: Variant;
    attempt: number;
}

interface FoundCode {
    hits: SearchHit[];
    seconds: number;
}

function parseOptions(args: string[]): Options {
    const options: Options = { sets: ALL_SETS, questionIds: [], repeat: DEFAULT_REPEAT, onlyReport: false };
    for (let index = 0; index < args.length; index++) {
        const name = args[index];
        if (name === "--report") {
            options.onlyReport = true;
            continue;
        }
        index += 1;
        const value = args[index];
        if (value === undefined) {
            throw new EvalError(`unknown option, or no value for ${name}`, USAGE);
        }
        if (name === "--sets") {
            options.sets = value.split(",");
        } else if (name === "--questions") {
            options.questionIds = value.split(",");
        } else if (name === "--repeat") {
            options.repeat = Number(value);
        } else {
            throw new EvalError(`unknown option ${name}`, USAGE);
        }
    }
    checkSetNames(options.sets);
    if (!Number.isInteger(options.repeat) || options.repeat < 1) {
        throw new EvalError("--repeat must be a whole number of 1 or more", USAGE);
    }
    return options;
}

// Both variants of a question come right after each other. So a measurement that stops halfway still
// compares the same questions, and a computer that gets slower slows down both.
function planRuns(questions: EvalQuestion[], repeat: number): PlannedRun[] {
    const planned: PlannedRun[] = [];
    for (let attempt = 1; attempt <= repeat; attempt++) {
        for (const question of questions) {
            for (const variant of VARIANTS) {
                planned.push({ question, variant, attempt });
            }
        }
    }
    return planned;
}

// The first question would otherwise wait for the model to load, and look slower than it is.
async function loadModel(config: HarnessConfig): Promise<void> {
    if (config.model.serverKind !== "ollama") {
        return;
    }
    info(`Loading the model ${config.model.name}`);
    await setOllamaKeepAlive(config, LOAD_KEEP_ALIVE_SECONDS);
}

// The same search as explore_code does before its agent starts.
async function findCode(config: HarnessConfig, projectDir: string, question: string, signal: AbortSignal): Promise<FoundCode> {
    const startedAt = Date.now();
    let extraWords: string[] = [];
    try {
        extraWords = await askExtraWords(config, question, null, signal);
    } catch (error) {
        if (!(error instanceof HarnessError)) {
            throw error;
        }
        info(`searching without extra words: ${error.what}`);
    }
    const hits = await searchProject(projectDir, listProjectFiles(projectDir).paths, question, null, extraWords);
    return { hits, seconds: (Date.now() - startedAt) / 1000 };
}

// The same start of OpenCode as in bin/eval.sh.
async function askBuildAgent(prompt: string, projectDir: string, eventsFile: string, signal: AbortSignal): Promise<BuildAgentRun> {
    const command = [
        LOCAL_LLM,
        "exec",
        "--workdir",
        projectDir,
        "require-harness",
        "timeout",
        String(TIME_LIMIT_SECONDS),
        "opencode",
        "run",
        "--agent",
        "build",
        "--title",
        "eval",
        "--format",
        "json",
        prompt,
    ];
    const agent = Bun.spawn(command, { cwd: REPO_ROOT, stdin: "ignore", stdout: "pipe", stderr: "pipe", signal, killSignal: "SIGINT" });
    const [events, errorOutput, exitStatus] = await Promise.all([new Response(agent.stdout).text(), new Response(agent.stderr).text(), agent.exited]);
    writeFileSync(eventsFile, events);
    const agentRun = readBuildAgentRun(events, exitStatus === TIMEOUT_EXIT_STATUS);
    if (agentRun.setupProblem !== null && errorOutput.trim() !== "") {
        agentRun.setupProblem += `: ${errorOutput.trim().split("\n").slice(-3).join("\n")}`;
    }
    return agentRun;
}

function printReport(results: BuildAgentResult[]): void {
    const groups = new Map<string, BuildAgentResult[]>();
    for (const result of results) {
        const name = `commit ${result.commit}, ${result.model}, context ${result.contextTokens}`;
        groups.set(name, [...(groups.get(name) ?? []), result]);
    }
    for (const [name, groupResults] of groups) {
        console.log(`\n${name}`);
        printTable(questionRows(groupResults));
        console.log("");
        printTable(variantRows(groupResults));
        console.log("");
        console.log(differenceLine(groupResults));
    }
    console.log("");
    console.log("Only questions that both variants have answered count. right: of all answers, with the 95% interval.");
    console.log("one file, several files: right answers by how many files the answer needs.");
    console.log("seconds: of the whole question, the search included.");
}

async function askQuestions(plannedRuns: PlannedRun[], config: HarnessConfig, commit: string, signal: AbortSignal): Promise<void> {
    checkLocalModel();
    await loadModel(config);
    const runDir = path.join(RUNS_DIR, new Date().toISOString().replaceAll(":", "").slice(0, 17));
    mkdirSync(runDir, { recursive: true });
    const copiesDir = path.join(config.projectsDir, `.local-llm-eval-build-agent.${process.pid}`);
    let problemsInARow = 0;
    let asked = 0;
    try {
        for (const set of new Set(plannedRuns.map((plannedRun) => plannedRun.question.set))) {
            copyProject(set, copiesDir);
        }
        for (const { question, variant, attempt } of plannedRuns) {
            asked += 1;
            const projectDir = path.join(copiesDir, question.set);
            const fileStart = path.join(runDir, `${question.set}.${question.id}.${variant}.${attempt}`);
            let found: FoundCode = { hits: [], seconds: 0 };
            if (variant === "with_code") {
                found = await findCode(config, projectDir, question.question, signal);
            }
            const prompt = buildAgentPrompt(question.question, found.hits);
            writeFileSync(`${fileStart}.prompt.txt`, prompt);
            const startedAt = Date.now();
            const agentRun = await askBuildAgent(prompt, projectDir, `${fileStart}.events.jsonl`, signal);
            const seconds = found.seconds + (Date.now() - startedAt) / 1000;
            if (signal.aborted) {
                return;
            }

            const label = `${String(asked).padStart(3)}/${plannedRuns.length}  ${question.id.padEnd(26)}  ${variant.padEnd(12)}`;
            if (agentRun.setupProblem !== null) {
                console.log(`${label}  ERROR  ${agentRun.setupProblem}`);
                problemsInARow += 1;
                if (problemsInARow === MAXIMUM_PROBLEMS_IN_A_ROW) {
                    throw new EvalError(`${problemsInARow} runs in a row did not reach the model`, `run: local-llm verify, and see ${runDir}`);
                }
                continue;
            }
            problemsInARow = 0;
            const reason = agentRun.noAnswerReason ?? answerProblem(agentRun.answer, question);
            const result: BuildAgentResult = {
                commit,
                model: config.model.name,
                contextTokens: config.model.contextTokens,
                set: question.set,
                question: question.id,
                severalFiles: question.severalFiles,
                variant,
                attempt,
                isRight: reason === "",
                reason,
                answer: agentRun.answer,
                seconds,
                searchSeconds: found.seconds,
                foundFiles: found.hits.map((hit) => hit.path),
                stats: agentRun.stats,
            };
            appendFileSync(RESULTS_FILE, `${JSON.stringify(result)}\n`);
            let verdict = "right";
            if (!result.isRight) {
                verdict = "WRONG";
            }
            console.log(`${label}  ${verdict}  ${seconds.toFixed(0).padStart(4)} s  ${reason}`);

            if (agentRun.changedFiles) {
                info("The agent used a tool that changes files, so the next question gets a new copy");
                copyProject(question.set, copiesDir);
            }
        }
    } finally {
        rmSync(copiesDir, { recursive: true, force: true });
    }
}

async function main(): Promise<number> {
    const options = parseOptions(process.argv.slice(2));
    if (options.onlyReport) {
        printReport(readResults<BuildAgentResult>(RESULTS_FILE));
        return 0;
    }
    const allQuestions = options.sets.flatMap((set) => [...readSingleFileQuestions(set), ...readSeveralFilesQuestions(set)]);
    const questions = selectQuestions(allQuestions, options.questionIds);
    const config: HarnessConfig = JSON.parse(run(LOCAL_LLM, ["config"], "run: local-llm setup"));
    const { name: model, contextTokens } = config.model;
    const commit = readCommit();
    const answered = new Set(readResults<BuildAgentResult>(RESULTS_FILE).map(resultKey));
    const planned = planRuns(questions, options.repeat);
    const plannedRuns = planned.filter(
        ({ question, variant, attempt }) =>
            !answered.has(resultKey({ commit, model, contextTokens, set: question.set, question: question.id, variant, attempt })),
    );
    info(`${plannedRuns.length} question(s) for the build agent with ${model}; ${planned.length - plannedRuns.length} of ${planned.length} have an answer already`);

    // Ctrl-C ends the running question, and then the copies are removed.
    const stop = new AbortController();
    process.on("SIGINT", () => stop.abort());
    process.on("SIGTERM", () => stop.abort());
    if (plannedRuns.length > 0) {
        await askQuestions(plannedRuns, config, commit, stop.signal);
    }
    if (stop.signal.aborted) {
        info("Stopped. The same command goes on where this one stopped");
        return 130;
    }
    const isOfThisSetup = (result: BuildAgentResult): boolean =>
        result.commit === commit && result.model === model && result.contextTokens === contextTokens;
    printReport(readResults<BuildAgentResult>(RESULTS_FILE).filter(isOfThisSetup));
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
