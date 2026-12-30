// Runs the plugin opencode/config/plugins/protect-files.ts with a stand-in for OpenCode, for the files
// that the user names in protectedFiles. "verify" checks the files that the plugin always refuses.
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// OpenCode gives its plugins this module.
mock.module("@opencode/plugin", () => ({ Plugin: { define: (plugin: unknown) => plugin } }));

const PLUGIN_FILE = "../../opencode/config/plugins/protect-files.ts";

let projectDir = "";

beforeEach(() => {
    projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "protected-files-plugin-")));
});

afterEach(() => {
    delete process.env.LOCAL_LLM_PROTECTED_FILES;
    fs.rmSync(projectDir, { recursive: true, force: true });
});

async function write(filePath: string): Promise<void> {
    let beforeTool: ((event: unknown) => void) | undefined;
    const { default: plugin } = await import(PLUGIN_FILE);
    await plugin.setup({
        location: { directory: projectDir },
        tool: {
            hook: async (_name: string, hook: (event: unknown) => void) => {
                beforeTool = hook;
            },
        },
    });
    beforeTool?.({ tool: "write", input: { path: filePath, content: "new" } });
}

// The plugin runs in a Linux container.
test.skipIf(process.platform === "win32")("a file that the user protects is refused, in any letter case and folder", async () => {
    process.env.LOCAL_LLM_PROTECTED_FILES = JSON.stringify(["LICENSE", "*.sql", "config/secrets", "a+b"]);
    const refused = ["LICENSE", "docs/license", "db/dump.SQL", "config/secrets", "config/secrets/key.txt", "app/config/secrets/x", "a+b", `${projectDir}/LICENSE`];
    for (const filePath of refused) {
        await expect(write(filePath), filePath).rejects.toThrow(/the user protects/);
    }
    for (const filePath of ["LICENSE.md", "dump.sql.txt", "config/secrets.php", "secrets/config", "aab"]) {
        await write(filePath);
    }
});

test.skipIf(process.platform === "win32")("a symbolic link to a protected file is refused", async () => {
    process.env.LOCAL_LLM_PROTECTED_FILES = '["LICENSE"]';
    fs.writeFileSync(path.join(projectDir, "LICENSE"), "text");
    fs.symlinkSync("LICENSE", path.join(projectDir, "notes.txt"));
    await expect(write("notes.txt")).rejects.toThrow(/the user protects "LICENSE"/);
});

test.skipIf(process.platform === "win32")("without protected files a write passes, and a list that cannot be read refuses it", async () => {
    await write("LICENSE");
    process.env.LOCAL_LLM_PROTECTED_FILES = "not json";
    await expect(write("LICENSE")).rejects.toThrow();
});
