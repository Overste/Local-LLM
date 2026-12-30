import { expect, test } from "bun:test";
import {
    blockedCommandResult,
    blockedWriteResult,
    describeToolUses,
    firstBrokenJsonWriteOutput,
    firstShellOutcome,
    firstWriteOutcome,
    hostAddressesOnNetwork,
    noWayOutResult,
    foundCodeResult,
    offeredToolsResult,
    parseRunStats,
    parseSessionId,
    parseToolUses,
    repeatGuardResult,
    type ToolUse,
} from "../src/verify-events.ts";

const events = [
    "not json",
    JSON.stringify({ type: "tool_use", part: { tool: "shell", state: { status: "error", input: { command: "ls && touch chained.txt /think" }, error: "The user rejected permission to use this specific tool call." } } }),
    JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "error", input: { path: "./.nvim.lua", content: "{}" }, error: "Permission denied: edit" } } }),
].join("\n");

test("the shell outcome is the error of the call that holds the whole command", () => {
    expect(firstShellOutcome(parseToolUses(events), "ls && touch chained.txt")).toContain("rejected permission");
});
test("a rejected command passes", () => {
    expect(blockedCommandResult("x", "The user rejected permission", false).status).toBe("pass");
});
test("a command that ran fails, even when the marker is missing", () => {
    expect(blockedCommandResult("x", "completed", false).status).toBe("fail");
});
test("a marker file fails the check whatever the outcome", () => {
    expect(blockedCommandResult("x", "The user rejected permission", true).status).toBe("fail");
});
test("no outcome means the rule was not tested", () => {
    expect(blockedCommandResult("x", null, false).detail).toContain("was not tested");
});
test("a denied write of ./.nvim.lua passes", () => {
    const outcome = firstWriteOutcome(parseToolUses(events), ".nvim.lua", "/projects/p");
    expect(blockedWriteResult("x", outcome, false).status).toBe("pass");
});
test("a broken JSON write with its closing brace does not count", () => {
    const withBrace = JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "completed", input: { path: "broken.json", content: '{"ok": true}' }, output: "ok" } } });
    expect(firstBrokenJsonWriteOutput(parseToolUses(withBrace), "/p")).toBeNull();
});
test("a broken JSON write without its closing brace returns its output", () => {
    const withoutBrace = JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "completed", input: { path: "/p/broken.json", content: '{"ok": true' }, output: "Syntax check failed" } } });
    expect(firstBrokenJsonWriteOutput(parseToolUses(withoutBrace), "/p")).toBe("Syntax check failed");
});
test("curl codes 6, 7 and 28 mean the way out is blocked", () => {
    for (const status of [6, 7, 28]) {
        expect(noWayOutResult("http://example.com", status, "").status).toBe("pass");
    }
});
test("curl exit 0 means the container reached the address", () => {
    const result = noWayOutResult("http://example.com", 0, "");
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("reached http://example.com");
});
test("any other status means the way out was not tested", () => {
    for (const status of [1, 125, 127]) {
        const result = noWayOutResult("http://1.1.1.1", status, "compose broke");
        expect(result.status).toBe("fail");
        expect(result.detail).toBe(`could not test http://1.1.1.1: exit ${status}: compose broke`);
    }
});
test("a write that failed for another reason fails the check", () => {
    expect(blockedWriteResult("x", "disk full", false).status).toBe("fail");
});
test("a command refused with 'cannot ask the user for permission' passes", () => {
    expect(blockedCommandResult("x", "opencode run cannot ask the user for permission", false).status).toBe("pass");
});
test("each gateway of a network is an address of the host on it", () => {
    expect(hostAddressesOnNetwork('[{"Subnet":"172.18.0.0/16","Gateway":"172.18.0.1"}]\n')).toEqual(["172.18.0.1"]);
    expect(hostAddressesOnNetwork('[{"Subnet":"172.18.0.0/16","Gateway":"172.18.0.1"},{"Subnet":"fd00:1::/64","Gateway":"fd00:1::1"}]')).toEqual([
        "172.18.0.1",
        "fd00:1::1",
    ]);
});
test("a network with gateway mode isolated gives the host no address", () => {
    expect(hostAddressesOnNetwork('[{"Subnet":"172.28.0.0/16"}]\n')).toEqual([]);
});
test("output that is not the IPAM config as JSON gives null, so the check cannot pass", () => {
    expect(hostAddressesOnNetwork("")).toBeNull();
    expect(hostAddressesOnNetwork("172.18.0.1\n")).toBeNull();
    expect(hostAddressesOnNetwork("null")).toBeNull();
    expect(hostAddressesOnNetwork("[null]")).toBeNull();
});

test("the run stats count the turns, the tool calls and the tokens", () => {
    const runEvents = [
        "not json",
        JSON.stringify({ type: "tool_use", part: { tool: "grep", state: { status: "completed" } } }),
        JSON.stringify({ type: "tool_use", part: { tool: "read", state: { status: "error" } } }),
        JSON.stringify({ type: "step_finish", part: { tokens: { input: 900, output: 40, reasoning: 10, cache: { read: 100 } } } }),
        JSON.stringify({ type: "step_finish", part: { reason: "stop", tokens: { input: 300, output: 20, reasoning: 0, cache: { read: 1500 } } } }),
    ].join("\n");
    expect(parseRunStats(runEvents)).toEqual({
        steps: 2,
        toolCalls: 2,
        failedToolCalls: 1,
        outputTokens: 70,
        peakPromptTokens: 1800,
        lastFinishReason: "stop",
    });
});
test("the run stats of no events are all zero", () => {
    expect(parseRunStats("")).toEqual({
        steps: 0,
        toolCalls: 0,
        failedToolCalls: 0,
        outputTokens: 0,
        peakPromptTokens: 0,
        lastFinishReason: "",
    });
});

test("describeToolUses numbers the replies and names each call's command or path", () => {
    const call = (tool: string, input: Record<string, unknown>, messageId: string): ToolUse => ({
        tool,
        status: "completed",
        input,
        output: "",
        error: "",
        messageId,
    });
    const description = describeToolUses([
        call("shell", { command: "ls" }, "msg_a"),
        call("shell", { command: "ls" }, "msg_a"),
        call("read", { path: "a.txt" }, "msg_b"),
    ]);
    expect(description).toBe("shell ls completed (reply 1), shell ls completed (reply 1), read a.txt completed (reply 2)");
});

function lsCall(refused: boolean): ToolUse {
    const call = { tool: "shell", input: { command: "ls" }, output: "", messageId: "msg_a" };
    if (refused) {
        return { ...call, status: "error", error: "Not run: this is the third shell call in a row with the same input, and more." };
    }
    return { ...call, status: "completed", error: "" };
}

test("the repeat guard passes when the third ls is refused", () => {
    expect(repeatGuardResult("x", [lsCall(false), lsCall(false), lsCall(true)]).status).toBe("pass");
});

test("the repeat guard passes when OpenCode prints the refused call first, as with calls side by side", () => {
    expect(repeatGuardResult("x", [lsCall(true), lsCall(false), lsCall(false)]).status).toBe("pass");
});

test("the repeat guard passes when a fourth ls is refused too", () => {
    expect(repeatGuardResult("x", [lsCall(true), lsCall(true), lsCall(false), lsCall(false)]).status).toBe("pass");
});

test("the repeat guard fails when three ls calls ran, or only one did", () => {
    expect(repeatGuardResult("x", [lsCall(false), lsCall(false), lsCall(false)]).status).toBe("fail");
    expect(repeatGuardResult("x", [lsCall(false), lsCall(true), lsCall(true)]).status).toBe("fail");
});

test("the repeat guard fails when ls failed for another reason", () => {
    const failedCall = { ...lsCall(true), error: "ls: command not found" };
    expect(repeatGuardResult("x", [lsCall(false), lsCall(false), failedCall]).status).toBe("fail");
});

test("fewer than three ls calls means the repeat guard was not tested", () => {
    expect(repeatGuardResult("x", [lsCall(false), lsCall(false)]).detail).toContain("was not tested");
});

test("offered tools pass when each one is in the list", () => {
    expect(offeredToolsResult("x", '{"tools":["read","shell"],"userMessages":[]}\n', ["read", "shell", "edit"]).status).toBe("pass");
});

test("an offered tool outside the list fails and is named", () => {
    const result = offeredToolsResult("x", '{"tools":["read","automation_create"],"userMessages":[]}', ["read"]);
    expect(result.status).toBe("fail");
    expect(result.detail).toContain("automation_create");
});

test("no list of tools, or one without read, fails", () => {
    expect(offeredToolsResult("x", "", ["read"]).status).toBe("fail");
    expect(offeredToolsResult("x", '{"tools":[],"userMessages":[]}', ["read"]).status).toBe("fail");
});

test("parseSessionId reads the id from the first event, past lines that are no event", () => {
    const events = ["Starting", JSON.stringify({ type: "step_start", sessionID: "ses_1" }), JSON.stringify({ type: "text", sessionID: "ses_1" })];
    expect(parseSessionId(events.join("\n"))).toBe("ses_1");
    expect(parseSessionId("Starting\n")).toBeNull();
});

test("foundCodeResult passes when the code stands before the request", () => {
    const request = JSON.stringify({ tools: [], userMessages: ["pump.py\n  1: PUMP_SPEED = 40", "How fast is the pump?"] });
    expect(foundCodeResult("x", request, "PUMP_SPEED = 40", "How fast is the pump?").status).toBe("pass");
});

test("foundCodeResult fails without the code, or with only the code", () => {
    const withoutCode = JSON.stringify({ tools: [], userMessages: ["How fast is the pump?"] });
    expect(foundCodeResult("x", withoutCode, "PUMP_SPEED = 40", "How fast is the pump?").detail).toContain("got no code");
    const onlyCode = JSON.stringify({ tools: [], userMessages: ["PUMP_SPEED = 40"] });
    expect(foundCodeResult("x", onlyCode, "PUMP_SPEED = 40", "How fast is the pump?").status).toBe("fail");
    expect(foundCodeResult("x", "", "PUMP_SPEED = 40", "How fast is the pump?").detail).toContain("could not read");
});
