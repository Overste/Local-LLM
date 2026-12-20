import { expect, test } from "bun:test";
import { chooseOllamaBase, parseOllamaShow, parseOllamaTags } from "../src/setup-detect.ts";

const serverModels = [
    { name: "qwen3.5:9b", sizeBytes: 6_000_000_000 },
    { name: "gemma4:e4b", sizeBytes: 3_000_000_000 },
    { name: "agent:latest", sizeBytes: 6_000_000_000 },
    { name: "gpt-oss:20b", sizeBytes: 13_000_000_000 },
];

test("chooseOllamaBase takes the base of the existing agent model, with its context size", () => {
    const choice = chooseOllamaBase(serverModels, "agent", { parentModel: "qwen3.5:9b", contextTokens: 65536 });
    expect(choice).toEqual({
        base: "qwen3.5:9b",
        contextTokens: 65536,
        reason: "the base of the existing agent model",
    });
});

test("chooseOllamaBase takes the largest model when there is no agent model", () => {
    const choice = chooseOllamaBase(serverModels, "agent", null);
    expect(choice?.base).toBe("gpt-oss:20b");
    expect(choice?.contextTokens).toBeNull();
});

test("chooseOllamaBase ignores an agent base that is no longer on the server", () => {
    const choice = chooseOllamaBase(serverModels, "agent", { parentModel: "llama9:70b", contextTokens: 32768 });
    expect(choice?.base).toBe("gpt-oss:20b");
});

test("chooseOllamaBase skips the agent model itself and embedding models", () => {
    const models = [
        { name: "agent:latest", sizeBytes: 9_000_000_000 },
        { name: "nomic-embed-text:latest", sizeBytes: 8_000_000_000 },
        { name: "qwen3.5:4b", sizeBytes: 3_000_000_000 },
    ];
    expect(chooseOllamaBase(models, "agent", null)?.base).toBe("qwen3.5:4b");
});

test("chooseOllamaBase finds nothing on an empty server", () => {
    expect(chooseOllamaBase([], "agent", null)).toBeNull();
});

test("chooseOllamaBase matches a parent without tag to the name with :latest", () => {
    const models = [{ name: "mistral:latest", sizeBytes: 1 }, { name: "big:70b", sizeBytes: 2 }];
    expect(chooseOllamaBase(models, "agent", { parentModel: "mistral", contextTokens: null })?.base).toBe("mistral");
});

test("parseOllamaTags reads names and sizes and skips broken entries", () => {
    const body = { models: [{ name: "a:1", size: 10 }, { size: 5 }, { name: "b:2" }] };
    expect(parseOllamaTags(body)).toEqual([
        { name: "a:1", sizeBytes: 10 },
        { name: "b:2", sizeBytes: 0 },
    ]);
    expect(parseOllamaTags(null)).toEqual([]);
});

test("parseOllamaShow reads the parent model and num_ctx", () => {
    const body = {
        details: { parent_model: "qwen3.5:9b" },
        parameters: "temperature                    0.6\nnum_ctx                        65536",
    };
    expect(parseOllamaShow(body)).toEqual({ parentModel: "qwen3.5:9b", contextTokens: 65536 });
    expect(parseOllamaShow({ details: { parent_model: "" } })).toEqual({ parentModel: null, contextTokens: null });
});
