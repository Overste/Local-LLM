import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { currentHost } from "../src/host.ts";
import { checkProjectsDir, isInside, resolveRealPath, suggestedProjectsDir } from "../src/projects-dir.ts";
import type { ProjectsDirContext } from "../src/projects-dir.ts";
import { linuxHost, macHost, windowsHost } from "./hosts.ts";

const linuxContext: ProjectsDirContext = {
    host: linuxHost,
    toolPaths: ["/home/ann/.config/local-llm", "/home/ann/.local/share/local-llm", "/home/ann/bin/local-llm"],
};
const macContext: ProjectsDirContext = {
    host: macHost,
    toolPaths: ["/Users/ann/Library/Application Support/local-llm"],
};
const windowsContext: ProjectsDirContext = {
    host: windowsHost,
    toolPaths: ["C:\\Users\\ann\\AppData\\Roaming\\local-llm", "D:\\tools\\local-llm.exe"],
};

const allowed: Array<[string, ProjectsDirContext]> = [
    ["/home/ann/Projects", linuxContext],
    ["/home/ann/code/work", linuxContext],
    ["/mnt/data/projects", linuxContext],
    ["/mnt/e/projects", linuxContext],
    ["/Users/ann/Projects", macContext],
    ["/Volumes/Data/projects", macContext],
    ["E:\\projects", windowsContext],
    ["e:/projects/", windowsContext],
    ["C:\\Users\\ann\\Projects", windowsContext],
];
const refused: Array<[string, ProjectsDirContext]> = [
    ["/home/ann", linuxContext], ["/home", linuxContext], ["/", linuxContext],
    ["/home/ann/.ssh", linuxContext], ["/home/ann/.config/x", linuxContext],
    ["/var/run", linuxContext], ["/run/user/1000/x", linuxContext], ["/usr/local/src", linuxContext],
    ["/home/ann/bin", linuxContext],
    ["/mnt", linuxContext], ["/mnt/c", linuxContext], ["/mnt/C/Users/ann", linuxContext],
    ["/mnt/c/Windows/Temp", linuxContext], ["/mnt/c/Users/ann/AppData/Roaming/x", linuxContext],
    ["/Users/ann", macContext], ["/Users", macContext], ["/users/ann/.ssh", macContext],
    ["/Users/ann/Library/Mobile Documents/x", macContext], ["/opt/homebrew/x", macContext],
    ["C:\\", windowsContext], ["E:\\", windowsContext], ["C:\\Users", windowsContext],
    ["C:\\Users\\bob", windowsContext], ["c:/users/ann", windowsContext],
    ["C:\\Users\\ann\\.ssh", windowsContext], ["c:\\users\\ann\\appdata\\roaming\\x", windowsContext],
    ["C:\\Windows\\Temp\\x", windowsContext], ["C:\\ProgramData\\x", windowsContext],
    ["C:\\Program Files\\x", windowsContext], ["D:\\tools", windowsContext],
    ["\\\\server\\share\\projects", windowsContext],
];

test.each(allowed)("%s is allowed", (folder, context) => {
    expect(checkProjectsDir(folder, context)).toEqual([]);
});
test.each(refused)("%s is refused", (folder, context) => {
    expect(checkProjectsDir(folder, context).length).toBeGreaterThan(0);
});
test("the reason names the protected folder", () => {
    expect(checkProjectsDir("/home/ann/.ssh/keys", linuxContext))
        .toContain("lies in a hidden folder of your home folder: /home/ann/.ssh");
});
test("a folder that breaks several rules gets every reason", () => {
    const reasons = checkProjectsDir("C:\\Users\\ann", windowsContext);
    expect(reasons).toContain("is your home folder: C:\\Users\\ann");
    expect(reasons).toContain("is a Windows user folder or the Users folder: C:\\Users\\ann");
});
test("a sibling with a longer name is not inside", () => {
    expect(isInside("E:\\projects-old", "E:\\projects", windowsHost)).toBe(false);
    expect(isInside("e:\\Projects\\app", "E:\\projects", windowsHost)).toBe(true);
});
test.skipIf(process.platform === "win32")("resolveRealPath follows a symlink in an existing part", () => {
    const tmp = mkdtempSync(join(tmpdir(), "projects-dir-"));
    const realTmp = realpathSync(tmp);
    mkdirSync(join(tmp, "real"));
    symlinkSync(join(tmp, "real"), join(tmp, "link"));
    expect(resolveRealPath(`${tmp}/link/sub/new`, currentHost())).toBe(`${realTmp}/real/sub/new`);
    expect(resolveRealPath(`${tmp}/real/../real/x`, currentHost())).toBe(`${realTmp}/real/x`);
});
test("system folders that hold a socket folder are refused, other folders in /tmp are not", () => {
    expect(checkProjectsDir("/tmp", linuxContext).length).toBeGreaterThan(0);
    expect(checkProjectsDir("/tmp/work", linuxContext)).toEqual([]);
    expect(checkProjectsDir("/mnt/wslg", linuxContext).length).toBeGreaterThan(0);
});
test("a folder that holds XDG_RUNTIME_DIR is refused", () => {
    const host = { ...linuxHost, env: { XDG_RUNTIME_DIR: "/tmp/runtime-ann" } };
    const reasons = checkProjectsDir("/tmp", { host, toolPaths: [] });
    expect(reasons).toContain("holds a system folder: /tmp/runtime-ann");
});
test("a home folder that is a link is protected by its real path", () => {
    const tmp = mkdtempSync(join(tmpdir(), "projects-dir-"));
    try {
        const realHome = join(tmp, "realhome");
        const homeLink = join(tmp, "homelink");
        mkdirSync(realHome);
        const linkType = process.platform === "win32" ? "junction" : "dir";
        symlinkSync(realHome, homeLink, linkType);
        const host = { ...currentHost(), homeDir: homeLink, env: {} };
        const context: ProjectsDirContext = { host, toolPaths: [] };

        const sshReasons = checkProjectsDir(resolveRealPath(join(homeLink, ".ssh"), host), context);
        expect(sshReasons.some((reason) => reason.startsWith("lies in a hidden folder of your home folder"))).toBe(true);
        const homeReasons = checkProjectsDir(resolveRealPath(homeLink, host), context);
        expect(homeReasons.some((reason) => reason.startsWith("is your home folder"))).toBe(true);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
});
test.skipIf(process.platform === "win32")("resolveRealPath follows a dangling link to its target", () => {
    const tmp = mkdtempSync(join(tmpdir(), "projects-dir-"));
    try {
        const missingTarget = "/etc/projects-dir-test-missing";
        symlinkSync(missingTarget, join(tmp, "dangling"));
        const host = currentHost();
        const resolved = resolveRealPath(join(tmp, "dangling", "sub"), host);
        expect(resolved).toBe(join(realpathSync("/etc"), "projects-dir-test-missing", "sub"));
        expect(checkProjectsDir(resolved, { host, toolPaths: [] }).length).toBeGreaterThan(0);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
});
test.skipIf(process.platform === "win32")("resolveRealPath stops at a link loop", () => {
    const tmp = mkdtempSync(join(tmpdir(), "projects-dir-"));
    try {
        symlinkSync(join(tmp, "b"), join(tmp, "a"));
        symlinkSync(join(tmp, "a"), join(tmp, "b"));
        expect(() => resolveRealPath(join(tmp, "a", "x"), currentHost())).toThrow();
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
});
// Fedora Silverblue, Kinoite, Bazzite, Bluefin and Aurora keep home in /var/home.
const fedoraAtomicContext: ProjectsDirContext = {
    host: { os: "linux", homeDir: "/var/home/ann", env: { XDG_RUNTIME_DIR: "/run/user/1000" } },
    toolPaths: ["/var/home/ann/.config/local-llm", "/var/home/ann/.local/share/local-llm"],
};
test("on Fedora Atomic a folder in home is allowed, although home lies in /var", () => {
    expect(checkProjectsDir("/var/home/ann/Projects", fedoraAtomicContext)).toEqual([]);
});
test("on Fedora Atomic the home rules still apply", () => {
    expect(checkProjectsDir("/var/home/ann", fedoraAtomicContext)).toContain("is your home folder: /var/home/ann");
    expect(checkProjectsDir("/var/home/ann/.config", fedoraAtomicContext))
        .toContain("lies in a hidden folder of your home folder: /var/home/ann/.config");
    expect(checkProjectsDir("/var/home", fedoraAtomicContext).length).toBeGreaterThan(0);
});
test("on Fedora Atomic a system folder outside home is still refused", () => {
    expect(checkProjectsDir("/var/lib/x", fedoraAtomicContext)).toContain("lies in a system folder: /var");
});

// PowerShell runs the profile in these folders at each start, on the host.
test("a folder that is or holds a PowerShell profile folder is refused", () => {
    expect(checkProjectsDir("C:\\Users\\ann\\Documents", windowsContext))
        .toContain("holds a PowerShell profile folder: C:\\Users\\ann\\Documents\\WindowsPowerShell");
    expect(checkProjectsDir("C:\\Users\\ann\\Documents\\PowerShell", windowsContext))
        .toContain("lies in a PowerShell profile folder: C:\\Users\\ann\\Documents\\PowerShell");
    expect(checkProjectsDir("c:\\users\\ann\\documents\\windowspowershell", windowsContext).length).toBeGreaterThan(0);
    expect(checkProjectsDir("C:\\Users\\ann\\Documents\\Projects", windowsContext)).toEqual([]);
});
test("a OneDrive folder that holds the moved Documents folder is refused", () => {
    const host = { ...windowsHost, env: { ...windowsHost.env, OneDrive: "C:\\Users\\ann\\OneDrive" } };
    const context: ProjectsDirContext = { host, toolPaths: [] };
    expect(checkProjectsDir("C:\\Users\\ann\\OneDrive", context))
        .toContain("holds a PowerShell profile folder: C:\\Users\\ann\\OneDrive\\Documents\\WindowsPowerShell");
    expect(checkProjectsDir("C:\\Users\\ann\\OneDrive\\Documents", context).length).toBeGreaterThan(0);
    expect(checkProjectsDir("C:\\Users\\ann\\OneDrive\\Projects", context)).toEqual([]);
});

test("resolveRealPath only normalises a path of another operating system", () => {
    const foreignHost = process.platform === "win32" ? linuxHost : windowsHost;
    const target = process.platform === "win32" ? "/home/ann/a/../b" : "E:\\projects\\a\\..\\b";
    const expected = process.platform === "win32" ? "/home/ann/b" : "E:\\projects\\b";
    expect(resolveRealPath(target, foreignHost)).toBe(expected);
});

test("setup suggests ~/Projects when it may be the projects folder", () => {
    expect(suggestedProjectsDir(linuxContext, null)).toBe("/home/ann/Projects");
});
test("setup suggests another folder when ~/Projects holds the tool, such as a clone it runs from", () => {
    const context: ProjectsDirContext = { host: linuxHost, toolPaths: ["/home/ann/Projects/Local-LLM"] };
    expect(suggestedProjectsDir(context, null)).toBe("/home/ann/llm-projects");
});
test("setup suggests projects/ in the folder LOCAL_LLM_HOME names, next to the config and the clone", () => {
    const host = { ...linuxHost, env: { ...linuxHost.env, LOCAL_LLM_HOME: "/mnt/e/tool" } };
    const toolPaths = ["/mnt/e/tool/config/local-llm", "/mnt/e/tool/data/local-llm", "/mnt/e/tool/repo"];
    expect(suggestedProjectsDir({ host, toolPaths }, null)).toBe("/mnt/e/tool/projects");
    expect(checkProjectsDir("/mnt/e/tool", { host, toolPaths }).length).toBeGreaterThan(0);
});
test("the suggestion after a refusal is never the refused folder", () => {
    expect(suggestedProjectsDir(windowsContext, "c:\\users\\ann\\projects")).toBe("C:\\Users\\ann\\llm-projects");
});
