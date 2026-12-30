import { isRecord, loadConfig, loadOwnConfig, modelsOfProfiles, type HarnessConfig } from "../config.ts";
import { nvidiaMemoryGigabytes } from "../gpu-memory.ts";
import type { HostInfo } from "../host.ts";
import { MODEL_CATALOG } from "../model-catalog.ts";
import { downloadOllamaModel, type DownloadProgress } from "../model-download.ts";
import { modelServerUrl } from "../model-server.ts";
import { formatError, HarnessError } from "../output.ts";
import type { CommandRunner } from "../process-runner.ts";
import { listVersions, searchModels, type ModelVersion } from "./model-search.ts";

const REQUEST_TIMEOUT_MS = 3000;
const REMOVE_TIMEOUT_MS = 30_000;
const BYTES_PER_GIGABYTE = 1_000_000_000;

export interface InstalledModel {
    name: string;
    gigabytes: number;
    // The model that the agent uses.
    isChosen: boolean;
}

export interface SuggestedModel {
    name: string;
    downloadGigabytes: number;
    gpuGigabytes: number;
}

export function suggestedModels(): SuggestedModel[] {
    return MODEL_CATALOG.map(({ name, downloadGigabytes, gpuGigabytes }) => ({ name, downloadGigabytes, gpuGigabytes }));
}

export interface Download {
    name: string;
    state: "running" | "paused" | "failed" | "finished";
    completedBytes: number;
    totalBytes: number;
    // Why it failed.
    problem: string | null;
}

export interface UiModels {
    // False for another server than Ollama: this tool cannot download models for it.
    usesOllama: boolean;
    // Null when Ollama does not answer.
    installed: InstalledModel[] | null;
    suggested: SuggestedModel[];
    // The memory of the graphics card. Null without NVIDIA, or when the model runs on another computer.
    gpuGigabytes: number | null;
    download: Download | null;
}

function withTag(name: string): string {
    return name.includes(":") ? name : `${name}:latest`;
}

// body is the answer of Ollama's /api/tags. Leaves out the models that up builds, whose names are in
// builtNames: they are copies with the settings of the agent, and take no space of their own.
export function parseInstalledModels(body: unknown, config: HarnessConfig, builtNames: string[]): InstalledModel[] | null {
    if (!isRecord(body) || !Array.isArray(body.models)) {
        return null;
    }
    const chosenName = config.model.ollamaBase ?? config.model.name;
    const installed: InstalledModel[] = [];
    for (const entry of body.models as unknown[]) {
        if (!isRecord(entry) || typeof entry.name !== "string" || typeof entry.size !== "number") {
            continue;
        }
        if (!builtNames.includes(entry.name)) {
            installed.push({ name: entry.name, gigabytes: entry.size / BYTES_PER_GIGABYTE, isChosen: entry.name === withTag(chosenName) });
        }
    }
    return installed.sort((first, second) => first.name.localeCompare(second.name));
}

function builtModelNames(host: HostInfo): string[] {
    return modelsOfProfiles(loadOwnConfig(host), host)
        .filter((model) => model.ollamaBase !== null)
        .map((model) => withTag(model.name));
}

async function readInstalledModels(config: HarnessConfig, builtNames: string[]): Promise<InstalledModel[] | null> {
    try {
        const response = await fetch(`${modelServerUrl(config)}/api/tags`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        return parseInstalledModels(await response.json(), config, builtNames);
    } catch {
        return null;
    }
}

function requireOllama(host: HostInfo): HarnessConfig {
    const config = loadConfig(host);
    if (config.model.serverKind !== "ollama") {
        throw new HarnessError("the config names another model server than Ollama", "download the model in that server itself");
    }
    return config;
}

// What the page can do with models. One download runs at a time.
export class ModelManager {
    private readonly host: HostInfo;
    private readonly runner: CommandRunner;
    private download: Download | null = null;
    private downloadStop = new AbortController();
    // Read once: the card does not change while the page is open.
    private gpuGigabytes: number | null | undefined = undefined;

    constructor(host: HostInfo, runner: CommandRunner) {
        this.host = host;
        this.runner = runner;
    }

    isDownloading(): boolean {
        return this.download?.state === "running";
    }

    currentDownload(): Download | null {
        return this.download;
    }

    async read(): Promise<UiModels> {
        const config = loadConfig(this.host);
        const usesOllama = config.model.serverKind === "ollama";
        if (this.gpuGigabytes === undefined) {
            this.gpuGigabytes = nvidiaMemoryGigabytes(this.runner);
        }
        return {
            usesOllama,
            installed: usesOllama ? await readInstalledModels(config, builtModelNames(this.host)) : null,
            suggested: suggestedModels(),
            gpuGigabytes: config.tunnel === null ? this.gpuGigabytes : null,
            download: this.download,
        };
    }

    search(text: string): Promise<string[]> {
        return searchModels(text);
    }

    versions(name: string): Promise<ModelVersion[]> {
        return listVersions(name);
    }

    // Returns at once: the page asks for the progress.
    startDownload(name: string): void {
        if (this.isDownloading()) {
            throw new HarnessError(`${this.download?.name} is still downloading`, "wait for it, or pause it");
        }
        const config = requireOllama(this.host);
        const download: Download = { name, state: "running", completedBytes: 0, totalBytes: 0, problem: null };
        this.download = download;
        this.downloadStop = new AbortController();
        void this.runDownload(config, download, this.downloadStop.signal);
    }

    private async runDownload(config: HarnessConfig, download: Download, signal: AbortSignal): Promise<void> {
        const report = (progress: DownloadProgress): void => {
            download.completedBytes = progress.completedBytes;
            download.totalBytes = progress.totalBytes;
        };
        try {
            await downloadOllamaModel(modelServerUrl(config), download.name, report, signal);
            download.state = "finished";
        } catch (error) {
            if (signal.aborted) {
                download.state = "paused";
                return;
            }
            download.state = "failed";
            download.problem = error instanceof HarnessError ? formatError(error) : String(error);
        }
    }

    // Ollama keeps the part that it has, so a new download of the same model goes on from there.
    pauseDownload(): void {
        this.downloadStop.abort();
    }

    async remove(name: string): Promise<void> {
        const config = requireOllama(this.host);
        const neededNames = modelsOfProfiles(loadOwnConfig(this.host), this.host)
            .flatMap((model) => [model.name, model.ollamaBase])
            .filter((needed) => needed !== null)
            .map(withTag);
        if (neededNames.includes(withTag(name))) {
            throw new HarnessError(`the agent uses ${name}`, "choose another model first");
        }
        const response = await fetch(`${modelServerUrl(config)}/api/delete`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: name }),
            signal: AbortSignal.timeout(REMOVE_TIMEOUT_MS),
        });
        if (!response.ok) {
            throw new HarnessError(`Ollama did not remove ${name}: ${response.status} ${(await response.text()).trim()}`);
        }
        // Otherwise the page still says that this model was downloaded.
        if (this.download?.name === name && !this.isDownloading()) {
            this.download = null;
        }
    }
}
