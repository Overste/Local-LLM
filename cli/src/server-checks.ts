// Checks of "verify" on a llama-server, which tells its settings in /props. They run from the host:
// the proxy lets the container reach only the chat endpoint and the model list.
import { isRecord, type HarnessConfig } from "./config.ts";
import { modelServerUrl } from "./model-server.ts";
import type { CheckResult } from "./verify-events.ts";

const REQUEST_TIMEOUT_MS = 10_000;

// The settings of the server, or null when it has no /props: then it is another server.
async function fetchServerSettings(config: HarnessConfig): Promise<Record<string, unknown> | null> {
    try {
        const response = await fetch(`${modelServerUrl(config)}/props`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        if (!response.ok) {
            return null;
        }
        const body = (await response.json()) as unknown;
        return isRecord(body) ? body : null;
    } catch {
        // No answer, or one that is not JSON.
        return null;
    }
}

// OpenCode fills the context up to model.contextTokens. A server with less refuses a long session.
export async function checkLlamaServerContext(config: HarnessConfig): Promise<CheckResult> {
    const name = "llama-server has the context of the config";
    const settings = await fetchServerSettings(config);
    if (settings === null || !isRecord(settings.default_generation_settings)) {
        return { name, status: "skip", detail: "this model server does not tell its context" };
    }
    const serverTokens = settings.default_generation_settings.n_ctx;
    if (typeof serverTokens !== "number") {
        return { name, status: "skip", detail: "this model server does not tell its context" };
    }
    if (serverTokens < config.model.contextTokens) {
        return {
            name,
            status: "fail",
            detail:
                `the server has a context of ${serverTokens} tokens, and the config says ${config.model.contextTokens}; ` +
                "start llama-server with a larger -c, or lower model.contextTokens",
        };
    }
    return { name, status: "pass", detail: "" };
}

// A llama-server that reads images, audio or video fetches the URL of one from the internet. The
// proxy passes on the chat request with that URL, so a process in the container could send code out.
export async function checkLlamaServerFetchesNoUrls(config: HarnessConfig): Promise<CheckResult> {
    const name = "llama-server fetches no image from the internet";
    const settings = await fetchServerSettings(config);
    if (settings === null || !isRecord(settings.modalities)) {
        return {
            name,
            status: "skip",
            detail: "only llama-server tells this; for another server that reads images, check it yourself",
        };
    }
    const mediaKinds: string[] = [];
    for (const [kind, isRead] of Object.entries(settings.modalities)) {
        if (isRead === true) {
            mediaKinds.push(kind);
        }
    }
    if (mediaKinds.length > 0) {
        return {
            name,
            status: "fail",
            detail:
                `llama-server reads ${mediaKinds.join(" and ")}, and fetches a URL in a request from the internet; ` +
                "start it with --no-mmproj and without --mmproj",
        };
    }
    return { name, status: "pass", detail: "" };
}
