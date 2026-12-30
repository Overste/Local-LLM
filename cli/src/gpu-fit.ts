// Finds the largest context with which the model still fits in the GPU's memory. A model that
// does not fit runs partly on the CPU, which makes each answer several times slower.
import type { SamplingSettings } from "./config.ts";
import { TOOL_NAME } from "./constants.ts";
import { ollamaCreateRequest } from "./model-server.ts";

// A model of its own, so the check never changes the agent model that may be in use.
export const GPU_CHECK_MODEL_NAME = `${TOOL_NAME}-gpu-check`;
// Below this OpenCode's own instructions and a few files no longer fit.
export const SMALLEST_CHECKED_CONTEXT_TOKENS = 8192;

// Loading a large model from disk can take a minute or more.
const LOAD_TIMEOUT_MS = 300000;
const REQUEST_TIMEOUT_MS = 30000;
// Long enough to read /api/ps after the load; the check unloads the model itself.
const LOADED_SECONDS = 60;

export interface GpuUse {
    sizeBytes: number;
    vramBytes: number;
}

export type GpuFit =
    | { kind: "fits"; contextTokens: number }
    | { kind: "too-large"; use: GpuUse }
    | { kind: "no-gpu" }
    | { kind: "unknown"; problem: string };

export function contextCandidates(startTokens: number): number[] {
    const candidates: number[] = [startTokens];
    let tokens = startTokens;
    while (tokens / 2 >= SMALLEST_CHECKED_CONTEXT_TOKENS) {
        tokens = tokens / 2;
        candidates.push(Math.floor(tokens));
    }
    return candidates;
}

function withTag(name: string): string {
    if (name.includes(":")) {
        return name;
    }
    return `${name}:latest`;
}

function sameModelName(first: string, second: string): boolean {
    return withTag(first) === withTag(second);
}

// Ollama's /api/ps lists each loaded model with its whole size and the part in the GPU's memory.
export function parseLoadedModel(body: unknown, modelName: string): GpuUse | null {
    if (typeof body !== "object" || body === null) {
        return null;
    }
    const entries = (body as { models?: unknown }).models;
    if (!Array.isArray(entries)) {
        return null;
    }
    for (const entry of entries as unknown[]) {
        if (typeof entry !== "object" || entry === null) {
            continue;
        }
        const fields = entry as { name?: unknown; size?: unknown; size_vram?: unknown };
        if (typeof fields.name !== "string" || !sameModelName(fields.name, modelName)) {
            continue;
        }
        if (typeof fields.size !== "number" || typeof fields.size_vram !== "number") {
            return null;
        }
        return { sizeBytes: fields.size, vramBytes: fields.size_vram };
    }
    return null;
}

export function fitsOnGpu(use: GpuUse): boolean {
    return use.vramBytes >= use.sizeBytes;
}

export function cpuPercent(use: GpuUse): number {
    if (use.sizeBytes === 0) {
        return 0;
    }
    return Math.round((100 * (use.sizeBytes - use.vramBytes)) / use.sizeBytes);
}

async function postJson(url: string, body: unknown, timeoutMs: number, method = "POST"): Promise<void> {
    const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
        throw new Error(`${method} ${url} answered ${response.status}: ${(await response.text()).trim()}`);
    }
}

// Loads a model and tells how much of it lies in the GPU's memory.
export async function loadAndReadGpuUse(serverUrl: string, modelName: string): Promise<GpuUse> {
    // A request without a prompt is meant to load the model, but an Ollama in a container
    // answered it without loading. One token of an answer surely loads it.
    await postJson(
        `${serverUrl}/api/generate`,
        {
            model: modelName,
            prompt: "OK",
            keep_alive: LOADED_SECONDS,
            stream: false,
            options: { num_predict: 1 },
        },
        LOAD_TIMEOUT_MS,
    );
    const response = await fetch(`${serverUrl}/api/ps`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const body = (await response.json()) as unknown;
    const use = parseLoadedModel(body, modelName);
    if (use === null) {
        throw new Error(`${serverUrl}/api/ps does not list ${modelName} with its size; it lists: ${JSON.stringify(body).slice(0, 300)}`);
    }
    return use;
}

async function measureGpuUse(serverUrl: string, base: string, contextTokens: number, sampling: SamplingSettings): Promise<GpuUse> {
    const createRequest = ollamaCreateRequest(GPU_CHECK_MODEL_NAME, base, contextTokens, sampling, null);
    await postJson(`${serverUrl}/api/create`, createRequest, REQUEST_TIMEOUT_MS);
    try {
        return await loadAndReadGpuUse(serverUrl, GPU_CHECK_MODEL_NAME);
    } finally {
        await postJson(
            `${serverUrl}/api/generate`,
            { model: GPU_CHECK_MODEL_NAME, keep_alive: 0, stream: false },
            REQUEST_TIMEOUT_MS,
        );
    }
}

async function deleteCheckModel(serverUrl: string): Promise<void> {
    try {
        await postJson(`${serverUrl}/api/delete`, { model: GPU_CHECK_MODEL_NAME }, REQUEST_TIMEOUT_MS, "DELETE");
    } catch {
        // The model only holds a few settings; one left behind costs no disk space worth an error.
    }
}

// Tries the start value and then half of it each time, and returns the first that fits.
export async function largestContextOnGpu(
    serverUrl: string,
    base: string,
    sampling: SamplingSettings,
    startTokens: number,
    report: (message: string) => void,
): Promise<GpuFit> {
    let lastUse: GpuUse | null = null;
    try {
        for (const contextTokens of contextCandidates(startTokens)) {
            report(`checking whether ${base} with ${contextTokens} tokens of context fits in the GPU's memory`);
            const use = await measureGpuUse(serverUrl, base, contextTokens, sampling);
            if (use.vramBytes === 0) {
                return { kind: "no-gpu" };
            }
            if (fitsOnGpu(use)) {
                return { kind: "fits", contextTokens };
            }
            report(`${cpuPercent(use)}% of the model would run on the CPU`);
            lastUse = use;
        }
    } catch (error) {
        const problem = error instanceof Error ? error.message : String(error);
        return { kind: "unknown", problem };
    } finally {
        await deleteCheckModel(serverUrl);
    }
    if (lastUse === null) {
        return { kind: "unknown", problem: "no context size was checked" };
    }
    return { kind: "too-large", use: lastUse };
}
