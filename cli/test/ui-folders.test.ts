import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { currentHost, type HostInfo } from "../src/host.ts";
import { listFolder } from "../src/ui/folders.ts";

let folder = "";
let host: HostInfo;

beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "local-llm-folders-"));
    host = { ...currentHost(), homeDir: folder };
    fs.mkdirSync(path.join(folder, "projects", "shop"), { recursive: true });
    fs.mkdirSync(path.join(folder, ".ssh"));
    fs.writeFileSync(path.join(folder, "rules.md"), "- one");
    fs.writeFileSync(path.join(folder, "photo.png"), "");
});

afterEach(() => {
    fs.rmSync(folder, { recursive: true });
});

test("a folder shows its folders and the files that can hold rules, but nothing hidden", () => {
    expect(listFolder(host, folder)).toEqual({
        path: folder,
        parent: path.dirname(folder),
        folders: [{ name: "projects", path: path.join(folder, "projects") }],
        files: [{ name: "rules.md", path: path.join(folder, "rules.md") }],
    });
});

test("choosing starts at home, or at the nearest folder that exists", () => {
    expect(listFolder(host, null).path).toBe(folder);
    expect(listFolder(host, "shop").path).toBe(folder);
    expect(listFolder(host, path.join(folder, "projects", "gone", "too")).path).toBe(path.join(folder, "projects"));
    expect(listFolder(host, path.join(folder, "rules.md")).path).toBe(folder);
});

test("the top has nothing above it, except the drives of Windows", () => {
    const top = path.parse(folder).root;
    expect(listFolder(host, top).parent).toBe(host.os === "win32" ? "" : null);
    if (host.os === "win32") {
        expect(listFolder(host, "").folders.map((drive) => drive.path)).toContain(top.toUpperCase());
    }
});
