// Runs the plugin opencode/config/plugins/repeat-guard.ts with a stand-in for OpenCode. "verify"
// checks with the real OpenCode that the third identical call in a row is refused.
import { beforeEach, expect, mock, test } from "bun:test";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));

const PLUGIN_FILE = "../../opencode/config/plugins/repeat-guard.ts";

type BeforeTool = (event: { sessionID: string; tool: string; input: unknown }) => void;

let beforeTool: BeforeTool;
let sessionNumber = 0;

beforeEach(async () => {
    const { default: plugin } = await import(PLUGIN_FILE);
    await plugin.setup({
        tool: {
            hook: async (_name: string, hook: BeforeTool) => {
                beforeTool = hook;
            },
        },
    });
    sessionNumber += 1;
});

// Runs shell commands in one new session, and gives the numbers of the calls that were refused.
function refusedCalls(commands: string[]): number[] {
    const refused: number[] = [];
    for (const [index, command] of commands.entries()) {
        try {
            beforeTool({ sessionID: `session-${sessionNumber}`, tool: "shell", input: { command, timeout: index } });
        } catch {
            refused.push(index + 1);
        }
    }
    return refused;
}

test("the third identical call in a row is refused, and each one after it", () => {
    expect(refusedCalls(["ls", "ls", "ls", "ls"])).toEqual([3, 4]);
});

test("two calls that take turns are refused from the third round", () => {
    expect(refusedCalls(["ls", "pwd", "ls", "pwd", "ls", "pwd"])).toEqual([5, 6]);
});

test("a round of three calls is refused from the third round", () => {
    expect(refusedCalls(["ls", "pwd", "id", "ls", "pwd", "id", "ls"])).toEqual([7]);
});

test("the same command after other work each time is not refused", () => {
    expect(refusedCalls(["test", "edit 1", "test", "edit 2", "test", "edit 3", "test"])).toEqual([]);
});

test("a call that breaks the pattern runs, and the calls after it too", () => {
    expect(refusedCalls(["ls", "pwd", "ls", "pwd", "id", "ls", "pwd"])).toEqual([]);
});

test("the refusal names the number of calls that repeat", () => {
    refusedCalls(["ls", "pwd", "ls", "pwd"]);
    const fifthCall = () => beforeTool({ sessionID: `session-${sessionNumber}`, tool: "shell", input: { command: "ls" } });
    expect(fifthCall).toThrow(/the same 2 calls for the third time/);
});
