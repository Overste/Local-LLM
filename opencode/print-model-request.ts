#!/usr/bin/env node
// Prints what OpenCode sends the model for a message to an agent, as JSON: the names of the tools it
// offers, and the texts of the user messages.
//   print-model-request.ts build "How fast is the pump?"
//
// "verify" uses it. OpenCode leaves out a tool that the agent's rules deny, so the model never
// calls it, and a check that asks the model for the call cannot tell a tool that is left out from
// a model that did not obey. This script starts OpenCode with a server of its own as the model,
// reads OpenCode's request, and answers with a short text. The real model does nothing.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const agent = process.argv[2];
const message = process.argv[3];
if (agent === undefined || message === undefined) {
    console.error('usage: print-model-request.ts <agent> <message>, for example: print-model-request.ts build "Say OK."');
    process.exit(1);
}

// The model's name decides which tools OpenCode offers, so the script keeps the one in
// opencode.json, such as "ollama/agent".
const configFile = `${process.env.HOME}/.config/opencode/opencode.json`;
const opencodeConfig = JSON.parse(readFileSync(configFile, "utf8")) as { model: string };
const modelName = opencodeConfig.model.replace(/^ollama\//, "");

// When the agent's prompt and tools do not fit in the context of a small model, OpenCode asks for a
// summary first, which this script cannot give. So it always sets a context with room for them.
const CONTEXT_TOKENS = 131072;
const OUTPUT_TOKENS = 4096;

interface ModelRequest {
    tools: string[];
    userMessages: string[];
}

interface ChatRequest {
    tools?: { function: { name: string } }[];
    // The content is a text or a list of parts.
    messages: { role: string; content: string | { text?: string }[] }[];
}

let modelRequest: ModelRequest = { tools: [], userMessages: [] };

function messageText(content: string | { text?: string }[]): string {
    if (typeof content === "string") {
        return content;
    }
    return content.map((part) => part.text ?? "").join("\n");
}

function streamChunk(delta: Record<string, unknown>, finishReason: string | null): string {
    const chunk = {
        id: "print-model-request",
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "print-model-request",
        choices: [{ index: 0, delta, finish_reason: finishReason }],
    };
    return `data: ${JSON.stringify(chunk)}\n\n`;
}

async function answerRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let body = "";
    request.setEncoding("utf8");
    for await (const part of request) {
        body += part;
    }
    // OpenCode may also ask for the list of models, without a body.
    if (request.method !== "POST") {
        response.writeHead(404).end();
        return;
    }

    const chatRequest = JSON.parse(body) as ChatRequest;
    const tools = chatRequest.tools ?? [];
    // A request without tools, such as one for a summary, is not a turn of the agent.
    if (tools.length > 0) {
        const userMessages = chatRequest.messages.filter((chatMessage) => chatMessage.role === "user");
        modelRequest = {
            tools: tools.map((tool) => tool.function.name),
            userMessages: userMessages.map((userMessage) => messageText(userMessage.content)),
        };
    }

    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write(streamChunk({ role: "assistant", content: "OK" }, null));
    response.write(streamChunk({}, "stop"));
    response.end("data: [DONE]\n\n");
}

const server = createServer((request, response) => {
    answerRequest(request, response).catch((error: unknown) => {
        console.error("print-model-request: could not answer OpenCode:", error);
        response.writeHead(500).end();
    });
});

server.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as AddressInfo;
    // OpenCode puts this config over opencode.json, which names the provider "ollama".
    const config = {
        provider: {
            ollama: {
                options: { baseURL: `http://127.0.0.1:${port}/v1` },
                models: { [modelName]: { limit: { context: CONTEXT_TOKENS, output: OUTPUT_TOKENS } } },
            },
        },
    };

    const opencode = spawn("opencode", ["run", "--standalone", "--agent", agent, "--title", "verify", message], {
        env: { ...process.env, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
        // stdout holds only the JSON, so what OpenCode prints goes to stderr.
        stdio: ["ignore", process.stderr, process.stderr],
    });
    opencode.on("error", (error) => {
        console.error(`print-model-request: could not start opencode: ${error.message}`);
        process.exit(1);
    });
    opencode.on("close", (exitCode) => {
        if (exitCode !== 0) {
            console.error(`print-model-request: opencode run ended with exit ${exitCode}`);
            process.exit(1);
        }
        console.log(JSON.stringify(modelRequest));
        process.exit(0);
    });
});
