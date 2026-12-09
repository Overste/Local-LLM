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
