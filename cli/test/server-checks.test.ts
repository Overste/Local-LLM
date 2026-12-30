import { afterEach, expect, test } from "bun:test";
import { DEFAULT_HARNESS_SETTINGS, type HarnessConfig } from "../src/config.ts";
import { checkLlamaServerContext, checkLlamaServerFetchesNoUrls } from "../src/server-checks.ts";

let server: ReturnType<typeof Bun.serve> | null = null;

afterEach(async () => {
    await server?.stop(true);
    server = null;
});

// Starts a model server that answers one path, and gives the config that points at it.
function configFor(path: string, body: unknown): HarnessConfig {
    server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
            if (new URL(request.url).pathname !== path) {
                return new Response("not found", { status: 404 });
            }
            return Response.json(body);
        },
    });
    return {
        projectsDir: "/home/ann/Projects",
        model: { serverKind: "openai-compatible", port: server.port ?? 0, name: "agent", contextTokens: 65536, ollamaBase: null, sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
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
}

test("llama-server with a smaller context fails", async () => {
    const config = configFor("/props", { default_generation_settings: { n_ctx: 32768 } });
    const result = await checkLlamaServerContext(config);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("32768");
});

test("llama-server with the context of the config passes, and a server without /props is skipped", async () => {
    expect((await checkLlamaServerContext(configFor("/props", { default_generation_settings: { n_ctx: 65536 } }))).status).toBe("pass");
    await server?.stop(true);
    expect((await checkLlamaServerContext(configFor("/v1/models", {}))).status).toBe("skip");
});

test("llama-server that reads images fails, because it fetches their URLs", async () => {
    const config = configFor("/props", { modalities: { vision: true, audio: false } });
    const result = await checkLlamaServerFetchesNoUrls(config);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("vision");
    expect(result.detail).not.toContain("audio");
    expect(result.detail).toContain("--no-mmproj");
});

test("llama-server that reads only text passes, and a server without /props is skipped", async () => {
    expect((await checkLlamaServerFetchesNoUrls(configFor("/props", { modalities: { vision: false } }))).status).toBe("pass");
    await server?.stop(true);
    expect((await checkLlamaServerFetchesNoUrls(configFor("/v1/models", {}))).status).toBe("skip");
});
