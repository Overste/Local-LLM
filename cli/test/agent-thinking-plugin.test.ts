// Runs the plugin opencode/config/plugins/agent-thinking.ts with a stand-in for OpenCode, which
// calls the hook with a request to the model.
import { afterEach, expect, mock, test } from "bun:test";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));

const PLUGIN_FILE = "../../opencode/config/plugins/agent-thinking.ts";

interface RequestEvent {
    agent: string;
    request: Request;
}

type Hook = (event: RequestEvent) => Promise<void>;

async function startPlugin(setting: string | undefined): Promise<Map<string, Hook>> {
    if (setting !== undefined) {
        process.env.LOCAL_LLM_AGENT_THINKING = setting;
    }
    const hooks = new Map<string, Hook>();
    const { default: plugin } = await import(PLUGIN_FILE);
    await plugin.setup({
        session: {
            hook: async (name: string, hook: Hook) => {
                hooks.set(name, hook);
            },
        },
    });
    return hooks;
}

function requestOf(agent: string): RequestEvent {
    const body = JSON.stringify({ model: "agent", reasoning_effort: "medium", messages: [] });
    return { agent, request: new Request("http://ollama:11434/v1/chat/completions", { method: "POST", headers: { "X-Test": "kept" }, body }) };
}

afterEach(() => {
    delete process.env.LOCAL_LLM_AGENT_THINKING;
});

test("the request of an agent with a value gets that value, and keeps the rest", async () => {
    const hooks = await startPlugin('{"build":"none"}');
    const event = requestOf("build");
    await hooks.get("http.request")?.(event);
    expect(await event.request.json()).toEqual({ model: "agent", reasoning_effort: "none", messages: [] });
    expect(event.request.url).toBe("http://ollama:11434/v1/chat/completions");
    expect(event.request.headers.get("X-Test")).toBe("kept");
});

test("another agent keeps its request", async () => {
    const hooks = await startPlugin('{"build":"none"}');
    const event = requestOf("plan");
    const requestBefore = event.request;
    await hooks.get("http.request")?.(event);
    expect(event.request).toBe(requestBefore);
});

test("the plugin does nothing without a value", async () => {
    expect((await startPlugin("{}")).size).toBe(0);
    expect((await startPlugin(undefined)).size).toBe(0);
});
