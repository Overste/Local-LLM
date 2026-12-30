// Measures whether the model server keeps what it has read. In each step the agent sends the whole
// conversation again. With a working cache the server reads only the new part, and without it a step
// takes longer the longer the conversation is. See bin/measure-cache.sh.
//
// The requests look like those of OpenCode: instructions and tools first, then the messages, with the
// model's own answers, thinking and tool calls sent back as they were.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { HarnessConfig } from "../src/config.ts";
import { modelServerUrl } from "../src/model-server.ts";
import { EvalError, info, LOCAL_LLM, printTable, REPO_ROOT, run } from "./project-questions.ts";

const MINIMUM_CONTEXT_TOKENS = 16384;
const REQUEST_TIMEOUT_MS = 600000;
const MAXIMUM_ANSWER_TOKENS = 512;
// About 5,000 tokens, the size of OpenCode's instructions, tools and the found code together.
const INSTRUCTION_CHARACTERS = 20000;
const TOOL_RESULT_CHARACTERS = 4000;
// The chat format of a model can change the last few tokens of the previous request.
const WORKING_SHARE = 0.9;
const PARTLY_WORKING_SHARE = 0.1;

interface ToolCall {
    index?: number;
    id?: string;
    type?: string;
    function: { name?: string; arguments?: string };
}

export interface AssistantMessage {
    role: "assistant";
    content: string;
    reasoning?: string;
    tool_calls?: ToolCall[];
}

type Message = AssistantMessage | { role: "system" | "user"; content: string } | { role: "tool"; content: string; tool_call_id: string };

export interface Answer {
    message: AssistantMessage;
    promptTokens: number;
    // Null when the server does not tell it.
    cachedTokens: number | null;
    readMilliseconds: number | null;
}

interface MeasuredRequest {
    name: string;
    answer: Answer;
}

interface StreamChunk {
    choices?: { delta?: { content?: string; reasoning?: string; reasoning_content?: string; tool_calls?: ToolCall[] } }[];
    usage?: { prompt_tokens: number; prompt_tokens_details?: { cached_tokens?: number } } | null;
    timings?: { prompt_ms?: number };
}

const READ_TOOL = {
    type: "function",
    function: {
        name: "read",
        description: "Reads a file of the project and returns its text.",
        parameters: { type: "object", properties: { filePath: { type: "string" } }, required: ["filePath"] },
    },
};

// A tool call arrives in pieces: the first holds its id and name, the later ones more of its arguments.
function addToolCallPiece(toolCalls: ToolCall[], piece: ToolCall): void {
    const index = piece.index ?? toolCalls.length;
    const started = toolCalls[index];
    if (started === undefined) {
        toolCalls[index] = { id: piece.id, type: "function", function: { name: piece.function.name, arguments: piece.function.arguments ?? "" } };
        return;
    }
    started.function.arguments = (started.function.arguments ?? "") + (piece.function.arguments ?? "");
}

// Reads the whole answer of a streaming request. Only a stream holds the time that the server needed to read.
export function parseAnswer(stream: string): Answer {
    let content = "";
    let reasoning = "";
    const toolCalls: ToolCall[] = [];
    let promptTokens = 0;
    let cachedTokens: number | null = null;
    let readMilliseconds: number | null = null;

    for (const line of stream.split("\n")) {
        if (!line.startsWith("data: ") || line.trim() === "data: [DONE]") {
            continue;
        }
        const chunk = JSON.parse(line.slice("data: ".length)) as StreamChunk;
        const delta = chunk.choices?.[0]?.delta;
        content += delta?.content ?? "";
        reasoning += delta?.reasoning ?? delta?.reasoning_content ?? "";
        for (const piece of delta?.tool_calls ?? []) {
            addToolCallPiece(toolCalls, piece);
        }
        if (chunk.usage) {
            promptTokens = chunk.usage.prompt_tokens;
            cachedTokens = chunk.usage.prompt_tokens_details?.cached_tokens ?? null;
        }
        readMilliseconds = chunk.timings?.prompt_ms ?? readMilliseconds;
    }

    const message: AssistantMessage = { role: "assistant", content };
    if (reasoning !== "") {
        message.reasoning = reasoning;
    }
    if (toolCalls.length > 0) {
        message.tool_calls = toolCalls;
    }
    return { message, promptTokens, cachedTokens, readMilliseconds };
}

// Which part of the previous request the server still had. It never has the new part of this one.
export function shareKept(previous: Answer, current: Answer): number {
    if (current.cachedTokens === null || previous.promptTokens === 0) {
        return 0;
    }
    return Math.min(1, current.cachedTokens / previous.promptTokens);
}

async function sendRequest(config: HarnessConfig, messages: Message[], tools: unknown[], reasoningEffort: string | null): Promise<Answer> {
    const request: Record<string, unknown> = {
        model: config.model.name,
        messages,
        max_completion_tokens: MAXIMUM_ANSWER_TOKENS,
        stream: true,
        stream_options: { include_usage: true },
    };
    if (tools.length > 0) {
        request.tools = tools;
    }
    if (reasoningEffort !== null) {
        request.reasoning_effort = reasoningEffort;
    }

    const url = `${modelServerUrl(config)}/v1/chat/completions`;
    let response: Response;
    let body: string;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        body = await response.text();
    } catch (error) {
        const problem = error instanceof Error ? error.message : String(error);
        throw new EvalError(`POST ${url} failed: ${problem}`, "run: local-llm up");
    }
    if (!response.ok) {
        throw new EvalError(`POST ${url} answered ${response.status}: ${body.trim()}`, "run: local-llm up");
    }
    return parseAnswer(body);
}

// The model's own answer with the result of its tool calls. When it called no tool, a tool call takes
// the place of its answer, so each step is the same kind of request whatever the model does.
export function messagesAfter(answer: Answer, fileText: string): Message[] {
    let assistantMessage = answer.message;
    if (assistantMessage.tool_calls === undefined) {
        const toolCall: ToolCall = { id: "call_read", type: "function", function: { name: "read", arguments: '{"filePath":"src/next.ts"}' } };
        assistantMessage = { role: "assistant", content: "", tool_calls: [toolCall] };
    }
    const messages: Message[] = [assistantMessage];
    for (const [index, toolCall] of (assistantMessage.tool_calls ?? []).entries()) {
        const content = index === 0 ? fileText : "Error: read one file at a time.";
        messages.push({ role: "tool", content, tool_call_id: toolCall.id ?? "" });
    }
    return messages;
}

async function measure(config: HarnessConfig): Promise<MeasuredRequest[]> {
    const instructions = readFileSync(path.join(REPO_ROOT, "opencode/config/agents/build.md"), "utf8");
    const code = readFileSync(path.join(REPO_ROOT, "opencode/config/search/explore-search.ts"), "utf8");
    // The number makes the start new, so nothing of an earlier measurement is in the cache.
    const system = `Measurement ${crypto.randomUUID()}\n${instructions}\n${code}`.slice(0, INSTRUCTION_CHARACTERS);
    const files = [code.slice(0, TOOL_RESULT_CHARACTERS), code.slice(TOOL_RESULT_CHARACTERS, 2 * TOOL_RESULT_CHARACTERS), code.slice(-TOOL_RESULT_CHARACTERS)];
    const messages: Message[] = [
        { role: "system", content: system },
        { role: "user", content: "Read the files src/first.ts, src/second.ts and src/third.ts with the read tool, one at a time, and then say what they do." },
    ];
    const { reasoningEffort } = config.model;
    const measured: MeasuredRequest[] = [];

    const sendStep = async (name: string): Promise<Answer> => {
        info(name);
        const answer = await sendRequest(config, messages, [READ_TOOL], reasoningEffort);
        measured.push({ name, answer });
        return answer;
    };

    info("Loading the model");
    await sendRequest(config, [{ role: "user", content: "Say OK." }], [], "none");

    let answer = await sendStep("first message");
    messages.push(...messagesAfter(answer, files[0] ?? ""));
    answer = await sendStep("second step");
    messages.push(...messagesAfter(answer, files[1] ?? ""));
    answer = await sendStep("third step");
    messages.push(...messagesAfter(answer, files[2] ?? ""));

    // Such as the request for search words of a second session.
    info("another short request");
    await sendRequest(config, [{ role: "user", content: `Name three words for a pump. ${crypto.randomUUID()}` }], [], "none");
    answer = await sendStep("step after the other request");

    messages.push(answer.message, { role: "user", content: "Which of the three files is the most important?" });
    await sendStep("next question of the user");
    return measured;
}

function verdict(share: number): string {
    const percentage = `${Math.round(share * 100)}% was kept`;
    if (share >= WORKING_SHARE) {
        return `works, ${percentage}`;
    }
    if (share >= PARTLY_WORKING_SHARE) {
        return `works in part, ${percentage}`;
    }
    return `does NOT work, ${percentage}`;
}

function report(measured: MeasuredRequest[]): void {
    const rows = [["request", "tokens", "from cache", "read again", "seconds to read"]];
    for (const { name, answer } of measured) {
        const cachedTokens = answer.cachedTokens ?? 0;
        let seconds = "unknown";
        if (answer.readMilliseconds !== null) {
            seconds = (answer.readMilliseconds / 1000).toFixed(1);
        }
        rows.push([name, String(answer.promptTokens), String(cachedTokens), String(answer.promptTokens - cachedTokens), seconds]);
    }
    console.log("");
    printTable(rows);
    console.log("");

    const [first, second, third, afterOther, nextQuestion] = measured.map((request) => request.answer);
    if (first === undefined || second === undefined || third === undefined || afterOther === undefined || nextQuestion === undefined) {
        throw new Error("the measurement has too few requests");
    }
    const shareBetweenSteps = Math.min(shareKept(first, second), shareKept(second, third));
    console.log(`Between the steps of one task the cache ${verdict(shareBetweenSteps)}.`);
    console.log(`After another request in between the cache ${verdict(shareKept(third, afterOther))}.`);
    console.log(`At the next question of the user the cache ${verdict(shareKept(afterOther, nextQuestion))}.`);
    if ([first, second, third].some((answer) => answer.message.tool_calls === undefined)) {
        console.log("In at least one step the model did not call the tool, so that step went on with a tool call of this script.");
    }
}

async function main(): Promise<void> {
    const config: HarnessConfig = JSON.parse(run(LOCAL_LLM, ["config"], "run: local-llm setup"));
    if (config.model.contextTokens < MINIMUM_CONTEXT_TOKENS) {
        throw new EvalError(
            `the context of ${config.model.contextTokens} tokens is too small for this measurement`,
            `set model.contextTokens to at least ${MINIMUM_CONTEXT_TOKENS}, then run: local-llm up`,
        );
    }
    info(`Measuring the cache with ${config.model.ollamaBase ?? config.model.name}, ${config.model.contextTokens} tokens of context`);
    const measured = await measure(config);
    if (measured.every(({ answer }) => answer.cachedTokens === null)) {
        throw new EvalError("the model server does not tell how much came from its cache", "update the model server; Ollama 0.40.18 tells it");
    }
    report(measured);
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        if (error instanceof EvalError) {
            console.error(`error: ${error.message}\n  fix: ${error.fix}`);
            process.exit(1);
        }
        throw error;
    }
}
