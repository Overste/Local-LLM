// Compares the context that Ollama gives the model with the one in the config. OpenCode counts with
// the config. When the model has less, Ollama drops the oldest messages of a long conversation without a word.
import { isRecord, type ModelSettings } from "./config.ts";
import { TOOL_NAME } from "./constants.ts";
import { sameModelName } from "./setup-detect.ts";
import type { CheckResult } from "./verify-events.ts";

// The model runner rounds the context up to a multiple of this.
const CONTEXT_STEP = 256;

// body is the answer of Ollama's /api/ps, which lists the loaded models. Its context_length is the
// context in use: also when the model can take less than its num_ctx, or has no num_ctx at all.
export function parseLoadedContext(body: unknown, modelName: string): number | null {
    if (!isRecord(body) || !Array.isArray(body.models)) {
        return null;
    }
    for (const entry of body.models as unknown[]) {
        if (!isRecord(entry) || typeof entry.name !== "string" || !sameModelName(entry.name, modelName)) {
            continue;
        }
        if (typeof entry.context_length === "number") {
            return entry.context_length;
        }
    }
    return null;
}

function contextFix(model: ModelSettings, loadedTokens: number): string {
    if (model.ollamaBase === null) {
        return `set model.contextTokens to ${loadedTokens}, or give the model ${model.name} the num_ctx ${model.contextTokens} in Ollama`;
    }
    if (loadedTokens < model.contextTokens) {
        return (
            `run: ${TOOL_NAME} up, which builds the model again. When it stays at ${loadedTokens}, ` +
            `${model.ollamaBase} cannot take more: set model.contextTokens to ${loadedTokens}`
        );
    }
    return `run: ${TOOL_NAME} up, which builds the model again`;
}

export function contextResult(model: ModelSettings, loadedTokens: number | null): CheckResult {
    const name = "Ollama gives the model the context of the config";
    if (loadedTokens === null) {
        return { name, status: "skip", detail: "Ollama did not tell the context of the loaded model" };
    }
    const roundedTokens = Math.ceil(model.contextTokens / CONTEXT_STEP) * CONTEXT_STEP;
    if (loadedTokens >= model.contextTokens && loadedTokens <= roundedTokens) {
        return { name, status: "pass", detail: "" };
    }
    return {
        name,
        status: "fail",
        detail:
            `the model has a context of ${loadedTokens} tokens, and the config says ${model.contextTokens}; ` +
            contextFix(model, loadedTokens),
    };
}
