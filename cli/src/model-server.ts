import net from "node:net";
import type { ChatModel } from "../../opencode/config/search/explore-words.ts";
import { modelServerPort, type HarnessConfig, type SamplingSettings } from "./config.ts";
import { HarnessError, info } from "./output.ts";

// The sampling values become part of the model. OpenCode sends none of them, and Ollama's
// OpenAI-compatible endpoint then uses the model's own.
interface OllamaParameters extends SamplingSettings {
    num_ctx: number;
    draft_num_predict?: number;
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
    draftTokens: number | null,
): OllamaCreateRequest {
    const parameters: OllamaParameters = { num_ctx: contextTokens, ...sampling };
    if (draftTokens !== null) {
        parameters.draft_num_predict = draftTokens;
    }
    return { model: name, from: base, parameters, stream: false };
}

export async function createOllamaModel(config: HarnessConfig): Promise<void> {
    const base = config.model.ollamaBase;
    if (base === null) {
        throw new HarnessError("model.ollamaBase is not set, so there is no base model to build from");
    }
    const { name, contextTokens, sampling, draftTokens } = config.model;
    await sendCreateRequest(config, ollamaCreateRequest(name, base, contextTokens, sampling, draftTokens));
}

// The sampling and draft tokens of the config are for the other model, so this one keeps its own.
export async function createOllamaReviewModel(config: HarnessConfig, name: string, base: string): Promise<void> {
    await sendCreateRequest(config, ollamaCreateRequest(name, base, config.model.contextTokens, {}, null));
}

async function sendCreateRequest(config: HarnessConfig, request: OllamaCreateRequest): Promise<void> {
    const url = modelServerUrl(config) + "/api/create";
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
        throw new HarnessError(`Ollama does not have the base model ${request.from}: ${body.trim()}`, `ollama pull ${request.from}`);
    }
    throw new HarnessError(`POST ${url} answered ${response.status}: ${body.trim()}`);
}

// A request without a prompt loads the model, or unloads it with a keep_alive of 0. Ollama
// unloads a model when its keep_alive runs out: 5 minutes after the last request by default. A
// number is in seconds. A request that names no keep_alive keeps the one that the loaded model has.
// OpenCode's requests name one when the config has model.keepAliveMinutes: see render.ts.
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
        `the tunnel to ${tunnel.sshHost} did not reach the model server at port ${modelServerPort(config)}`,
        // Not "ssh <host> true": that logs in with the user's own key, not the tunnel's.
        `check that ~/.ssh/authorized_keys on ${tunnel.sshHost} holds the line setup showed for ${tunnel.sshKey}, ` +
            `with port ${modelServerPort(config)}, and that the model server runs on ${tunnel.sshHost}`,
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

// Whether the server has the model that the agent uses.
export async function modelIsPresent(config: HarnessConfig): Promise<boolean> {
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

// "up" builds the model of the chosen profile only. This builds that of another one at its first use.
export async function buildMissingModel(config: HarnessConfig): Promise<void> {
    if (config.model.serverKind !== "ollama" || config.model.ollamaBase === null) {
        return;
    }
    if (!(await endpointAnswers(config)) || (await modelIsPresent(config))) {
        return;
    }
    info(`building the model ${config.model.name} from ${config.model.ollamaBase}`);
    await createOllamaModel(config);
}
