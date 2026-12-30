// Runs the plugin opencode/config/plugins/project-rules.ts with a stand-in for OpenCode, which calls
// the hook with the instructions of a request to the model.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));

const PLUGIN_FILE = "../../opencode/config/plugins/project-rules.ts";

interface ContextEvent {
    system: { type: string; text: string }[];
}

let tempDir = "";

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "project-rules-plugin-"));
    process.env.LOCAL_LLM_PROJECT_RULES = path.join(tempDir, "project-rules.json");
    process.env.PROJECTS_DIR = "/projects";
});

afterEach(() => {
    delete process.env.LOCAL_LLM_PROJECT_RULES;
    delete process.env.PROJECTS_DIR;
    fs.rmSync(tempDir, { recursive: true, force: true });
});

// The instructions that the plugin adds when OpenCode works in this folder.
async function rulesIn(directory: string, rulesByProject: Record<string, string>): Promise<string[]> {
    fs.writeFileSync(path.join(tempDir, "project-rules.json"), JSON.stringify(rulesByProject));
    const event: ContextEvent = { system: [] };
    const { default: plugin } = await import(PLUGIN_FILE);
    await plugin.setup({
        location: { directory },
        session: {
            hook: async (name: string, hook: (event: ContextEvent) => void) => {
                expect(name).toBe("context");
                hook(event);
            },
        },
    });
    return event.system.map((part) => part.text);
}

// The plugin runs in a Linux container.
test.skipIf(process.platform === "win32")("a project gets its own rules, also in a folder of the project", async () => {
    const rules = { shop: "Use tabs.\n", blog: "Use spaces." };
    for (const directory of ["/projects/shop", "/projects/shop/src"]) {
        const texts = await rulesIn(directory, rules);
        expect(texts).toHaveLength(1);
        expect(texts[0]).toContain("project shop");
        expect(texts[0]).toEndWith("Use tabs.");
    }
});

test("another project and the projects folder itself get no rules of a project", async () => {
    expect(await rulesIn("/projects/shop-old", { shop: "Use tabs." })).toEqual([]);
    expect(await rulesIn("/projects", { shop: "Use tabs." })).toEqual([]);
    expect(await rulesIn("/projects/shop", { shop: " \n" })).toEqual([]);
});
