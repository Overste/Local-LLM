// Looks at what runs on this machine, so that setup can offer answers that work.
import type { HarnessConfig, ModelServerKind } from "./config.ts";
import { DEFAULT_OLLAMA_PORT, DEFAULT_OPENAI_COMPATIBLE_PORT } from "./constants.ts";
import { endpointAnswers, modelServerUrl } from "./model-server.ts";

const DETECT_TIMEOUT_MS = 3000;

export interface DetectedServer {
    serverKind: ModelServerKind;
    port: number;
}

export interface OllamaModelInfo {
    name: string;
    sizeBytes: number;
}

// What an agent model that setup built before was made from.
export interface ExistingAgent {
    parentModel: string | null;
    contextTokens: number | null;
}

export interface BaseModelChoice {
    base: string;
    contextTokens: number | null;
    reason: string;
}

function draftConfig(serverKind: ModelServerKind, port: number): HarnessConfig {
    return {
        projectsDir: "",
        model: { serverKind, port, name: "agent", contextTokens: 0, ollamaBase: null, sampling: {} },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
    };
}

// Ollama first: it also answers on /v1/models, so the order decides the kind.
export async function detectModelServer(): Promise<DetectedServer | null> {
    const candidates: DetectedServer[] = [
        { serverKind: "ollama", port: DEFAULT_OLLAMA_PORT },
        { serverKind: "openai-compatible", port: DEFAULT_OPENAI_COMPATIBLE_PORT },
    ];
    for (const candidate of candidates) {
        if (await endpointAnswers(draftConfig(candidate.serverKind, candidate.port))) {
            return candidate;
        }
    }
    return null;
}

export function parseOllamaTags(body: unknown): OllamaModelInfo[] {
    if (typeof body !== "object" || body === null) {
        return [];
    }
    const entries = (body as { models?: unknown }).models;
    if (!Array.isArray(entries)) {
        return [];
    }
    const models: OllamaModelInfo[] = [];
    for (const entry of entries as unknown[]) {
        if (typeof entry !== "object" || entry === null) {
            continue;
        }
        const fields = entry as { name?: unknown; size?: unknown };
        if (typeof fields.name !== "string") {
            continue;
        }
        let sizeBytes = 0;
        if (typeof fields.size === "number") {
            sizeBytes = fields.size;
        }
        models.push({ name: fields.name, sizeBytes });
    }
    return models;
}

// Ollama's /api/show gives the base in details.parent_model and the parameters as
// lines such as "num_ctx 32768".
export function parseOllamaShow(body: unknown): ExistingAgent {
    const agent: ExistingAgent = { parentModel: null, contextTokens: null };
    if (typeof body !== "object" || body === null) {
        return agent;
    }
    const fields = body as { details?: unknown; parameters?: unknown };

    if (typeof fields.details === "object" && fields.details !== null) {
        const parentModel = (fields.details as { parent_model?: unknown }).parent_model;
        if (typeof parentModel === "string" && parentModel !== "") {
            agent.parentModel = parentModel;
        }
    }

    if (typeof fields.parameters === "string") {
        for (const line of fields.parameters.split("\n")) {
            const match = /^\s*num_ctx\s+(\d+)\s*$/.exec(line);
            if (match !== null && match[1] !== undefined) {
                agent.contextTokens = Number.parseInt(match[1], 10);
            }
        }
    }
    return agent;
}

function sameModelName(first: string, second: string): boolean {
    return withTag(first) === withTag(second);
}

function withTag(name: string): string {
    if (name.includes(":")) {
        return name;
    }
    return `${name}:latest`;
}

function isEmbeddingModel(name: string): boolean {
    return name.toLowerCase().includes("embed");
}

// Prefers the base of an agent model that setup built before, so a second setup, for example
// in WSL next to Windows, builds the same agent. Otherwise the largest model, because small
// ones are often for autocomplete; the user sees the choice and can type another.
export function chooseOllamaBase(
    models: OllamaModelInfo[],
    agentName: string,
    existingAgent: ExistingAgent | null,
): BaseModelChoice | null {
    if (existingAgent !== null && existingAgent.parentModel !== null) {
        const parentModel = existingAgent.parentModel;
        const parentIsOnServer = models.some((model) => sameModelName(model.name, parentModel));
        if (parentIsOnServer) {
            return {
                base: parentModel,
                contextTokens: existingAgent.contextTokens,
                reason: `the base of the existing ${agentName} model`,
            };
        }
    }

    let largest: OllamaModelInfo | null = null;
    for (const model of models) {
        if (sameModelName(model.name, agentName) || isEmbeddingModel(model.name)) {
            continue;
        }
        if (largest === null || model.sizeBytes > largest.sizeBytes) {
            largest = model;
        }
    }
    if (largest === null) {
        return null;
    }
    return { base: largest.name, contextTokens: null, reason: "the largest model on the server" };
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
    try {
        const response = await fetch(url, { ...init, signal: AbortSignal.timeout(DETECT_TIMEOUT_MS) });
        if (!response.ok) {
            return null;
        }
        return (await response.json()) as unknown;
    } catch {
        // Detection only offers answers; when it fails the user types them.
        return null;
    }
}

export async function detectOllamaBase(port: number, agentName: string): Promise<BaseModelChoice | null> {
    const serverUrl = modelServerUrl(draftConfig("ollama", port));
    const models = parseOllamaTags(await fetchJson(`${serverUrl}/api/tags`));

    let existingAgent: ExistingAgent | null = null;
    const agentIsOnServer = models.some((model) => sameModelName(model.name, agentName));
    if (agentIsOnServer) {
        const showBody = await fetchJson(`${serverUrl}/api/show`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: agentName }),
        });
        existingAgent = parseOllamaShow(showBody);
    }
    return chooseOllamaBase(models, agentName, existingAgent);
}
