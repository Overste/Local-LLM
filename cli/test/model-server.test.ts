import { expect, test } from "bun:test";
import { DEFAULT_HARNESS_SETTINGS, type HarnessConfig } from "../src/config.ts";
import { ollamaCreateRequest, unreachableEndpointError } from "../src/model-server.ts";

const localOllamaConfig: HarnessConfig = {
    projectsDir: "/home/ann/Projects",
    model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 65536, ollamaBase: "qwen3.6:27b", sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
    tunnel: null,
    rulesFile: null,
    timeZone: "Europe/Amsterdam",
    languages: [],
    testCommands: {},
    projectRules: {},
    protectedFiles: [],
    packages: [],
    profile: null,
    profiles: {},
    harness: DEFAULT_HARNESS_SETTINGS,
};

const tunnelConfig: HarnessConfig = {
    ...localOllamaConfig,
    tunnel: { sshHost: "ann@gpu", sshKey: "/home/ann/.ssh/tunnel", useAgent: false, remotePort: null },
};

test("the create request sets the context size", () => {
    expect(ollamaCreateRequest("agent", "qwen3.6:27b", 65536, {}, null)).toEqual({
        model: "agent",
        from: "qwen3.6:27b",
        parameters: { num_ctx: 65536 },
        stream: false,
    });
});

test("the create request sets the sampling values that the config holds", () => {
    const request = ollamaCreateRequest("agent", "qwen3.6:27b", 65536, { temperature: 0.6, top_k: 20 }, null);
    expect(request.parameters).toEqual({ num_ctx: 65536, temperature: 0.6, top_k: 20 });
});

test("an unreachable local Ollama names the URL and the fix", () => {
    const error = unreachableEndpointError(localOllamaConfig, "/home/ann/.config/local-llm/config.json");
    expect(error.what).toBe("nothing answers at http://127.0.0.1:11434 (Ollama)");
    expect(error.fix).toBe("start your model server, or set model.port in /home/ann/.config/local-llm/config.json");
});

test("an unreachable local OpenAI-compatible server is named as such", () => {
    const config: HarnessConfig = {
        ...localOllamaConfig,
        model: { ...localOllamaConfig.model, serverKind: "openai-compatible", port: 1234 },
    };
    const error = unreachableEndpointError(config, "c.json");
    expect(error.what).toBe("nothing answers at http://127.0.0.1:1234 (the OpenAI-compatible server)");
});

test("an unreachable tunnel names the SSH host", () => {
    const error = unreachableEndpointError(tunnelConfig, "c.json");
    expect(error.what).toBe("the tunnel to ann@gpu did not reach the model server at port 11434");
    expect(error.fix).toBe(
        "check that ~/.ssh/authorized_keys on ann@gpu holds the line setup showed for /home/ann/.ssh/tunnel, " +
            "with port 11434, and that the model server runs on ann@gpu",
    );
});

test("draftTokens becomes a parameter of the model, also when it is 0", () => {
    const request = ollamaCreateRequest("agent", "qwen4:35b-a3b", 65536, {}, 0);
    expect(request.parameters).toEqual({ num_ctx: 65536, draft_num_predict: 0 });
});
