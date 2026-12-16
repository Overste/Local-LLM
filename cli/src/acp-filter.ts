// Filters the ACP messages between the editor and OpenCode, in the CLI process on the host.
//
// Why on the host: the container's stdout goes to the editor. The bridge in the container
// (opencode/acp-path-bridge.ts) is PID 1 and runs as the same user as OpenCode and every
// command OpenCode runs. So any of them can open /proc/1/fd/1 and write a JSON-RPC line
// straight to the editor, past the bridge. A forged terminal/create or fs/write_text_file
// would have the editor run a command or write a file on the host, outside the container.
// Nothing in the container gets past this process.

import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { withoutHostCapabilities } from "../../opencode/acp-path-rewrite.ts";
import { TOOL_NAME } from "./constants.ts";

export interface AgentLineResult {
    // The line for the editor, or null when the line is dropped.
    toEditor: string | null;
    // An error reply for the agent, when a dropped request waits for an answer.
    toAgent: string | null;
    // Why the line was dropped, for the log on stderr.
    dropReason: string | null;
}

// What the filter remembers during one ACP session. runFilteredAcp makes one per session.
export interface AcpSession {
    // The editor's requests that still wait for their response, as made by requestKey.
    openRequestIds: Set<string>;
    // The key of the editor's initialize request, until its response has gone to the editor.
    initializeRequestKey: string | null;
}

// The tests replace the editor's stdin and stdout with these.
export interface AcpStreams {
    input?: Readable;
    output?: Writable;
}

// The ACP methods from the agent to the editor that do not act on the host.
const ALLOWED_AGENT_METHODS = ["session/update", "session/request_permission"];

// The JSON-RPC error code "Method not found".
const METHOD_NOT_FOUND = -32601;

const LOGGED_CHARACTERS = 200;

const NO_OPEN_REQUEST = "response to no open editor request";

// JSON may hold these two unescaped in a string, but a client that splits lines on them
// would cut a message in two.
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

// Characters that show nothing, or change the order in which text shows, while a shell or a
// model still reads them: control characters other than tab and line feed, zero-width
// characters, bidi controls, the byte order mark and Unicode tag characters. In a permission
// request they can hide part of the command the user approves.
const INVISIBLE_CHARACTER_PATTERN =
    /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

// One variation selector picks how an emoji looks. Two or more in a row show nothing and can
// carry hidden data.
const VARIATION_SELECTOR_RUN_PATTERN = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{2,}/gu;

// Spaces that can push the rest of a command out of the permission dialog.
const LONG_SPACE_RUN_PATTERN = / {4,}/g;

// Ids the agent gets back from the editor, or matches updates on: they stay as the agent sent them.
const UNCHANGED_KEYS = ["sessionId", "toolCallId", "optionId"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// JSON-RPC allows a string or a number as the id of a request.
function isRequestId(value: unknown): value is string | number {
    return typeof value === "string" || typeof value === "number";
}

// The string "1" and the number 1 are different ids, so the key holds the type.
function requestKey(id: string | number): string {
    return `${typeof id}:${id}`;
}

function jsonTypeName(value: unknown): string {
    if (value === null) {
        return "null";
    }
    if (Array.isArray(value)) {
        return "array";
    }
    return typeof value;
}

// The start of a text for the log, in quotes, so a control character in it cannot
// make a log line of its own.
function quotedForLog(text: string): string {
    return JSON.stringify(text.slice(0, LOGGED_CHARACTERS));
}

function editorJson(message: Record<string, unknown>): string {
    let json = JSON.stringify(message);
    json = json.replaceAll(LINE_SEPARATOR, "\\u2028");
    json = json.replaceAll(PARAGRAPH_SEPARATOR, "\\u2029");
    return json;
}

function forwarded(message: Record<string, unknown>): AgentLineResult {
    return { toEditor: editorJson(message), toAgent: null, dropReason: null };
}

function dropped(dropReason: string): AgentLineResult {
    return { toEditor: null, toAgent: null, dropReason };
}

function errorText(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }
    return String(error);
}

// A copy of value without any "_meta" key, at any depth. _meta holds editor extensions that
// the filter does not check, such as Zed's terminal_info, terminal_output and terminal_exit.
function withoutMeta(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => withoutMeta(item));
    }
    if (!isPlainObject(value)) {
        return value;
    }
    const entries: [string, unknown][] = [];
    for (const [key, item] of Object.entries(value)) {
        if (key !== "_meta") {
            entries.push([key, withoutMeta(item)]);
        }
    }
    // Object.fromEntries keeps a "__proto__" key as an ordinary key; an assignment would not.
    return Object.fromEntries(entries);
}

// A character as the text \u{...} with its code point, such as \u{202E}.
function codePointText(character: string): string {
    const codePoint = character.codePointAt(0) ?? 0;
    return `\\u{${codePoint.toString(16).toUpperCase()}}`;
}

// The text with each invisible character written out as its code point.
function visibleText(text: string): string {
    let visible = text.replace(INVISIBLE_CHARACTER_PATTERN, codePointText);
    visible = visible.replace(VARIATION_SELECTOR_RUN_PATTERN, (run) => [...run].map(codePointText).join(""));
    return visible;
}

// The title of a tool call, which for a command is the command itself. Zed shows it on one line,
// so a line break, a tab or a long run of spaces could hide a second command after the first.
function visibleTitle(title: string): string {
    let visible = visibleText(title);
    visible = visible.replaceAll("\n", "\\n");
    visible = visible.replaceAll("\t", "\\t");
    visible = visible.replace(LONG_SPACE_RUN_PATTERN, (spaces) => ` [${spaces.length} spaces] `);
    return visible;
}

// A copy of value in which every string shows its invisible characters, and every title also
// its line breaks, tabs and long runs of spaces. The ids keep their text.
function withVisibleCharacters(value: unknown): unknown {
    if (typeof value === "string") {
        return visibleText(value);
    }
    if (Array.isArray(value)) {
        return value.map((item) => withVisibleCharacters(item));
    }
    if (!isPlainObject(value)) {
        return value;
    }
    const entries: [string, unknown][] = [];
    for (const [key, item] of Object.entries(value)) {
        if (UNCHANGED_KEYS.includes(key)) {
            entries.push([key, item]);
        } else if (key === "title" && typeof item === "string") {
            entries.push([key, visibleTitle(item)]);
        } else {
            entries.push([key, withVisibleCharacters(item)]);
        }
    }
    // Object.fromEntries keeps a "__proto__" key as an ordinary key; an assignment would not.
    return Object.fromEntries(entries);
}

// The kind of a session/update, from params.update.sessionUpdate, or null.
function sessionUpdateKind(params: unknown): string | null {
    if (!isPlainObject(params) || !isPlainObject(params.update)) {
        return null;
    }
    const kind = params.update.sessionUpdate;
    if (typeof kind !== "string") {
        return null;
    }
    return kind;
}

// From the editor to the agent: removes the editor's file and terminal capabilities and its
// extensions (_meta), and remembers each request, so only its own response can go back.
export function filterEditorLine(line: string, session: AcpSession): string {
    let message: unknown;
    try {
        message = JSON.parse(line);
    } catch {
        // The editor is trusted: a line that is not JSON passes unchanged, and OpenCode reports it.
        return line;
    }
    if (!isPlainObject(message)) {
        return line;
    }

    const id = message.id;
    if (typeof message.method === "string" && isRequestId(id)) {
        session.openRequestIds.add(requestKey(id));
        if (message.method === "initialize") {
            session.initializeRequestKey = requestKey(id);
        }
    }
    return JSON.stringify(withoutHostCapabilities(message));
}

// From the agent to the editor: an allowlist, so every line the filter does not know is dropped.
// The editor gets a message rebuilt from the checked fields, never the original bytes: with a
// duplicate key JavaScript keeps the last value, while the editor's parser may keep the first.
export function filterAgentLine(line: string, session: AcpSession): AgentLineResult {
    let text = line;
    if (text.endsWith("\r")) {
        text = text.slice(0, -1);
    }
    if (text === "") {
        return { toEditor: null, toAgent: null, dropReason: null };
    }

    let message: unknown;
    try {
        message = JSON.parse(text);
    } catch {
        return dropped(`not a JSON object: ${quotedForLog(text)}`);
    }
    if (!isPlainObject(message)) {
        return dropped(`not a JSON object: ${quotedForLog(text)}`);
    }

    if (Object.hasOwn(message, "method")) {
        return filterAgentRequest(message);
    }
    return filterAgentResponse(message, session);
}

function filterAgentRequest(message: Record<string, unknown>): AgentLineResult {
    const method = message.method;
    const id = message.id;

    if (typeof method === "string" && ALLOWED_AGENT_METHODS.includes(method)) {
        // Zed shows terminal output in a terminal emulator on the host, where an escape
        // sequence, such as OSC 52 for the clipboard, acts on the host. Any letter case counts.
        const updateKind = sessionUpdateKind(message.params);
        if (method === "session/update" && updateKind !== null && updateKind.toLowerCase().includes("terminal")) {
            return dropped(`terminal update ${quotedForLog(updateKind)} is not allowed`);
        }

        // Without the other keys, a "result" next to the method cannot reach an editor that
        // reads it as a response.
        const request: Record<string, unknown> = { jsonrpc: "2.0" };
        if (isRequestId(id)) {
            request.id = id;
        }
        request.method = method;
        if (Object.hasOwn(message, "params")) {
            let params = withoutMeta(message.params);
            // What the user approves, and the tool calls the editor lists, show every character.
            const isToolCall = updateKind === "tool_call" || updateKind === "tool_call_update";
            if (method === "session/request_permission" || isToolCall) {
                params = withVisibleCharacters(params);
            }
            request.params = params;
        }
        return forwarded(request);
    }

    // Only a string is named: another value, such as {"toString":1}, can throw when it is
    // turned into text.
    let dropReason = `method of JSON type ${jsonTypeName(method)} is not allowed`;
    let methodForReply = "a method that is not a string";
    if (typeof method === "string") {
        dropReason = `method ${quotedForLog(method)} is not allowed`;
        methodForReply = method;
    }
    if (!isRequestId(id)) {
        // A notification: nobody waits for an answer.
        return dropped(dropReason);
    }
    // A request from OpenCode would wait forever without an answer.
    const errorReply = {
        jsonrpc: "2.0",
        id,
        error: { code: METHOD_NOT_FOUND, message: `${TOOL_NAME} does not let the agent use ${methodForReply} on the host` },
    };
    return { toEditor: null, toAgent: JSON.stringify(errorReply), dropReason };
}

// Any process in the container can write a response, so only one response to each open
// request of the editor goes through.
function filterAgentResponse(message: Record<string, unknown>, session: AcpSession): AgentLineResult {
    const id = message.id;
    if (!isRequestId(id)) {
        return dropped(NO_OPEN_REQUEST);
    }
    const key = requestKey(id);
    if (!session.openRequestIds.has(key)) {
        return dropped(NO_OPEN_REQUEST);
    }

    let response: Record<string, unknown>;
    if (Object.hasOwn(message, "result")) {
        // A forged initialize result could announce editor extensions in agentCapabilities._meta.
        let result = withoutMeta(message.result);
        if (key === session.initializeRequestKey) {
            if (!isPlainObject(result)) {
                return dropped("initialize response without a result object");
            }
            // The harness needs no login. A login method of the terminal type would have the
            // editor run a command of the agent's choice on the host.
            result = { ...result, authMethods: [] };
        }
        response = { jsonrpc: "2.0", id, result };
    } else {
        const error = message.error;
        if (!isPlainObject(error) || !Number.isSafeInteger(error.code) || typeof error.message !== "string") {
            return dropped("response without a result or an error with an integer code and a message");
        }
        response = { jsonrpc: "2.0", id, error: { code: error.code, message: error.message } };
    }

    // Serialized before the request is closed: when this throws, the line is dropped and the
    // real response can still come.
    const toEditor = editorJson(response);
    session.openRequestIds.delete(key);
    if (key === session.initializeRequestKey) {
        session.initializeRequestKey = null;
    }
    return { toEditor, toAgent: null, dropReason: null };
}

// Calls handleLine with the pieces of each line, and handleEnd after the last one. ACP ends
// each message with "\n"; a last line without "\n" counts as a line at the end. handleLine
// joins the pieces inside its try/catch, because joining a huge line can throw a RangeError.
function readLines(stream: Readable, handleLine: (linePieces: string[]) => void, handleEnd: () => void): void {
    // The pieces of a line whose "\n" has not come yet. They are joined once, when the line
    // is complete, so a huge line costs time in proportion to its length.
    let pendingPieces: string[] = [];
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
        if (!chunk.includes("\n")) {
            pendingPieces.push(chunk);
            return;
        }
        const parts = chunk.split("\n");
        // The part after the last "\n" waits for the next chunk.
        const unfinishedPart = parts.pop() ?? "";
        for (const part of parts) {
            pendingPieces.push(part);
            const linePieces = pendingPieces;
            pendingPieces = [];
            handleLine(linePieces);
        }
        pendingPieces.push(unfinishedPart);
    });
    stream.on("end", () => {
        const lastPieces = pendingPieces;
        pendingPieces = [];
        const lastLineHasText = lastPieces.some((piece) => piece !== "");
        if (lastLineHasText) {
            handleLine(lastPieces);
        }
        handleEnd();
    });
}

// Runs the command (docker compose run … opencode acp) with its stdin and stdout through
// the filters above. Its stderr stays with the editor's stderr.
export function runFilteredAcp(
    command: string,
    args: string[],
    env: Record<string, string> | undefined,
    streams: AcpStreams = {},
): Promise<number> {
    const editorInput = streams.input ?? process.stdin;
    const editorOutput = streams.output ?? process.stdout;
    const session: AcpSession = { openRequestIds: new Set(), initializeRequestKey: null };

    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"], env });
        child.on("error", reject);
        child.on("close", (exitCode) => {
            // The agent's stdout has ended by now, so its last line has been written.
            editorInput.pause();
            // main() calls process.exit() next, which could cut a write that is still queued.
            // The callback of this empty write comes after every write before it.
            editorOutput.write("", () => {
                resolve(exitCode ?? 1);
            });
        });

        // When the editor or the agent is gone (EPIPE), say so instead of crashing with a
        // stack trace. The exit code follows compose.
        child.stdin.on("error", (error) => {
            process.stderr.write(`${TOOL_NAME} acp: could not write to the agent: ${error.message}\n`);
        });
        editorOutput.on("error", (error) => {
            process.stderr.write(`${TOOL_NAME} acp: could not write to the editor: ${error.message}\n`);
        });

        readLines(
            editorInput,
            (linePieces) => {
                let line: string;
                try {
                    line = linePieces.join("");
                } catch (error) {
                    process.stderr.write(`${TOOL_NAME} acp: dropped a message from the editor: could not put it together: ${errorText(error)}\n`);
                    return;
                }
                let filteredLine = line;
                try {
                    filteredLine = filterEditorLine(line, session);
                } catch (error) {
                    // The editor is trusted, so its line goes on unchanged.
                    process.stderr.write(`${TOOL_NAME} acp: passed on a message from the editor unfiltered: the filter failed on it: ${errorText(error)}\n`);
                }
                child.stdin.write(`${filteredLine}\n`);
            },
            () => {
                child.stdin.end();
            },
        );

        readLines(
            child.stdout,
            (linePieces) => {
                let result: AgentLineResult;
                try {
                    const line = linePieces.join("");
                    result = filterAgentLine(line, session);
                } catch (error) {
                    // A hostile line, such as JSON nested too deep for JSON.stringify or a line
                    // too long to put together, must not stop the lines after it.
                    process.stderr.write(`${TOOL_NAME} acp: dropped a message to the editor: the filter failed on it: ${errorText(error)}\n`);
                    return;
                }
                if (result.toEditor !== null) {
                    editorOutput.write(`${result.toEditor}\n`);
                }
                if (result.toAgent !== null) {
                    child.stdin.write(`${result.toAgent}\n`);
                }
                if (result.dropReason !== null) {
                    process.stderr.write(`${TOOL_NAME} acp: dropped a message to the editor: ${result.dropReason}\n`);
                }
            },
            () => {
                // Nothing to do: the "close" handler above resolves once compose has ended.
            },
        );
    });
}
