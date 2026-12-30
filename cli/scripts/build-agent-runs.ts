// What the measurements of the build agent share: the search before a run and the run itself. See
// measure-build-agent.ts and measure-build-agent-tasks.ts.
import { writeFileSync } from "node:fs";
import type { SearchHit } from "../../opencode/config/search/explore-search.ts";
import { findCode as searchForRequest } from "../../opencode/config/search/found-code.ts";
import { filesGivenByPlugin, readBuildAgentRun } from "../src/build-agent-eval.ts";
import type { BuildAgentRun } from "../src/build-agent-eval.ts";
import type { HarnessConfig } from "../src/config.ts";
import { cpuPercent, fitsOnGpu, loadAndReadGpuUse } from "../src/gpu-fit.ts";
import { chatModel, modelServerUrl, setOllamaKeepAlive } from "../src/model-server.ts";
import { EvalError, info, LOCAL_LLM, REPO_ROOT, run } from "./project-questions.ts";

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

// A model that runs partly on the CPU is several times slower, so its answers can miss the time limit
// although the model knows them.
export async function checkWholeModelOnGpu(config: HarnessConfig): Promise<void> {
    if (config.model.serverKind !== "ollama") {
        throw new EvalError("--require-gpu works only with Ollama", "leave out --require-gpu");
    }
    const use = await loadAndReadGpuUse(modelServerUrl(config), config.model.name);
    const gigabytes = (use.sizeBytes / 1024 ** 3).toFixed(1);
    if (!fitsOnGpu(use)) {
        throw new EvalError(
            `the model takes ${gigabytes} GiB with ${config.model.contextTokens} tokens of context, and ${cpuPercent(use)}% of it runs on the CPU`,
            "close programs that use the GPU, set Ollama's memory settings (see the README), or lower contextTokens",
        );
    }
    info(`The whole model is in the GPU's memory: ${gigabytes} GiB with ${config.model.contextTokens} tokens of context`);
}

// The same search as the plugin found-code.ts does.
export async function findCode(config: HarnessConfig, projectDir: string, request: string, signal: AbortSignal): Promise<FoundCode> {
    const startedAt = Date.now();
    const { hits, problem } = await searchForRequest(projectDir, request, chatModel(config), signal);
    if (problem !== null) {
        info(`searched without extra words: ${problem}`);
    }
    return { hits, seconds: (Date.now() - startedAt) / 1000 };
}

// Whether the plugin found-code.ts gives the agent code. A measurement decides this itself, whatever
// the config says.
export type FoundCodePlugin = "on" | "off";

// The same start of OpenCode as in bin/eval.sh.
export async function startBuildAgent(
    prompt: string,
    projectDir: string,
    eventsFile: string,
    timeLimitSeconds: number,
    foundCodePlugin: FoundCodePlugin,
    signal: AbortSignal,
): Promise<BuildAgentRun> {
    const command = [
        LOCAL_LLM,
        "exec",
        "--workdir",
        projectDir,
        "require-harness",
        "env",
        `LOCAL_LLM_FOUND_CODE=${foundCodePlugin}`,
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

// Asks OpenCode which files the plugin gave the agent in a run.
export function readFilesGivenByPlugin(sessionId: string, projectDir: string): string[] {
    const command = ["exec", "--workdir", projectDir, "opencode", "session", "export", sessionId];
    return filesGivenByPlugin(run(LOCAL_LLM, command, "run: local-llm verify"));
}
