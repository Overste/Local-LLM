import { expect, test } from "bun:test";
import { parseConfig, type ModelSettings } from "../src/config.ts";
import { contextResult, parseLoadedContext } from "../src/model-context.ts";
import { linuxHost } from "./hosts.ts";

// The model of a config with 32768 tokens of context.
function modelWithBase(ollamaBase: string | null): ModelSettings {
    const config = {
        projectsDir: "/home/ann/Projects",
        model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 32768, ollamaBase },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
    };
    return parseConfig(config, "test", linuxHost).model;
}

test("the context comes from the loaded model with the name of the config", () => {
    const body = {
        models: [
            { name: "other:latest", context_length: 4096 },
            { name: "agent:latest", context_length: 32768 },
        ],
    };
    expect(parseLoadedContext(body, "agent")).toBe(32768);
});

test("there is no context when the model is not loaded, or when Ollama does not name it", () => {
    expect(parseLoadedContext({ models: [] }, "agent")).toBeNull();
    expect(parseLoadedContext({ models: [{ name: "agent:latest" }] }, "agent")).toBeNull();
    expect(parseLoadedContext(null, "agent")).toBeNull();
});

test("the same context passes", () => {
    expect(contextResult(modelWithBase("gemma4:e4b"), 32768).status).toBe("pass");
});

test("a context that is only rounded up passes", () => {
    const model = { ...modelWithBase("gemma4:e4b"), contextTokens: 5000 };
    expect(contextResult(model, 5120).status).toBe("pass");
    expect(contextResult(model, 5121).status).toBe("fail");
});

test("a smaller context fails, with both numbers and the fix", () => {
    const result = contextResult(modelWithBase("gemma4:e4b"), 4096);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("4096");
    expect(result.detail).toContain("32768");
    expect(result.detail).toContain("run: local-llm up");
    expect(result.detail).toContain("set model.contextTokens to 4096");
});

test("a larger context fails as well: the config changed, and up did not run", () => {
    const result = contextResult(modelWithBase("gemma4:e4b"), 65536);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("run: local-llm up");
    expect(result.detail).not.toContain("set model.contextTokens");
});

test("up does not build a model without a base, so the fix is another one", () => {
    const result = contextResult(modelWithBase(null), 4096);
    expect(result.detail).not.toContain("local-llm up");
    expect(result.detail).toContain("num_ctx");
});

test("an unknown context is skipped", () => {
    expect(contextResult(modelWithBase("gemma4:e4b"), null).status).toBe("skip");
});
