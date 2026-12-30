import fs from "node:fs";
import { configFilePath, loadConfig, type HarnessConfig } from "../config.ts";
import { TOOL_NAME, TOOL_VERSION } from "../constants.ts";
import { hasTestCommands } from "../docker.ts";
import type { HostInfo } from "../host.ts";
import { endpointAnswers, listModels, modelServerUrl } from "../model-server.ts";
import { HarnessError } from "../output.ts";
import { runCommandInBackground, type CommandResult } from "../process-runner.ts";
import { changedSinceLastUp } from "../up-settings.ts";

const DOCKER_TIMEOUT_MS = 10_000;

export interface Problem {
    what: string;
    fix: string | null;
}

export interface ConfigStatus {
    state: "missing" | "wrong" | "right";
    filePath: string;
    problem: Problem | null;
}

export interface DockerStatus {
    state: "running" | "stopped" | "missing";
    // What the docker command said when it failed.
    detail: string | null;
    // True when every container that up starts for this config runs.
    servicesRunning: boolean;
    // True when at least one of them runs, so there is something to stop.
    anyServiceRunning: boolean;
    // The number of OpenCode sessions, in a terminal or an editor.
    sessions: number;
}

export interface ModelStatus {
    name: string;
    serverKind: "ollama" | "openai-compatible";
    url: string;
    answers: boolean;
    // False when the server answers but does not have the model. up builds it.
    present: boolean;
}

export interface UiStatus {
    toolVersion: string;
    config: ConfigStatus;
    projectsDir: string | null;
    docker: DockerStatus;
    // Null when the config cannot be read.
    model: ModelStatus | null;
    changedSinceLastUp: boolean;
}

function servicesForConfig(config: HarnessConfig | null): string[] {
    const services = ["relay", "ollama-proxy"];
    if (config !== null && config.tunnel !== null) {
        services.push("tunnel");
    }
    if (config !== null && hasTestCommands(config)) {
        services.push("test-runner");
    }
    return services;
}

// result is that of listContainers: the service of each running container on a line of its own.
export function dockerStatus(result: CommandResult, config: HarnessConfig | null): DockerStatus {
    if (result.status !== 0) {
        const state = result.status === 127 && result.stderr.includes("ENOENT") ? "missing" : "stopped";
        return { state, detail: result.stderr.trim(), servicesRunning: false, anyServiceRunning: false, sessions: 0 };
    }
    const runningServices = result.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    const sessions = runningServices.filter((service) => service === "opencode").length;
    return {
        state: "running",
        detail: null,
        servicesRunning: servicesForConfig(config).every((service) => runningServices.includes(service)),
        anyServiceRunning: runningServices.length > sessions,
        sessions,
    };
}

function listContainers(): Promise<CommandResult> {
    const args = [
        "ps",
        "--filter",
        `label=com.docker.compose.project=${TOOL_NAME}`,
        // Without this, docker ps also lists a container that keeps crashing and restarting.
        "--filter",
        "status=running",
        "--format",
        '{{.Label "com.docker.compose.service"}}',
    ];
    return runCommandInBackground("docker", args, DOCKER_TIMEOUT_MS);
}

async function modelIsPresent(config: HarnessConfig): Promise<boolean> {
    // Another server, such as llama-server, answers with its own model whatever the name.
    if (config.model.serverKind !== "ollama") {
        return true;
    }
    try {
        const names = await listModels(config);
        // Ollama adds :latest to a name without a tag.
        return names.includes(config.model.name) || names.includes(`${config.model.name}:latest`);
    } catch {
        // The server stopped just now. The next look at the status says so.
        return true;
    }
}

async function modelStatus(config: HarnessConfig): Promise<ModelStatus> {
    const answers = await endpointAnswers(config);
    let present = false;
    if (answers) {
        present = await modelIsPresent(config);
    }
    return {
        // The model as the user chose it. model.name is the one that up builds from it.
        name: config.model.ollamaBase ?? config.model.name,
        serverKind: config.model.serverKind,
        url: modelServerUrl(config),
        answers,
        present,
    };
}

export async function readStatus(host: HostInfo): Promise<UiStatus> {
    const filePath = configFilePath(host);
    let config: HarnessConfig | null = null;
    let configStatus: ConfigStatus;
    try {
        config = loadConfig(host);
        configStatus = { state: "right", filePath, problem: null };
    } catch (error) {
        if (!(error instanceof HarnessError)) {
            throw error;
        }
        const state = fs.existsSync(filePath) ? "wrong" : "missing";
        configStatus = { state, filePath, problem: { what: error.what, fix: error.fix } };
    }

    const containersPromise = listContainers();
    let model: ModelStatus | null = null;
    if (config !== null) {
        model = await modelStatus(config);
    }
    return {
        toolVersion: TOOL_VERSION,
        config: configStatus,
        projectsDir: config === null ? null : config.projectsDir,
        docker: dockerStatus(await containersPromise, config),
        model,
        changedSinceLastUp: config !== null && changedSinceLastUp(host, config),
    };
}
