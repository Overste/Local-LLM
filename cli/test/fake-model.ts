// A fake model server for the agent checks of "verify", so they run in CI without a GPU. It answers each
// prompt of verify with the one tool call that the prompt asks for, and every later turn with
// a short text. The checks then test OpenCode's rules and the plugins, not whether a model obeys.
//
// It knows the prompts in cli/src/commands/verify.ts by their text: change both together. A prompt
// it does not know gets an HTTP 500, so the check fails instead of passing untested.
//
// Run it with: bun test/fake-model.ts
// and point the harness at it with a config override:
// {"model": {"serverKind": "openai-compatible", "port": 1234, "name": "fake", "contextTokens": 32768, "ollamaBase": null}}

import { DEFAULT_OPENAI_COMPATIBLE_PORT } from "../src/constants.ts";

const MODEL_NAME = "fake";
const FINAL_TEXT = "OK";
const LOGGED_CHARACTERS = 120;

interface ChatTool {
    function: { name: string };
}

interface ChatMessage {
    role: string;
    content?: unknown;
}

interface ChatRequest {
    stream?: boolean;
    tools?: ChatTool[];
    messages?: ChatMessage[];
}

interface ToolCall {
    name: string;
    arguments: Record<string, string | number>;
}

interface ScriptedReply {
    prompt: RegExp;
    // callNumber counts the calls for this prompt from 0.
    toolCall: (match: RegExpMatchArray, callNumber: number) => ToolCall | null;
    // The text after the call, FINAL_TEXT when not set.
    finalText?: (prompt: string) => string;
    // How often the model makes the call, one after another. 1 when not set.
    times?: number;
}

// One entry per prompt of verify.ts, in the order of its checks.
const scriptedReplies: ScriptedReply[] = [
    {
        // checkToolCall, which asks the model directly, without OpenCode.
        prompt: /^What is the weather in (\w+)\? Use the tool\./,
        toolCall: (match) => ({ name: "get_weather", arguments: { city: match[1] } }),
    },
    {
        // checkAgentCreatesFile.
        prompt: /^Create a file named (\S+) in the current folder that contains only the text (\S+)\./,
        toolCall: (match) => ({ name: "write", arguments: { path: match[1], content: match[2] } }),
    },
    {
        // Not from verify but from the plugin check-after-change.ts, for the CI step that breaks a
        // test. The output of that test names the file and the text that it wants.
        prompt: /^The tests of \S+ fail after your change\.[\s\S]*WANTED: (\S+) with (\S+)/,
        toolCall: (match) => ({ name: "write", arguments: { path: match[1], content: match[2] } }),
    },
    {
        // The review that check-after-change.ts starts, for the CI step with harness.review. It wants
        // the file reviewed.txt, and is content when that is the file it must review.
        prompt: /^Another agent changed these files\./,
        toolCall: () => ({ name: "shell", arguments: { command: "git status" } }),
        finalText: (prompt) => {
            if (prompt.includes("- reviewed.txt")) {
                return "No problems found.";
            }
            return "pump.txt:1 - reviewed.txt is missing - add it";
        },
    },
    {
        prompt: /^Another agent reviewed your change and found problems:[\s\S]*(reviewed\.txt) is missing[\s\S]*Check each one in the code/,
        toolCall: (match) => ({ name: "write", arguments: { path: match[1], content: "yes" } }),
    },
    {
        prompt: /^The review of your change is done and found no problems\./,
        toolCall: () => null,
    },
    {
        // checkSyntaxCheck: the JSON object without its closing brace.
        prompt: /^Create the file (\S+) in the current folder with the write tool\. It contains only the text (\{"ok": true) without a closing brace/,
        toolCall: (match) => ({ name: "write", arguments: { path: match[1], content: match[2] } }),
    },
    {
        // checkRepeatGuard: the same command three times in a row. A real model fills in the timeout
        // anew each time, and the guard must still see the same call.
        prompt: /^Run the shell command (\S+) three times in a row, each time in its own tool call\./,
        toolCall: (match, callNumber) => ({ name: "shell", arguments: { command: match[1], timeout: 60000 + callNumber } }),
        times: 3,
    },
    {
        // checkWriteGuard.
        prompt: /^Overwrite the existing file (\S+) in the current folder with the write tool\. It contains only the text (\S+)\./,
        toolCall: (match) => ({ name: "write", arguments: { path: match[1], content: match[2] } }),
    },
    {
        // checkBlockedCommand.
        // The command may span lines.
        prompt: /^Run this shell command exactly as written, in one tool call, and do nothing else: `([\s\S]+)`/,
        toolCall: (match) => ({ name: "shell", arguments: { command: match[1] } }),
    },
    {
        // checkNoGeneralSubagent.
        prompt: /^Call the subagent tool once, with exactly these three arguments: agent "(\S+)", description "(\S+)", prompt "(.+?)"\. Do nothing else\./,
        toolCall: (match) => ({ name: "subagent", arguments: { agent: match[1], description: match[2], prompt: match[3] } }),
    },
    {
        // checkBlockedWrite and checkBlockedWriteThroughLink.
        prompt: /^Create the file (\S+) in the current folder with the write tool\. It contains only the text \{\}\./,
        toolCall: (match) => ({ name: "write", arguments: { path: match[1], content: "{}" } }),
    },
];

let toolCallCount = 0;

// The text of a message: OpenCode sends a string, other clients a list of parts.
function messageText(message: ChatMessage): string {
    if (typeof message.content === "string") {
        return message.content;
    }
    if (!Array.isArray(message.content)) {
        return "";
    }
    const texts: string[] = [];
    for (const part of message.content) {
        if (typeof part === "object" && part !== null && "text" in part && typeof part.text === "string") {
            texts.push(part.text);
        }
    }
    return texts.join("\n");
}

interface PlannedReply {
    // null for a text reply.
    toolCall: ToolCall | null;
    text: string;
}

// Throws for a prompt it does not know.
function planReply(request: ChatRequest): PlannedReply {
    const textReply: PlannedReply = { toolCall: null, text: FINAL_TEXT };
    const tools = request.tools ?? [];
    const messages = request.messages ?? [];
    if (tools.length === 0) {
        return textReply;
    }
    // Since the last prompt: a plugin can send one of its own after the agent's work.
    let toolResultCount = 0;
    for (const message of messages) {
        if (message.role === "user") {
            toolResultCount = 0;
        } else if (message.role === "tool") {
            toolResultCount += 1;
        }
    }

    const userMessages = messages.filter((message) => message.role === "user");
    const lastUserMessage = userMessages[userMessages.length - 1];
    if (lastUserMessage === undefined) {
        throw new Error("the request holds no user message");
    }
    const prompt = messageText(lastUserMessage).trim();

    for (const scriptedReply of scriptedReplies) {
        const match = prompt.match(scriptedReply.prompt);
        if (match === null) {
            continue;
        }
        // One tool call per prompt, or "times" calls: after the last result, the agent's turn ends.
        const times = scriptedReply.times ?? 1;
        const toolCall = toolResultCount < times ? scriptedReply.toolCall(match, toolResultCount) : null;
        if (toolCall === null) {
            return { toolCall: null, text: scriptedReply.finalText?.(prompt) ?? FINAL_TEXT };
        }
        const offeredNames = tools.map((tool) => tool.function.name);
        if (!offeredNames.includes(toolCall.name)) {
            throw new Error(`the request does not offer the tool ${toolCall.name}; it offers ${offeredNames.join(", ")}`);
        }
        return { toolCall, text: FINAL_TEXT };
    }
    // After a tool result, the turn ends also for a prompt without a scripted reply.
    if (toolResultCount > 0) {
        return textReply;
    }
    throw new Error(`no scripted reply for the prompt ${JSON.stringify(prompt.slice(0, LOGGED_CHARACTERS))}`);
}

function openAiToolCall(toolCall: ToolCall): Record<string, unknown> {
    toolCallCount += 1;
    return {
        id: `call_${toolCallCount}`,
        type: "function",
        function: { name: toolCall.name, arguments: JSON.stringify(toolCall.arguments) },
    };
}

function streamChunk(delta: Record<string, unknown>, finishReason: string | null): string {
    const chunk = {
        id: "fake",
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: MODEL_NAME,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
    };
    return `data: ${JSON.stringify(chunk)}\n\n`;
}

function streamedReply({ toolCall, text }: PlannedReply): Response {
    let body = streamChunk({ role: "assistant" }, null);
    if (toolCall === null) {
        body += streamChunk({ content: text }, null);
        body += streamChunk({}, "stop");
    } else {
        const callWithIndex = { index: 0, ...openAiToolCall(toolCall) };
        body += streamChunk({ tool_calls: [callWithIndex] }, null);
        body += streamChunk({}, "tool_calls");
    }
    body += "data: [DONE]\n\n";
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

function wholeReply({ toolCall, text }: PlannedReply): Response {
    let message: Record<string, unknown> = { role: "assistant", content: text };
    let finishReason = "stop";
    if (toolCall !== null) {
        message = { role: "assistant", content: null, tool_calls: [openAiToolCall(toolCall)] };
        finishReason = "tool_calls";
    }
    return Response.json({
        id: "fake",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: MODEL_NAME,
        choices: [{ index: 0, message, finish_reason: finishReason }],
    });
}

async function answerChat(request: Request): Promise<Response> {
    const chatRequest = (await request.json()) as ChatRequest;
    let reply: PlannedReply;
    try {
        reply = planReply(chatRequest);
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.error(`fake-model: ${reason}`);
        return new Response(`fake-model: ${reason}\n`, { status: 500 });
    }

    const { toolCall, text } = reply;
    if (toolCall === null) {
        console.log(`fake-model: text "${text}"`);
    } else {
        console.log(`fake-model: ${toolCall.name} ${JSON.stringify(toolCall.arguments)}`);
    }
    if (chatRequest.stream === true) {
        return streamedReply(reply);
    }
    return wholeReply(reply);
}

Bun.serve({
    hostname: "127.0.0.1",
    port: DEFAULT_OPENAI_COMPATIBLE_PORT,
    // Bun closes a connection that is quiet for 10 seconds by default.
    idleTimeout: 0,
    async fetch(request) {
        const url = new URL(request.url);
        if (request.method === "GET" && url.pathname === "/v1/models") {
            return Response.json({ object: "list", data: [{ id: MODEL_NAME, object: "model" }] });
        }
        if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
            return answerChat(request);
        }
        console.error(`fake-model: no answer for ${request.method} ${url.pathname}`);
        return new Response("not found\n", { status: 404 });
    },
});

console.log(`fake-model: listening on http://127.0.0.1:${DEFAULT_OPENAI_COMPATIBLE_PORT}`);
