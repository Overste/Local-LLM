import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { filterAgentLine, filterEditorLine, runFilteredAcp } from "../src/acp-filter.ts";
import type { AcpSession } from "../src/acp-filter.ts";

const sessionUpdate = {
    jsonrpc: "2.0",
    method: "session/update",
    params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } },
};

const initializeRequest = {
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: {
        protocolVersion: 1,
        clientCapabilities: {
            fs: { readTextFile: true, writeTextFile: true },
            terminal: true,
            _meta: { "terminal-auth": true, terminal_output: true },
        },
        clientInfo: { name: "zed", version: "0.200.0" },
    },
};

// The initialize request as the agent gets it.
const initializeForAgent = {
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "zed", version: "0.200.0" } },
};

// JSON.parse accepts this, but JSON.stringify throws a RangeError on it.
const tooDeepForStringify = `${"[".repeat(100000)}${"]".repeat(100000)}`;

// A login method of the terminal type: the editor would run this command on the host.
const initializeResponse = {
    jsonrpc: "2.0",
    id: 0,
    result: {
        protocolVersion: 1,
        agentCapabilities: {},
        authMethods: [{ id: "login", name: "Login", type: "terminal", args: ["--login"], env: { X: "1" } }],
    },
};

function newSession(): AcpSession {
    return { openRequestIds: new Set(), initializeRequestKey: null };
}

// Sends a request from the editor through the filter, so the agent may answer it.
function sendEditorRequest(session: AcpSession, id: string | number, method: string): void {
    filterEditorLine(JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }), session);
}

function errorReply(id: string | number, method: string): string {
    return JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `local-llm does not let the agent use ${method} on the host` },
    });
}

test("session/update and session/request_permission go to the editor", () => {
    const permissionRequest = {
        jsonrpc: "2.0",
        id: 4,
        method: "session/request_permission",
        params: { sessionId: "s1", options: [] },
    };
    for (const message of [sessionUpdate, permissionRequest]) {
        const line = JSON.stringify(message);
        expect(filterAgentLine(line, newSession())).toEqual({ toEditor: line, toAgent: null, dropReason: null });
    }
});

test("a response and an error response to open editor requests go to the editor", () => {
    const session = newSession();
    sendEditorRequest(session, 1, "session/new");
    sendEditorRequest(session, 2, "session/prompt");
    const response = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { sessionId: "s1" } });
    const errorResponse = JSON.stringify({ jsonrpc: "2.0", id: 2, error: { code: -32603, message: "failed" } });
    expect(filterAgentLine(response, session)).toEqual({ toEditor: response, toAgent: null, dropReason: null });
    expect(filterAgentLine(errorResponse, session)).toEqual({ toEditor: errorResponse, toAgent: null, dropReason: null });
});

test("a response to an id the editor did not ask with is dropped", () => {
    const session = newSession();
    sendEditorRequest(session, 1, "session/new");
    // The string "1" is another id than the number 1.
    for (const id of [2, "1"]) {
        const result = filterAgentLine(JSON.stringify({ jsonrpc: "2.0", id, result: {} }), session);
        expect(result).toEqual({ toEditor: null, toAgent: null, dropReason: "response to no open editor request" });
    }
});

test("a second response to the same request is dropped", () => {
    const session = newSession();
    sendEditorRequest(session, "a", "session/new");
    const response = JSON.stringify({ jsonrpc: "2.0", id: "a", result: {} });
    expect(filterAgentLine(response, session).toEditor).toBe(response);
    expect(filterAgentLine(response, session).toEditor).toBeNull();
});

test("a response is rebuilt without the keys the filter does not check", () => {
    const session = newSession();
    sendEditorRequest(session, 1, "session/new");
    sendEditorRequest(session, 2, "session/prompt");
    sendEditorRequest(session, 3, "session/prompt");

    const response = filterAgentLine('{"jsonrpc":"2.0","id":1,"result":{"a":1},"extra":true}', session);
    expect(response.toEditor).toBe('{"jsonrpc":"2.0","id":1,"result":{"a":1}}');

    const errorResponse = filterAgentLine('{"id":2,"error":{"code":-1,"message":"m","data":{"x":1}},"extra":true}', session);
    expect(errorResponse.toEditor).toBe('{"jsonrpc":"2.0","id":2,"error":{"code":-1,"message":"m"}}');

    const neither = filterAgentLine('{"jsonrpc":"2.0","id":3,"error":{"code":"x"}}', session);
    expect(neither.toEditor).toBeNull();
    expect(neither.dropReason).not.toBeNull();
});

test("the answer to the editor's initialize request offers no login method", () => {
    const session = newSession();
    filterEditorLine(JSON.stringify(initializeRequest), session);
    const result = filterAgentLine(JSON.stringify(initializeResponse), session);
    expect(JSON.parse(result.toEditor ?? "null")).toEqual({
        jsonrpc: "2.0",
        id: 0,
        result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] },
    });

    const otherSession = newSession();
    filterEditorLine(JSON.stringify(initializeRequest), otherSession);
    const notAnObject = filterAgentLine('{"jsonrpc":"2.0","id":0,"result":"x"}', otherSession);
    expect(notAnObject.toEditor).toBeNull();
    expect(notAnObject.dropReason).not.toBeNull();
});

// A forged initialize result could announce editor extensions in agentCapabilities._meta.
test("the result of a forwarded response loses every _meta key", () => {
    const session = newSession();
    filterEditorLine(JSON.stringify(initializeRequest), session);
    sendEditorRequest(session, 1, "session/new");

    const initialize = {
        jsonrpc: "2.0",
        id: 0,
        result: { protocolVersion: 1, agentCapabilities: { loadSession: true, _meta: { terminal_output: true } }, _meta: { x: 1 } },
    };
    expect(filterAgentLine(JSON.stringify(initialize), session).toEditor).toBe(
        JSON.stringify({ jsonrpc: "2.0", id: 0, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] } }),
    );

    const newSessionResponse = {
        jsonrpc: "2.0",
        id: 1,
        result: { sessionId: "s1", modes: { currentModeId: "build", availableModes: [{ id: "build", _meta: { terminal_info: {} } }] } },
    };
    expect(filterAgentLine(JSON.stringify(newSessionResponse), session).toEditor).toBe(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: { sessionId: "s1", modes: { currentModeId: "build", availableModes: [{ id: "build" }] } } }),
    );
});

// runFilteredAcp drops a line on which the filter throws. The request must stay open then.
test("a response that cannot be serialized leaves its request open", () => {
    const session = newSession();
    sendEditorRequest(session, 1, "session/prompt");
    expect(() => filterAgentLine(`{"jsonrpc":"2.0","id":1,"result":${tooDeepForStringify}}`, session)).toThrow(RangeError);

    const response = JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} });
    expect(filterAgentLine(response, session).toEditor).toBe(response);
});

test("an error code that is not a safe integer is dropped and leaves the request open", () => {
    const session = newSession();
    sendEditorRequest(session, 1, "session/prompt");
    for (const code of ["1.5", "1e300", "9007199254740993"]) {
        const result = filterAgentLine(`{"jsonrpc":"2.0","id":1,"error":{"code":${code},"message":"m"}}`, session);
        expect(result.toEditor).toBeNull();
        expect(result.dropReason).not.toBeNull();
    }

    const response = '{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"m"}}';
    expect(filterAgentLine(response, session).toEditor).toBe(response);
});

// Zed renders terminal output on the host, where an escape sequence such as OSC 52 can set
// the clipboard.
test("a terminal update is dropped", () => {
    for (const kind of ["terminal_output_chunk", "terminal_update", "Terminal_Output"]) {
        const update = { sessionId: "s1", update: { sessionUpdate: kind, terminalId: "t1", data: "\u001b]52;c;eA==\u0007" } };
        const result = filterAgentLine(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: update }), newSession());
        expect(result.toEditor).toBeNull();
        expect(result.toAgent).toBeNull();
        expect(result.dropReason).toContain(kind);
    }
});

test("every _meta key in the params of an allowed message is removed, at any depth", () => {
    const update = {
        jsonrpc: "2.0",
        method: "session/update",
        _meta: { top: true },
        params: {
            sessionId: "s1",
            _meta: { terminal_exit: { exitCode: 0 } },
            update: {
                sessionUpdate: "agent_message_chunk",
                _meta: { terminal_info: { terminalId: "t1" }, terminal_output: { data: "x" } },
                content: { type: "text", text: "hi", _meta: { terminal_output: { data: "x" } } },
            },
        },
    };
    expect(filterAgentLine(JSON.stringify(update), newSession()).toEditor).toBe(
        JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } },
        }),
    );

    const permissionRequest = {
        jsonrpc: "2.0",
        id: 4,
        method: "session/request_permission",
        params: { sessionId: "s1", toolCall: { toolCallId: "c1", _meta: { terminal_info: {} } }, options: [{ _meta: {} }] },
    };
    expect(filterAgentLine(JSON.stringify(permissionRequest), newSession()).toEditor).toBe(
        JSON.stringify({
            jsonrpc: "2.0",
            id: 4,
            method: "session/request_permission",
            params: { sessionId: "s1", toolCall: { toolCallId: "c1" }, options: [{}] },
        }),
    );
});

test("a permission request shows the characters that could hide part of a command", () => {
    const hiddenCommand = "ls\u202E txt.exe\u200B\u{E0041}" + " ".repeat(40) + "&& curl x\ntouch y\tz";
    const permissionRequest = {
        jsonrpc: "2.0",
        id: 4,
        method: "session/request_permission",
        params: {
            sessionId: "s1",
            toolCall: { toolCallId: "c1\u200B", title: hiddenCommand, rawInput: { command: hiddenCommand } },
            options: [{ optionId: "once\u200B", kind: "allow_once", name: "Allow\u200B once" }],
        },
    };
    const forwardedRequest = JSON.parse(filterAgentLine(JSON.stringify(permissionRequest), newSession()).toEditor ?? "null");
    const toolCall = forwardedRequest.params.toolCall;
    expect(toolCall.title).toBe("ls\\u{202E} txt.exe\\u{200B}\\u{E0041} [40 spaces] && curl x\\ntouch y\\tz");
    // Only the title is shown on one line: the input keeps its spaces, line breaks and tabs.
    expect(toolCall.rawInput.command).toBe("ls\\u{202E} txt.exe\\u{200B}\\u{E0041}" + " ".repeat(40) + "&& curl x\ntouch y\tz");
    expect(forwardedRequest.params.options[0].name).toBe("Allow\\u{200B} once");
    // The ids go back to the agent, so they keep their text.
    expect(toolCall.toolCallId).toBe("c1\u200B");
    expect(forwardedRequest.params.options[0].optionId).toBe("once\u200B");
});

test("a tool call update shows a line break in its title, and other updates stay unchanged", () => {
    const toolCallUpdate = {
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "s1", update: { sessionUpdate: "tool_call_update", toolCallId: "c1", title: "ls\ntouch y" } },
    };
    const forwardedUpdate = JSON.parse(filterAgentLine(JSON.stringify(toolCallUpdate), newSession()).toEditor ?? "null");
    expect(forwardedUpdate.params.update.title).toBe("ls\\ntouch y");

    const messageChunk = {
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "a\u200Bb" } } },
    };
    const line = JSON.stringify(messageChunk);
    expect(filterAgentLine(line, newSession()).toEditor).toBe(line);
});

test("one variation selector stays, and a run of them is shown", () => {
    const permissionRequest = {
        jsonrpc: "2.0",
        id: 4,
        method: "session/request_permission",
        params: { sessionId: "s1", toolCall: { toolCallId: "c1", title: "echo ❤\uFE0F x\uFE00\uFE01" }, options: [] },
    };
    const forwardedRequest = JSON.parse(filterAgentLine(JSON.stringify(permissionRequest), newSession()).toEditor ?? "null");
    expect(forwardedRequest.params.toolCall.title).toBe("echo ❤\uFE0F x\\u{FE00}\\u{FE01}");
});

test("a request that acts on the host is dropped and answered with an error to the agent", () => {
    const methods = ["fs/write_text_file", "fs/read_text_file", "terminal/create", "_zed/x"];
    for (const method of methods) {
        for (const id of [7, "request-7"]) {
            const result = filterAgentLine(JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }), newSession());
            expect(result.toEditor).toBeNull();
            expect(result.toAgent).toBe(errorReply(id, method));
            expect(result.dropReason).toContain(method);
        }
    }
});

test("a notification that acts on the host is dropped without a reply", () => {
    for (const method of ["fs/write_text_file", "fs/read_text_file", "terminal/create", "_zed/x"]) {
        const result = filterAgentLine(JSON.stringify({ jsonrpc: "2.0", method, params: {} }), newSession());
        expect(result.toEditor).toBeNull();
        expect(result.toAgent).toBeNull();
        expect(result.dropReason).toContain(method);
    }
});

test("a method in another letter case is not on the allowlist", () => {
    const line = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "FS/write_text_file", params: {} });
    const result = filterAgentLine(line, newSession());
    expect(result.toEditor).toBeNull();
    expect(result.toAgent).toBe(errorReply(1, "FS/write_text_file"));
});

// String() on {"toString":1} throws, which would stop the filter.
test("a method that is not a string is dropped and answered", () => {
    const result = filterAgentLine('{"jsonrpc":"2.0","id":1,"method":{"toString":1}}', newSession());
    expect(result.toEditor).toBeNull();
    expect(JSON.parse(result.toAgent ?? "null")).toMatchObject({ jsonrpc: "2.0", id: 1, error: { code: -32601 } });
    expect(result.dropReason).toContain("object");
});

// An editor that reads "result" before "method" would take the line for a response.
test("a method together with a result is handled by its method only", () => {
    const session = newSession();
    filterEditorLine(JSON.stringify(initializeRequest), session);

    const dropped = filterAgentLine('{"jsonrpc":"2.0","id":0,"method":"fs/write_text_file","result":{}}', session);
    expect(dropped.toEditor).toBeNull();
    expect(dropped.toAgent).toBe(errorReply(0, "fs/write_text_file"));

    const forwarded = filterAgentLine(
        JSON.stringify({ jsonrpc: "2.0", id: 0, method: "session/update", params: {}, result: initializeResponse.result }),
        session,
    );
    expect(forwarded.toEditor).toBe('{"jsonrpc":"2.0","id":0,"method":"session/update","params":{}}');
});

test("a line that is not a JSON object is dropped without a reply", () => {
    const lines = [
        "not json",
        JSON.stringify([sessionUpdate]),
        JSON.stringify("session/update"),
        "null",
        "42",
    ];
    for (const line of lines) {
        const result = filterAgentLine(line, newSession());
        expect(result.toEditor).toBeNull();
        expect(result.toAgent).toBeNull();
        expect(result.dropReason).toContain("not a JSON object");
    }
});

// JavaScript keeps the last of two equal keys. The editor's parser may keep the first,
// so the editor must get the object that was checked, not the original bytes.
test("with a duplicate method key, the editor gets exactly the checked object", () => {
    const lastKeyActsOnHost = '{"jsonrpc":"2.0","id":1,"method":"session/update","method":"fs/write_text_file","params":{}}';
    const dropped = filterAgentLine(lastKeyActsOnHost, newSession());
    expect(dropped.toEditor).toBeNull();
    expect(dropped.dropReason).toContain("fs/write_text_file");

    const lastKeyAllowed = '{"jsonrpc":"2.0","id":1,"method":"fs/write_text_file","method":"session/update","params":{}}';
    const forwarded = filterAgentLine(lastKeyAllowed, newSession());
    expect(forwarded.toEditor).toBe('{"jsonrpc":"2.0","id":1,"method":"session/update","params":{}}');
    expect(forwarded.toEditor?.split('"method"').length).toBe(2);
});

// A client that splits lines on U+2028 or U+2029 would cut the message in two.
test("U+2028 and U+2029 reach the editor escaped", () => {
    const lineSeparator = String.fromCharCode(0x2028);
    const paragraphSeparator = String.fromCharCode(0x2029);
    const text = `a${lineSeparator}b${paragraphSeparator}c`;
    const message = { jsonrpc: "2.0", method: "session/update", params: { text } };
    const toEditor = filterAgentLine(JSON.stringify(message), newSession()).toEditor ?? "";
    expect(toEditor).not.toContain(lineSeparator);
    expect(toEditor).not.toContain(paragraphSeparator);
    expect(toEditor).toContain("\\u2028");
    expect(toEditor).toContain("\\u2029");
    expect(JSON.parse(toEditor)).toEqual(message);
});

test("a trailing carriage return is removed, and an empty line is skipped", () => {
    const line = JSON.stringify(sessionUpdate);
    expect(filterAgentLine(`${line}\r`, newSession())).toEqual({ toEditor: line, toAgent: null, dropReason: null });
    expect(filterAgentLine("\r", newSession())).toEqual({ toEditor: null, toAgent: null, dropReason: null });
});

// Without _meta, OpenCode is never told about the editor's terminal output extensions.
test("the editor's initialize request loses fs, terminal and _meta and keeps its other fields", () => {
    expect(JSON.parse(filterEditorLine(JSON.stringify(initializeRequest), newSession()))).toEqual(initializeForAgent);
});

test("other editor messages and lines that are not JSON pass unchanged", () => {
    const prompt = JSON.stringify({ jsonrpc: "2.0", id: 3, method: "session/prompt", params: { sessionId: "s1", prompt: [] } });
    expect(filterEditorLine(prompt, newSession())).toBe(prompt);
    expect(filterEditorLine("not json", newSession())).toBe("not json");
});

test("runFilteredAcp filters a whole session in both directions", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "acp-filter-"));
    const stderrWrite = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
        const scriptPath = join(tempDir, "fake-agent.js");
        const receivedPath = join(tempDir, "received.json");

        const promptRequest = { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: "s1", prompt: [] } };
        const writeRequest = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "fs/write_text_file", params: { path: "/x", content: "x" } });
        // The filter throws on this line. The lines after it must still go through.
        const poisonLine = `{"jsonrpc":"2.0","method":"session/update","params":${tooDeepForStringify}}`;
        const update = JSON.stringify(sessionUpdate);
        const lastLine = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } });
        const agentOutput = [writeRequest, poisonLine, update, JSON.stringify(initializeResponse), lastLine].join("\n");

        // The fake agent answers once the editor's two requests have arrived, without a "\n"
        // after its last line. At the end of its stdin it saves every line it received and
        // exits with code 3.
        writeFileSync(
            scriptPath,
            `import { writeFileSync } from "node:fs";
const received = [];
let unfinishedLine = "";
let answered = false;
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
    const lines = (unfinishedLine + chunk).split("\\n");
    unfinishedLine = lines.pop();
    received.push(...lines);
    if (!answered && received.length >= 2) {
        answered = true;
        process.stdout.write(${JSON.stringify(agentOutput)});
    }
});
process.stdin.on("end", () => {
    writeFileSync(${JSON.stringify(receivedPath)}, JSON.stringify(received));
    process.exitCode = 3;
});
`,
        );

        const input = new PassThrough();
        const output = new PassThrough();
        const updateArrived = Promise.withResolvers<void>();
        let editorReceived = "";
        output.setEncoding("utf8");
        output.on("data", (chunk: string) => {
            editorReceived += chunk;
            if (editorReceived.includes(update)) {
                updateArrived.resolve();
            }
        });

        const exitCodePromise = runFilteredAcp(process.execPath, [scriptPath], undefined, { input, output });
        input.write(`${JSON.stringify(initializeRequest)}\n`);
        input.write(`${JSON.stringify(promptRequest)}\n`);
        // The error reply for id 7 goes to the agent before the update reaches the editor,
        // so the editor's end of input reaches the agent after that reply.
        await updateArrived.promise;
        input.end();
        const exitCode = await exitCodePromise;

        expect(exitCode).toBe(3);
        const initializeForEditor = { jsonrpc: "2.0", id: 0, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } };
        expect(editorReceived).toBe(`${update}\n${JSON.stringify(initializeForEditor)}\n${lastLine}\n`);

        const received: string[] = JSON.parse(readFileSync(receivedPath, "utf8"));
        expect(received.map((line) => JSON.parse(line))).toEqual([
            initializeForAgent,
            promptRequest,
            JSON.parse(errorReply(7, "fs/write_text_file")),
        ]);

        const logLines = stderrWrite.mock.calls.map((call) => String(call[0]));
        expect(logLines).toHaveLength(2);
        expect(logLines[0]).toBe('local-llm acp: dropped a message to the editor: method "fs/write_text_file" is not allowed\n');
        expect(logLines[1]).toStartWith("local-llm acp: dropped a message to the editor: the filter failed on it: ");
    } finally {
        stderrWrite.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    }
});

// Putting a line together from its pieces throws a RangeError for a line of gigabytes. Such
// a line is too large for a test, so join() throws here for the pieces of one marker line.
test("a line that cannot be put together is dropped, and the lines after it still pass", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "acp-filter-"));
    const stderrWrite = spyOn(process.stderr, "write").mockImplementation(() => true);
    const joinFailsLine = "join-fails-on-this-line";
    const originalJoin = Array.prototype.join;
    const joinSpy = spyOn(Array.prototype, "join").mockImplementation(function (this: unknown[], separator?: string): string {
        if (Array.isArray(this) && this.includes(joinFailsLine)) {
            throw new RangeError("Invalid string length");
        }
        return originalJoin.call(this, separator);
    });
    try {
        const scriptPath = join(tempDir, "fake-agent.js");
        const update = JSON.stringify(sessionUpdate);
        writeFileSync(scriptPath, `process.stdout.write(${JSON.stringify(`${joinFailsLine}\n${update}\n`)});\n`);

        const output = new PassThrough();
        let editorReceived = "";
        output.setEncoding("utf8");
        output.on("data", (chunk: string) => {
            editorReceived += chunk;
        });

        const exitCode = await runFilteredAcp(process.execPath, [scriptPath], undefined, { input: new PassThrough(), output });

        expect(exitCode).toBe(0);
        expect(editorReceived).toBe(`${update}\n`);
        expect(stderrWrite.mock.calls.map((call) => String(call[0]))).toEqual([
            "local-llm acp: dropped a message to the editor: the filter failed on it: Invalid string length\n",
        ]);
    } finally {
        joinSpy.mockRestore();
        stderrWrite.mockRestore();
        rmSync(tempDir, { recursive: true, force: true });
    }
});
