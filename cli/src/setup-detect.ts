// Looks at what runs on this machine, so that setup can offer answers that work.
import { DEFAULT_HARNESS_SETTINGS, type HarnessConfig, type ModelServerKind } from "./config.ts";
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

// What /api/show tells about one model.
export interface ShownModel {
    parentModel: string | null;
    contextTokens: number | null;
    // The weights file on the FROM line of the model's Modelfile. A model built from another one
    // shares its weights file, also when Ollama leaves parent_model empty.
    weightsFile: string | null;
}

export interface BaseModelChoice {
    base: string;
    contextTokens: number | null;
    reason: string;
}

// Enough of a config to ask a model server something before there is a real one.
export function draftConfig(serverKind: ModelServerKind, port: number): HarnessConfig {
    return {
        projectsDir: "",
        model: { serverKind, port, name: "agent", contextTokens: 0, ollamaBase: null, sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
        languages: [],
        testCommands: {},
        projectRules: {},
        protectedFiles: [],
        packages: [],
        profile: null,
        profiles: {},
        harness: DEFAULT_HARNESS_SETTINGS,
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
export function parseOllamaShow(body: unknown): ShownModel {
    const agent: ShownModel = { parentModel: null, contextTokens: null, weightsFile: null };
    if (typeof body !== "object" || body === null) {
        return agent;
    }
    const fields = body as { details?: unknown; parameters?: unknown; modelfile?: unknown };

    if (typeof fields.modelfile === "string") {
        for (const line of fields.modelfile.split("\n")) {
            const match = /^FROM\s+(\S+)\s*$/.exec(line);
            if (match !== null && match[1] !== undefined) {
                agent.weightsFile = match[1];
                break;
            }
        }
    }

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

export function sameModelName(first: string, second: string): boolean {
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

// Whether setup can build the agent from this model. The agent that it built before is no choice itself.
export function canBeAgentBase(name: string, agentName: string): boolean {
    return !sameModelName(name, agentName) && !isEmbeddingModel(name);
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
        if (!canBeAgentBase(model.name, agentName)) {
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

async function showModel(serverUrl: string, name: string): Promise<ShownModel> {
    const showBody = await fetchJson(`${serverUrl}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: name }),
    });
    return parseOllamaShow(showBody);
}

// The model whose weights file the agent shares, for when Ollama left parent_model empty.
async function findModelWithWeights(
    serverUrl: string,
    models: OllamaModelInfo[],
    agentName: string,
    weightsFile: string,
): Promise<string | null> {
    for (const model of models) {
        if (!canBeAgentBase(model.name, agentName)) {
            continue;
        }
        const shown = await showModel(serverUrl, model.name);
        if (shown.weightsFile === weightsFile) {
            return model.name;
        }
    }
    return null;
}

export async function listOllamaModels(port: number): Promise<OllamaModelInfo[]> {
    const serverUrl = modelServerUrl(draftConfig("ollama", port));
    return parseOllamaTags(await fetchJson(`${serverUrl}/api/tags`));
}

export async function detectOllamaBase(port: number, agentName: string): Promise<BaseModelChoice | null> {
    const serverUrl = modelServerUrl(draftConfig("ollama", port));
    const models = await listOllamaModels(port);

    let existingAgent: ExistingAgent | null = null;
    const agentIsOnServer = models.some((model) => sameModelName(model.name, agentName));
    if (agentIsOnServer) {
        const shownAgent = await showModel(serverUrl, agentName);
        let parentModel = shownAgent.parentModel;
        if (parentModel === null && shownAgent.weightsFile !== null) {
            parentModel = await findModelWithWeights(serverUrl, models, agentName, shownAgent.weightsFile);
        }
        existingAgent = { parentModel, contextTokens: shownAgent.contextTokens };
    }
    return chooseOllamaBase(models, agentName, existingAgent);
}
