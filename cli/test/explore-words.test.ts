import { expect, test } from "bun:test";
import { DEFAULT_HARNESS_SETTINGS, type HarnessConfig } from "../src/config.ts";
import { askExtraWords, extraWordsPrompt, MAXIMUM_EXTRA_WORDS, parseExtraWords } from "../src/explore-words.ts";
import { HarnessError } from "../src/output.ts";

test("extraWordsPrompt asks for the words of the code, and names the hints when there are any", () => {
    const prompt = extraWordsPrompt("How fast does the pump run?", null);
    expect(prompt).toStartWith("A programmer searches a code base with a plain text search to answer this question:\nHow fast does the pump run?\n\nWhich words");
    expect(prompt).not.toContain("already knows");

    const promptWithHints = extraWordsPrompt("How fast does the pump run?", "Pump class.");
    expect(promptWithHints).toContain("How fast does the pump run?\nThe programmer already knows: Pump class.\n\nWhich words");
});

test("parseExtraWords gives the words of a reply with one word per line", () => {
    expect(parseExtraWords("pump_speed\nPumpSpeed\nrpm\n")).toEqual(["pump_speed", "PumpSpeed", "rpm"]);
});

test("parseExtraWords reads past backticks, bullets and commas, and gives each word once", () => {
    expect(parseExtraWords("- `pump_speed`\n- `rpm`, speed\n1. rpm")).toEqual(["pump_speed", "rpm", "speed"]);
});

test("parseExtraWords stops at the most words a reply may give", () => {
    const reply = Array.from({ length: MAXIMUM_EXTRA_WORDS + 10 }, (_, index) => `word${index}`).join("\n");
    expect(parseExtraWords(reply).length).toBe(MAXIMUM_EXTRA_WORDS);
});

test("parseExtraWords of an empty reply is empty", () => {
    expect(parseExtraWords("")).toEqual([]);
});

// A model server that answers each request for a chat completion with answer(), and keeps what
// it was asked.
function startFakeModelServer(answer: () => Response | Promise<Response>): { config: HarnessConfig; requests: unknown[]; stop: () => void } {
    const requests: unknown[] = [];
    const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
            if (new URL(request.url).pathname !== "/v1/chat/completions") {
                return new Response("not found", { status: 404 });
            }
            requests.push(await request.json());
            return answer();
        },
    });
    const config: HarnessConfig = {
        projectsDir: "/home/ann/Projects",
        model: { serverKind: "ollama", port: Number(server.port), name: "agent", contextTokens: 32768, ollamaBase: "base", sampling: {} },
        tunnel: null,
        rulesFile: null,
        timeZone: "Europe/Amsterdam",
        languages: [],
        harness: DEFAULT_HARNESS_SETTINGS,
    };
    return { config, requests, stop: () => server.stop(true) };
}

function chatReply(content: unknown): Response {
    return Response.json({ choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });
}

const noAbort = new AbortController().signal;

test("askExtraWords asks the model of the config, without thinking, and gives the words of its reply", async () => {
    const server = startFakeModelServer(() => chatReply("pump_speed\nrpm"));
    try {
        const words = await askExtraWords(server.config, "How fast does the pump run?", null, noAbort);
        expect(words).toEqual(["pump_speed", "rpm"]);
        expect(server.requests).toEqual([
            {
                model: "agent",
                messages: [{ role: "user", content: extraWordsPrompt("How fast does the pump run?", null) }],
                max_tokens: 120,
                temperature: 0,
                reasoning_effort: "none",
                stream: false,
            },
        ]);
    } finally {
        server.stop();
    }
});

test("askExtraWords fails with the status when the model server refuses", async () => {
    const server = startFakeModelServer(() => new Response("model not found\n", { status: 404 }));
    try {
        const failure = askExtraWords(server.config, "How fast does the pump run?", null, noAbort);
        await expect(failure).rejects.toBeInstanceOf(HarnessError);
        await expect(failure).rejects.toMatchObject({ what: expect.stringContaining("answered 404: model not found") });
    } finally {
        server.stop();
    }
});

test("askExtraWords fails when the reply holds no text", async () => {
    const server = startFakeModelServer(() => chatReply(null));
    try {
        await expect(askExtraWords(server.config, "How fast does the pump run?", null, noAbort)).rejects.toMatchObject({
            what: expect.stringContaining("answered without a text"),
        });
    } finally {
        server.stop();
    }
});

test("askExtraWords fails when the one who asked leaves", async () => {
    const server = startFakeModelServer(async () => {
        await Bun.sleep(5000);
        return chatReply("pump_speed");
    });
    const client = new AbortController();
    try {
        const failure = askExtraWords(server.config, "How fast does the pump run?", null, client.signal);
        client.abort();
        await expect(failure).rejects.toBeInstanceOf(HarnessError);
    } finally {
        server.stop();
    }
});
