import net from "node:net";
import type { ChatModel } from "../../opencode/config/search/explore-words.ts";
import type { HarnessConfig, SamplingSettings } from "./config.ts";
import { HarnessError } from "./output.ts";

// The sampling values become part of the model. OpenCode sends none of them, and Ollama's
// OpenAI-compatible endpoint then uses the model's own.
interface OllamaParameters extends SamplingSettings {
    num_ctx: number;
}

export interface OllamaCreateRequest {
    model: string;
    from: string;
    parameters: OllamaParameters;
    stream: false;
}

const ENDPOINT_TIMEOUT_MS = 3000;
const PORT_CHECK_TIMEOUT_MS = 1000;

export function modelServerUrl(config: HarnessConfig): string {
    return `http://127.0.0.1:${config.model.port}`;
}

// The model of the config, for the search in opencode/config/search/.
export function chatModel(config: HarnessConfig): ChatModel {
    return { baseUrl: `${modelServerUrl(config)}/v1`, name: config.model.name };
}

function describeServer(config: HarnessConfig): string {
    if (config.model.serverKind === "ollama") {
        return "Ollama";
    }
    return "the OpenAI-compatible server";
}

function listEndpointPath(config: HarnessConfig): string {
    if (config.model.serverKind === "ollama") {
        return "/api/tags";
    }
    return "/v1/models";
}

export async function endpointAnswers(config: HarnessConfig): Promise<boolean> {
    let path = "/v1/models";
    if (config.model.serverKind === "ollama") {
        path = "/api/version";
    }
    try {
        const response = await fetch(modelServerUrl(config) + path, {
            signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS),
        });
        return response.ok;
    } catch {
        // A refused connection or a timeout both mean that nothing answers.
        return false;
    }
}

export async function waitForEndpoint(config: HarnessConfig, seconds: number): Promise<boolean> {
    for (let attempt = 0; attempt < seconds; attempt += 1) {
        if (await endpointAnswers(config)) {
            return true;
        }
        await Bun.sleep(1000);
    }
    return endpointAnswers(config);
}

export function ollamaCreateRequest(
    name: string,
    base: string,
    contextTokens: number,
    sampling: SamplingSettings,
): OllamaCreateRequest {
    return {
        model: name,
        from: base,
        parameters: { num_ctx: contextTokens, ...sampling },
        stream: false,
    };
}

export async function createOllamaModel(config: HarnessConfig): Promise<void> {
    const base = config.model.ollamaBase;
    if (base === null) {
        throw new HarnessError("model.ollamaBase is not set, so there is no base model to build from");
    }

    const url = modelServerUrl(config) + "/api/create";
    const request = ollamaCreateRequest(config.model.name, base, config.model.contextTokens, config.model.sampling);
    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
        });
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`POST ${url} failed: ${reason}`, "start Ollama, or set model.port to the port it listens on");
    }
    if (response.ok) {
        return;
    }

    const body = await response.text();
    if (response.status === 404 || body.toLowerCase().includes("not found")) {
        throw new HarnessError(`Ollama does not have the base model ${base}: ${body.trim()}`, `ollama pull ${base}`);
    }
    throw new HarnessError(`POST ${url} answered ${response.status}: ${body.trim()}`);
}

// A request without a prompt loads the model, or unloads it with a keep_alive of 0. Ollama
// unloads a model when its keep_alive runs out: 5 minutes after the last request by default. A
// number is in seconds. Each request sets it again, also OpenCode's, which send none and so get the default.
export async function setOllamaKeepAlive(config: HarnessConfig, keepAliveSeconds: number): Promise<void> {
    const url = modelServerUrl(config) + "/api/generate";
    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: config.model.name, keep_alive: keepAliveSeconds, stream: false }),
        });
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`POST ${url} failed: ${reason}`, "start Ollama, or set model.port to the port it listens on");
    }
    if (!response.ok) {
        throw new HarnessError(`POST ${url} answered ${response.status}: ${(await response.text()).trim()}`);
    }
}

// Whether the answer of Ollama's /api/ps, the list of loaded models, holds this model. Ollama adds
// the tag "latest" to a name without a tag.
export function listsLoadedModel(body: unknown, modelName: string): boolean {
    if (typeof body !== "object" || body === null) {
        return false;
    }
    const entries = (body as { models?: unknown }).models;
    if (!Array.isArray(entries)) {
        return false;
    }
    const names: (string | null)[] = [];
    for (const entry of entries as unknown[]) {
        names.push(readStringField(entry, "name"));
    }
    return names.includes(modelName) || names.includes(`${modelName}:latest`);
}

export async function ollamaModelIsLoaded(config: HarnessConfig): Promise<boolean> {
    const url = modelServerUrl(config) + "/api/ps";
    let response: Response;
    let body: unknown;
    try {
        response = await fetch(url, { signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS) });
        body = await response.json();
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new HarnessError(`GET ${url} failed: ${reason}`, "start Ollama, or set model.port to the port it listens on");
    }
    if (!response.ok) {
        throw new HarnessError(`GET ${url} answered ${response.status}`);
    }
    return listsLoadedModel(body, config.model.name);
}

function readStringField(entry: unknown, field: string): string | null {
    if (typeof entry !== "object" || entry === null) {
        return null;
    }
    const value = (entry as Record<string, unknown>)[field];
    if (typeof value !== "string") {
        return null;
    }
    return value;
}

export async function listModels(config: HarnessConfig): Promise<string[]> {
    const url = modelServerUrl(config) + listEndpointPath(config);
    const response = await fetch(url, { signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS) });
    if (!response.ok) {
        throw new HarnessError(`GET ${url} answered ${response.status}: ${(await response.text()).trim()}`);
    }

    const body = (await response.json()) as unknown;
    if (typeof body !== "object" || body === null) {
        throw new HarnessError(`GET ${url} did not answer a JSON object`);
    }
    const names: string[] = [];
    if (config.model.serverKind === "ollama") {
        const entries = (body as { models?: unknown }).models;
        if (!Array.isArray(entries)) {
            throw new HarnessError(`GET ${url} answered no "models" list`);
        }
        for (const entry of entries as unknown[]) {
            const name = readStringField(entry, "name");
            if (name !== null) {
                names.push(name);
            }
        }
        return names;
    }

    const entries = (body as { data?: unknown }).data;
    if (!Array.isArray(entries)) {
        throw new HarnessError(`GET ${url} answered no "data" list`);
    }
    for (const entry of entries as unknown[]) {
        const id = readStringField(entry, "id");
        if (id !== null) {
            names.push(id);
        }
    }
    return names;
}

export function unreachableEndpointError(config: HarnessConfig, configPath: string): HarnessError {
    const tunnel = config.tunnel;
    if (tunnel === null) {
        return new HarnessError(
            `nothing answers at ${modelServerUrl(config)} (${describeServer(config)})`,
            `start your model server, or set model.port in ${configPath}`,
        );
    }
    return new HarnessError(
        `the tunnel to ${tunnel.sshHost} did not reach the model server at port ${config.model.port}`,
        // Not "ssh <host> true": that logs in with the user's own key, not the tunnel's.
        `check that ~/.ssh/authorized_keys on ${tunnel.sshHost} holds the line setup showed for ${tunnel.sshKey}, ` +
            `with port ${config.model.port}, and that the model server runs on ${tunnel.sshHost}`,
    );
}

export function portInUse(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.connect({ host: "127.0.0.1", port });
        socket.setTimeout(PORT_CHECK_TIMEOUT_MS);
        socket.on("connect", () => {
            socket.destroy();
            resolve(true);
        });
        socket.on("timeout", () => {
            socket.destroy();
            resolve(false);
        });
        socket.on("error", () => {
            resolve(false);
        });
    });
}
