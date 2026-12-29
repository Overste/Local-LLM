// What the measurements of the build agent share: the search before a run and the run itself. See
// measure-build-agent.ts and measure-build-agent-tasks.ts.
import { writeFileSync } from "node:fs";
import { readBuildAgentRun } from "../src/build-agent-eval.ts";
import type { BuildAgentRun } from "../src/build-agent-eval.ts";
import type { HarnessConfig } from "../src/config.ts";
import { listProjectFiles } from "../src/explore-prompt.ts";
import { searchProject } from "../src/explore-search.ts";
import type { SearchHit } from "../src/explore-search.ts";
import { askExtraWords } from "../src/explore-words.ts";
import { setOllamaKeepAlive } from "../src/model-server.ts";
import { HarnessError } from "../src/output.ts";
import { info, LOCAL_LLM, REPO_ROOT } from "./project-questions.ts";

// After this many runs in a row that did not reach the model, something is wrong.
export const MAXIMUM_PROBLEMS_IN_A_ROW = 2;

// The exit status of "timeout" when it stopped the command.
const TIMEOUT_EXIT_STATUS = 124;
// OpenCode's own requests keep the model loaded after this one.
const LOAD_KEEP_ALIVE_SECONDS = 600;

export interface FoundCode {
    hits: SearchHit[];
    seconds: number;
}

export const NO_CODE: FoundCode = { hits: [], seconds: 0 };

// The first run would otherwise wait for the model to load, and look slower than it is.
export async function loadModel(config: HarnessConfig): Promise<void> {
    if (config.model.serverKind !== "ollama") {
        return;
    }
    info(`Loading the model ${config.model.name}`);
    await setOllamaKeepAlive(config, LOAD_KEEP_ALIVE_SECONDS);
}

// The same search as explore_code does before its agent starts.
export async function findCode(config: HarnessConfig, projectDir: string, request: string, signal: AbortSignal): Promise<FoundCode> {
    const startedAt = Date.now();
    let extraWords: string[] = [];
    try {
        extraWords = await askExtraWords(config, request, null, signal);
    } catch (error) {
        if (!(error instanceof HarnessError)) {
            throw error;
        }
        info(`searching without extra words: ${error.what}`);
    }
    const hits = await searchProject(projectDir, listProjectFiles(projectDir).paths, request, null, extraWords);
    return { hits, seconds: (Date.now() - startedAt) / 1000 };
}

// The same start of OpenCode as in bin/eval.sh.
export async function startBuildAgent(
    prompt: string,
    projectDir: string,
    eventsFile: string,
    timeLimitSeconds: number,
    signal: AbortSignal,
): Promise<BuildAgentRun> {
    const command = [
        LOCAL_LLM,
        "exec",
        "--workdir",
        projectDir,
        "require-harness",
        "timeout",
        String(timeLimitSeconds),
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
