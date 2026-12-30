import fs from "node:fs";
import os from "node:os";
import { isRecord, loadConfig, type HarnessConfig } from "../config.ts";
import { OPENCODE_VERSION, TOOL_NAME, TOOL_VERSION } from "../constants.ts";
import { cpuPercent } from "../gpu-fit.ts";
import type { HostInfo } from "../host.ts";
import { modelServerUrl } from "../model-server.ts";
import { HarnessError } from "../output.ts";
import { runCommandInBackground, type CommandResult } from "../process-runner.ts";

const COMMAND_TIMEOUT_MS = 10_000;
const MODEL_SERVER_TIMEOUT_MS = 3000;
const BYTES_PER_MEBIBYTE = 1024 * 1024;

export interface Use {
    usedBytes: number;
    totalBytes: number;
}

export interface GraphicsCard {
    name: string;
    memory: Use;
    // How busy the card is. Null for a card that does not tell.
    busyPercent: number | null;
}

export interface LoadedModel {
    name: string;
    // The model that up built it from, or null for a model that is not the agent's.
    baseName: string | null;
    sizeBytes: number;
    // The part that the processor calculates, because it does not fit in the memory of the GPU.
    cpuPercent: number;
}

export interface Container {
    service: string;
    // Docker's own word, such as "running" or "exited".
    state: string;
}

export interface UiSystem {
    // True when the model runs on another computer: the numbers here are those of this one.
    modelIsElsewhere: boolean;
    // Empty without an NVIDIA card or its driver.
    graphicsCards: GraphicsCard[];
    // Null when Ollama does not answer, or for another server, which does not tell.
    loadedModels: LoadedModel[] | null;
    memory: Use;
    // The disk with the projects folder. Null when that folder cannot be read.
    disk: Use | null;
    // Null when Docker does not answer.
    containers: Container[] | null;
    versions: {
        tool: string;
        opencode: string;
        // Null for a program that does not answer.
        ollama: string | null;
        docker: string | null;
    };
}

function splitLines(text: string): string[] {
    return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

// result is that of nvidia-smi: a line per card, such as "NVIDIA GeForce RTX 4090, 24564, 1200, 3",
// with the memory in MiB.
export function parseGraphicsCards(result: CommandResult): GraphicsCard[] {
    if (result.status !== 0) {
        return [];
    }
    const cards: GraphicsCard[] = [];
    for (const line of splitLines(result.stdout)) {
        const [name, total, used, busy] = line.split(",").map((part) => part.trim());
        const totalMebibytes = Number(total);
        const usedMebibytes = Number(used);
        if (!Number.isFinite(totalMebibytes) || !Number.isFinite(usedMebibytes)) {
            continue;
        }
        const busyPercent = Number(busy);
        cards.push({
            name,
            memory: { usedBytes: usedMebibytes * BYTES_PER_MEBIBYTE, totalBytes: totalMebibytes * BYTES_PER_MEBIBYTE },
            busyPercent: Number.isFinite(busyPercent) ? busyPercent : null,
        });
    }
    return cards;
}

// body is the answer of Ollama's /api/ps.
export function parseLoadedModels(body: unknown, config: HarnessConfig): LoadedModel[] | null {
    if (!isRecord(body) || !Array.isArray(body.models)) {
        return null;
    }
    const models: LoadedModel[] = [];
    for (const entry of body.models as unknown[]) {
        if (!isRecord(entry) || typeof entry.name !== "string" || typeof entry.size !== "number" || typeof entry.size_vram !== "number") {
            continue;
        }
        const isOfAgent = entry.name === config.model.name || entry.name === `${config.model.name}:latest`;
        models.push({
            name: entry.name,
            baseName: isOfAgent ? config.model.ollamaBase : null,
            sizeBytes: entry.size,
            cpuPercent: cpuPercent({ sizeBytes: entry.size, vramBytes: entry.size_vram }),
        });
    }
    return models;
}

// result is that of docker ps --all: a service and its state on each line. A service that was started
// more than once, such as opencode, has a line for each container.
export function parseContainers(result: CommandResult): Container[] | null {
    if (result.status !== 0) {
        return null;
    }
    return splitLines(result.stdout)
        .map((line) => {
            const [service, state] = line.split(" ");
            return { service, state };
        })
        .sort((first, second) => first.service.localeCompare(second.service));
}

async function askOllama(config: HarnessConfig | null, path: string): Promise<unknown> {
    if (config === null || config.model.serverKind !== "ollama") {
        return null;
    }
    try {
        const response = await fetch(modelServerUrl(config) + path, { signal: AbortSignal.timeout(MODEL_SERVER_TIMEOUT_MS) });
        return await response.json();
    } catch {
        // Nothing answers, or something else than Ollama.
        return null;
    }
}

function readDisk(folder: string): Use | null {
    try {
        const stats = fs.statfsSync(folder);
        return { usedBytes: (stats.blocks - stats.bavail) * stats.bsize, totalBytes: stats.blocks * stats.bsize };
    } catch {
        return null;
    }
}

function loadConfigOrNull(host: HostInfo): HarnessConfig | null {
    try {
        return loadConfig(host);
    } catch (error) {
        if (error instanceof HarnessError) {
            return null;
        }
        throw error;
    }
}

export async function readSystem(host: HostInfo): Promise<UiSystem> {
    const config = loadConfigOrNull(host);
    const graphicsArgs = ["--query-gpu=name,memory.total,memory.used,utilization.gpu", "--format=csv,noheader,nounits"];
    const containerArgs = [
        "ps",
        "--all",
        "--filter",
        `label=com.docker.compose.project=${TOOL_NAME}`,
        "--format",
        '{{.Label "com.docker.compose.service"}} {{.State}}',
    ];
    const [graphics, containers, dockerVersion, loadedModels, ollamaVersion] = await Promise.all([
        runCommandInBackground("nvidia-smi", graphicsArgs, COMMAND_TIMEOUT_MS),
        runCommandInBackground("docker", containerArgs, COMMAND_TIMEOUT_MS),
        runCommandInBackground("docker", ["version", "--format", "{{.Server.Version}}"], COMMAND_TIMEOUT_MS),
        askOllama(config, "/api/ps"),
        askOllama(config, "/api/version"),
    ]);

    return {
        modelIsElsewhere: config !== null && config.tunnel !== null,
        graphicsCards: parseGraphicsCards(graphics),
        loadedModels: config === null ? null : parseLoadedModels(loadedModels, config),
        memory: { usedBytes: os.totalmem() - os.freemem(), totalBytes: os.totalmem() },
        disk: config === null ? null : readDisk(config.projectsDir),
        containers: parseContainers(containers),
        versions: {
            tool: TOOL_VERSION,
            opencode: OPENCODE_VERSION,
            ollama: isRecord(ollamaVersion) && typeof ollamaVersion.version === "string" ? ollamaVersion.version : null,
            docker: dockerVersion.status === 0 ? dockerVersion.stdout.trim() : null,
        },
    };
}
