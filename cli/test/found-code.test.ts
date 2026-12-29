import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SearchHit } from "../../opencode/config/search/explore-search.ts";
import type { ChatModel } from "../../opencode/config/search/explore-words.ts";
import { findCode, foundCodeBeforeRequest, foundCodeTitle } from "../../opencode/config/search/found-code.ts";

const PUMP_HIT: SearchHit = { path: "src/pump.py", lines: [{ number: 12, text: "PUMP_SPEED = 40" }] };
const TANK_HIT: SearchHit = { path: "src/tank.py", lines: [{ number: 3, text: "TANK_SIZE = 9" }] };
const NAME_ONLY_HIT: SearchHit = { path: "logo.svg", lines: [] };

const noAbort = new AbortController().signal;

let projectDir = "";
let requestCount = 0;
let modelReply: () => Response = () => new Response("not set", { status: 500 });
let modelServer: ReturnType<typeof Bun.serve>;
let model: ChatModel;

beforeEach(() => {
    projectDir = mkdtempSync(path.join(os.tmpdir(), "found-code-"));
    requestCount = 0;
    modelServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
            requestCount += 1;
            return modelReply();
        },
    });
    model = { baseUrl: `http://127.0.0.1:${modelServer.port}/v1`, name: "agent" };
});

afterEach(() => {
    modelServer.stop(true);
    rmSync(projectDir, { recursive: true, force: true });
});

function replyWithWords(words: string): void {
    modelReply = () => Response.json({ choices: [{ message: { role: "assistant", content: words } }] });
}

test("foundCodeBeforeRequest gives the code with paths and line numbers, and ends where the request follows", () => {
    const text = foundCodeBeforeRequest([PUMP_HIT, NAME_ONLY_HIT]);
    expect(text).toContain("src/pump.py\n  12: PUMP_SPEED = 40");
    expect(text).not.toContain("logo.svg");
    expect(text).toEndWith("\n\nThe request:");
});

test("foundCodeBeforeRequest is null when no file has code to show", () => {
    expect(foundCodeBeforeRequest([])).toBeNull();
    expect(foundCodeBeforeRequest([NAME_ONLY_HIT])).toBeNull();
});

test("foundCodeTitle names the files that the agent got", () => {
    expect(foundCodeTitle([PUMP_HIT, NAME_ONLY_HIT, TANK_HIT])).toBe("Found code: src/pump.py, src/tank.py");
});

test("findCode searches for the words of the request and those of the model", async () => {
    writeFileSync(path.join(projectDir, "pump.py"), "PUMP_SPEED = 40\n");
    writeFileSync(path.join(projectDir, "motor.py"), "ROTATIONS = 7\n");
    replyWithWords("rotations");
    const { hits, problem } = await findCode(projectDir, "How fast is the pump?", model, noAbort);
    expect(hits.map((hit) => hit.path)).toEqual(["pump.py", "motor.py"]);
    expect(problem).toBeNull();
});

test("findCode still searches when the model gives no words, and says why it gave none", async () => {
    writeFileSync(path.join(projectDir, "pump.py"), "PUMP_SPEED = 40\n");
    modelReply = () => new Response("model not found", { status: 404 });
    const { hits, problem } = await findCode(projectDir, "How fast is the pump?", model, noAbort);
    expect(hits.map((hit) => hit.path)).toEqual(["pump.py"]);
    expect(problem).toContain("answered 404: model not found");
});

test("findCode does not ask the model when there is nothing to search in or for", async () => {
    replyWithWords("rotations");
    expect((await findCode(projectDir, "How fast is the pump?", model, noAbort)).hits).toEqual([]);
    writeFileSync(path.join(projectDir, "pump.py"), "PUMP_SPEED = 40\n");
    expect((await findCode(projectDir, "ok", model, noAbort)).hits).toEqual([]);
    expect(requestCount).toBe(0);
});
