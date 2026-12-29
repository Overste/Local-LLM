// Runs the plugin opencode/config/plugins/found-code.ts with a stand-in for OpenCode, which calls
// its hooks. "verify" checks it with OpenCode itself.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));
// A path in a variable: the type check would look for the module, which is not installed here.
const PLUGIN_FILE = "../../opencode/config/plugins/found-code.ts";
const { default: plugin } = await import(PLUGIN_FILE);

interface AddedMessage {
    text: string;
    description?: string;
}

type Hook = (event: Record<string, unknown>) => Promise<void> | void;

const SESSION_ID = "ses_1";

let projectDir = "";
let modelServer: ReturnType<typeof Bun.serve>;
let session: { agent?: string; parentID?: string } = {};
let history: { type: string }[] = [];
let opencodeFails = false;
const hooks = new Map<string, Hook>();

async function startPlugin(): Promise<void> {
    hooks.clear();
    await plugin.setup({
        location: { directory: projectDir },
        model: {
            async default() {
                if (opencodeFails) {
                    throw new Error("no model");
                }
                return { data: { modelID: "agent", settings: { baseURL: `http://127.0.0.1:${modelServer.port}/v1` } } };
            },
        },
        session: {
            async hook(name: string, hook: Hook) {
                hooks.set(name, hook);
            },
            async get() {
                return session;
            },
            async context() {
                return history;
            },
        },
    });
}

// What OpenCode does for a message of the user: the messages that the plugin adds before it.
async function sendMessage(text: string): Promise<AddedMessage[]> {
    const messages: AddedMessage[] = [];
    await hooks.get("prompt")?.({ sessionID: SESSION_ID, prompt: { text } });
    await hooks.get("experimental.step")?.({ sessionID: SESSION_ID, first: true, messages });
    return messages;
}

beforeEach(async () => {
    projectDir = mkdtempSync(path.join(os.tmpdir(), "found-code-plugin-"));
    writeFileSync(path.join(projectDir, "pump.py"), "PUMP_SPEED = 40\n");
    modelServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
            return Response.json({ choices: [{ message: { role: "assistant", content: "rpm" } }] });
        },
    });
    process.env.LOCAL_LLM_FOUND_CODE = "on";
    session = { agent: "build" };
    history = [];
    opencodeFails = false;
    await startPlugin();
});

afterEach(() => {
    modelServer.stop(true);
    rmSync(projectDir, { recursive: true, force: true });
    delete process.env.LOCAL_LLM_FOUND_CODE;
});

test("the first message of a session gets the found code, and the user sees the files", async () => {
    const messages = await sendMessage("How fast is the pump?");
    expect(messages.length).toBe(1);
    expect(messages[0].text).toContain("pump.py\n  1: PUMP_SPEED = 40");
    expect(messages[0].description).toBe("Found code: pump.py");
});

test("plan gets the found code too, a subagent does not", async () => {
    session = { agent: "plan" };
    expect((await sendMessage("How fast is the pump?")).length).toBe(1);
    session = { agent: "explore", parentID: "ses_0" };
    expect(await sendMessage("How fast is the pump?")).toEqual([]);
});

// An editor starts a session without naming an agent.
test("a session without an agent runs build, so it gets the found code", async () => {
    session = {};
    expect((await sendMessage("How fast is the pump?")).length).toBe(1);
});

test("a later message of a session gets no code, so the context does not fill up", async () => {
    history = [{ type: "user" }, { type: "assistant" }];
    expect(await sendMessage("How fast is the pump?")).toEqual([]);
    history = [{ type: "compaction" }];
    expect(await sendMessage("How fast is the pump?")).toEqual([]);
});

test("a later step of the same message gets no code", async () => {
    await sendMessage("How fast is the pump?");
    const messages: AddedMessage[] = [];
    await hooks.get("experimental.step")?.({ sessionID: SESSION_ID, first: false, messages });
    expect(messages).toEqual([]);
});

test("a search that finds nothing adds nothing", async () => {
    expect(await sendMessage("Hello there!")).toEqual([]);
});

// OpenCode ends the session when a hook throws.
test("a failure leaves the message as it is", async () => {
    opencodeFails = true;
    expect(await sendMessage("How fast is the pump?")).toEqual([]);
});

test("the plugin does nothing when the setting is off", async () => {
    process.env.LOCAL_LLM_FOUND_CODE = "off";
    await startPlugin();
    expect(hooks.size).toBe(0);
});
