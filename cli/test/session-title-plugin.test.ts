// Runs the plugin opencode/config/plugins/session-title.ts with a stand-in for OpenCode, which
// calls its hooks.
import { beforeEach, expect, mock, test } from "bun:test";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));
// A path in a variable: the type check would look for the module, which is not installed here.
const PLUGIN_FILE = "../../opencode/config/plugins/session-title.ts";
const { default: plugin } = await import(PLUGIN_FILE);

type Hook = (event: Record<string, unknown>) => void;

const hooks = new Map<string, Hook>();
let sessionNumber = 0;
let sessionID = "";

beforeEach(async () => {
    hooks.clear();
    sessionNumber += 1;
    sessionID = `ses_${sessionNumber}`;
    await plugin.setup({
        session: {
            async hook(name: string, hook: Hook) {
                hooks.set(name, hook);
            },
        },
    });
});

function sendMessage(text: string): void {
    hooks.get("prompt")?.({ sessionID, prompt: { text } });
}

// The title that the plugin gives, or undefined when it leaves the title to the model.
function askTitle(): unknown {
    const event: Record<string, unknown> = { sessionID };
    hooks.get("title")?.(event);
    return event.result;
}

test("a short first message is the title", () => {
    sendMessage("Make the pump faster");
    expect(askTitle()).toBe("Make the pump faster");
});

test("the title is the first line with text", () => {
    sendMessage("\n  Fix   the login \n\nIt fails with status 500.");
    expect(askTitle()).toBe("Fix the login");
});

test("a long title ends after a whole word", () => {
    sendMessage("Rename the method that reads the invoice number and update every place that calls it");
    expect(askTitle()).toBe("Rename the method that reads the invoice number and update…");
});

test("a long title without spaces is cut off, but not inside a character", () => {
    sendMessage("🙂".repeat(80));
    expect(askTitle()).toBe(`${"🙂".repeat(60)}…`);
});

test("a later message does not change the title", () => {
    sendMessage("First question");
    sendMessage("Second question");
    expect(askTitle()).toBe("First question");
});

test("without a message or without text, the title is left to OpenCode", () => {
    expect(askTitle()).toBeUndefined();
    sendMessage("  \n ");
    expect(askTitle()).toBeUndefined();
});
