import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { filesDir, writeEmbeddedFiles } from "../src/assets.ts";
import { TOOL_VERSION } from "../src/constants.ts";
import { EMBEDDED_FILES } from "../src/generated/assets.ts";
import { linuxHost } from "./hosts.ts";

let tempDir = "";

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "assets-test-"));
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

test("the generated list holds the compose file and the build agent", () => {
    const paths = EMBEDDED_FILES.map((file) => file.path);
    expect(paths).toContain("compose.yaml");
    expect(paths).toContain("opencode/config/agents/build.md");
});

function embeddedFile(filePath: string): string {
    const file = EMBEDDED_FILES.find((embedded) => embedded.path === filePath);
    if (file === undefined) {
        throw new Error(`${filePath} is not among the embedded files`);
    }
    return file.content;
}

// The names in the deny rules of the edit block of an agent file, such as ".git" from "*/.git/*".
function deniedEditNames(agentFile: string): string[] {
    const names = new Set<string>();
    let inEditBlock = false;
    for (const rawLine of agentFile.split("\n")) {
        const line = rawLine.trimEnd();
        if (line === "  edit:") {
            inEditBlock = true;
            continue;
        }
        if (!inEditBlock) {
            continue;
        }
        // The rules sit four spaces in. The next key of "permission" ends the block.
        if (!line.startsWith("    ")) {
            break;
        }
        const rule = /^\s+"([^"]+)": deny$/.exec(line);
        if (rule === null) {
            continue;
        }
        let name = rule[1] ?? "";
        if (name.startsWith("*/")) {
            name = name.slice("*/".length);
        }
        if (name.endsWith("/*")) {
            name = name.slice(0, -"/*".length);
        }
        names.add(name);
    }
    return [...names].sort();
}

function stringsOfPluginList(pluginFile: string, listName: string): string[] {
    const list = new RegExp(`const ${listName} = \\[([^\\]]*)\\]`).exec(pluginFile);
    if (list === null) {
        throw new Error(`found no ${listName} list in protect-files.ts`);
    }
    const strings: string[] = [];
    for (const match of (list[1] ?? "").matchAll(/"([^"]+)"/g)) {
        strings.push(match[1] ?? "");
    }
    return strings;
}

// The names the plugin refuses, with each prefix and suffix written as the edit rule writes it:
// "lefthook*" and "*.code-workspace".
function protectedNamesOfPlugin(pluginFile: string): string[] {
    const names = stringsOfPluginList(pluginFile, "protectedNames");
    for (const prefix of stringsOfPluginList(pluginFile, "protectedPrefixes")) {
        names.push(`${prefix}*`);
    }
    for (const suffix of stringsOfPluginList(pluginFile, "protectedSuffixes")) {
        names.push(`*${suffix}`);
    }
    return names.sort();
}

// The edit rules in build.md compare with the letter case, the plugin refuses the same names in any
// case and through a symbolic link. A name in only one of them leaves a gap.
test("build.md denies edits to the same names that protect-files.ts refuses", () => {
    const deniedNames = deniedEditNames(embeddedFile("opencode/config/agents/build.md"));
    const pluginNames = protectedNamesOfPlugin(embeddedFile("opencode/config/plugins/protect-files.ts"));
    expect(deniedNames.length).toBeGreaterThan(0);
    expect(deniedNames).toEqual(pluginNames);
});

test("writeEmbeddedFiles creates nested folders", () => {
    writeEmbeddedFiles([{ path: "a/b/c.txt", content: "x" }], tempDir);
    expect(fs.readFileSync(path.join(tempDir, "a/b/c.txt"), "utf8")).toBe("x");
});

test("writeEmbeddedFiles overwrites an existing file", () => {
    writeEmbeddedFiles([{ path: "a.txt", content: "old" }], tempDir);
    writeEmbeddedFiles([{ path: "a.txt", content: "new" }], tempDir);
    expect(fs.readFileSync(path.join(tempDir, "a.txt"), "utf8")).toBe("new");
});

test("filesDir sits in the data folder under the tool version", () => {
    expect(filesDir(linuxHost)).toBe(`/home/ann/.local/share/local-llm/files/${TOOL_VERSION}`);
});
