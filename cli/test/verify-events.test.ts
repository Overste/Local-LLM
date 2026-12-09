import { expect, test } from "bun:test";
import {
    blockedCommandResult,
    blockedWriteResult,
    firstBrokenPhpWriteOutput,
    firstShellOutcome,
    firstWriteOutcome,
    gatewayProbeAddresses,
    noWayOutResult,
    parseToolUses,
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
test("a broken PHP write with a semicolon does not count", () => {
    const withSemicolon = JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "completed", input: { path: "broken.php", content: "<?php echo 'OK';" }, output: "ok" } } });
    expect(firstBrokenPhpWriteOutput(parseToolUses(withSemicolon), "/p")).toBeNull();
});
test("a broken PHP write without a semicolon returns its output", () => {
    const withoutSemicolon = JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "completed", input: { path: "/p/broken.php", content: "<?php echo 'OK'" }, output: "Syntax check failed" } } });
    expect(firstBrokenPhpWriteOutput(parseToolUses(withoutSemicolon), "/p")).toBe("Syntax check failed");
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
test("each gateway of the models network is probed at the model's port", () => {
    expect(gatewayProbeAddresses(0, "172.18.0.1\n", 11434)).toEqual(["http://172.18.0.1:11434/"]);
    expect(gatewayProbeAddresses(0, "172.18.0.1\nfd00:1::1\n", 8080)).toEqual([
        "http://172.18.0.1:8080/",
        "http://[fd00:1::1]:8080/",
    ]);
});
test("a failed or empty gateway lookup gives no addresses, so the check cannot pass", () => {
    expect(gatewayProbeAddresses(1, "", 11434)).toBeNull();
    expect(gatewayProbeAddresses(1, "172.18.0.1\n", 11434)).toBeNull();
    expect(gatewayProbeAddresses(0, "", 11434)).toBeNull();
    expect(gatewayProbeAddresses(0, "\n\n", 11434)).toBeNull();
});
