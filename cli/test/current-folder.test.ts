import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const modulePath = path.resolve(import.meta.dir, "..", "src", "current-folder.ts");

// Windows does not let a folder go while a terminal is in it.
const testOnUnix = test.skipIf(process.platform === "win32");

let tempDir = "";

beforeEach(() => {
    tempDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "current-folder-test-")));
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

// Goes to <tempDir>/project in a shell, runs the shell commands there, and returns the folder that a
// program is in after the repair.
function folderAfterRepair(shellCommands: string): string {
    const projectDir = path.join(tempDir, "project");
    fs.mkdirSync(projectDir);
    const program = `
        const { repairCurrentFolder } = await import(${JSON.stringify(modulePath)});
        repairCurrentFolder();
        console.log(process.cwd());
    `;
    const script = `cd "$1" && ${shellCommands} && "$2" -e "$3"`;
    const result = spawnSync("bash", ["-c", script, "bash", projectDir, process.execPath, program], { encoding: "utf8" });
    expect(result.stderr).toBe("");
    return result.stdout.trim();
}

testOnUnix("a folder that Linux finds stays the current folder", () => {
    expect(folderAfterRepair("true")).toBe(path.join(tempDir, "project"));
});

testOnUnix("a folder that was removed and made again is found again", () => {
    expect(folderAfterRepair('rmdir "$1" && mkdir "$1"')).toBe(path.join(tempDir, "project"));
});

testOnUnix("without the folder, the home folder is the current one", () => {
    expect(folderAfterRepair('rmdir "$1"')).toBe(fs.realpathSync(os.homedir()));
});
