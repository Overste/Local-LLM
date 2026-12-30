import { expect, test } from "bun:test";
import {
    createPathRewriter,
    projectOutsideError,
    rewriteLine,
    rewritePaths,
    toContainerPath,
    toWindowsPath,
    withoutHostCapabilities,
} from "../../opencode/acp-path-rewrite.ts";

const dirs = { linuxProjectsDir: "/projects", windowsProjectsDir: "C:\\Users\\Jan de Vries\\Projecten" };
// On Linux and macOS the container has the projects folder at the same path as the host.
const sameDirs = { linuxProjectsDir: "/home/ann/Projects", windowsProjectsDir: "/home/ann/Projects" };

test("a Windows path with backslashes, forward slashes or another case maps to the container", () => {
    expect(toContainerPath("C:\\Users\\Jan de Vries\\Projecten\\app", dirs)).toBe("/projects/app");
    expect(toContainerPath("C:/Users/Jan de Vries/Projecten/app", dirs)).toBe("/projects/app");
    expect(toContainerPath("c:\\users\\jan de vries\\projecten\\app", dirs)).toBe("/projects/app");
});

test("a container path maps back to a Windows path", () => {
    expect(toWindowsPath("/projects/app", dirs)).toBe("C:\\Users\\Jan de Vries\\Projecten\\app");
});

test("a file URI with a space maps both ways", () => {
    const windowsUri = "file:///C:/Users/Jan%20de%20Vries/Projecten/app/a.ts";
    expect(toContainerPath(windowsUri, dirs)).toBe("file:///projects/app/a.ts");
    expect(toWindowsPath("file:///projects/app/a.ts", dirs)).toBe(windowsUri);
});

test("a sibling folder is left alone", () => {
    expect(toContainerPath("C:\\Users\\Jan de Vries\\Projecten-oud\\x", dirs)).toBe(
        "C:\\Users\\Jan de Vries\\Projecten-oud\\x",
    );
});

test("only path fields are rewritten", () => {
    const line = JSON.stringify({
        params: { cwd: "C:\\Users\\Jan de Vries\\Projecten\\app", text: "C:\\Users\\Jan de Vries\\Projecten\\app" },
    });
    const rewritten = JSON.parse(
        rewriteLine(line, (message) => rewritePaths(message, (text) => toContainerPath(text, dirs))),
    );
    expect(rewritten.params.cwd).toBe("/projects/app");
    expect(rewritten.params.text).toBe("C:\\Users\\Jan de Vries\\Projecten\\app");
});

test("with the same folder on both sides, no path changes in either direction", () => {
    const paths = [
        "/home/ann/Projects/app/src/a.ts",
        "/home/ann/projects/app",
        "/home/ann/Projects/a\\b.txt",
        "file:///home/ann/Projects/app/a.ts",
    ];
    for (const path of paths) {
        expect(toContainerPath(path, sameDirs)).toBe(path);
        expect(toWindowsPath(path, sameDirs)).toBe(path);
    }

    const message = { method: "session/new", params: { cwd: "/home/ann/Projects/app", additionalDirectories: ["/home/ann/Projects/lib"] } };
    const line = JSON.stringify(message);
    const toAgent = rewriteLine(line, (parsed) => rewritePaths(parsed, (text) => toContainerPath(text, sameDirs)));
    const toEditor = rewriteLine(line, (parsed) => rewritePaths(parsed, (text) => toWindowsPath(text, sameDirs)));
    expect(toAgent).toBe(line);
    expect(toEditor).toBe(line);
});

const initializeRequest = {
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: {
        protocolVersion: 1,
        clientCapabilities: {
            fs: { readTextFile: true, writeTextFile: true },
            terminal: true,
            _meta: { "zed.dev/terminal-output": true },
        },
        clientInfo: { name: "zed", version: "0.200.0" },
    },
};

test("the editor's initialize request loses the fs, terminal and _meta capabilities", () => {
    const result = withoutHostCapabilities(initializeRequest) as typeof initializeRequest;
    expect("fs" in result.params.clientCapabilities).toBe(false);
    expect("terminal" in result.params.clientCapabilities).toBe(false);
    expect("_meta" in result.params.clientCapabilities).toBe(false);
});

test("the other fields of the initialize request are kept", () => {
    expect(withoutHostCapabilities(initializeRequest)).toEqual({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
            protocolVersion: 1,
            clientCapabilities: {},
            clientInfo: { name: "zed", version: "0.200.0" },
        },
    });
    // The message it was given stays as it was.
    expect(initializeRequest.params.clientCapabilities.terminal).toBe(true);
});

test("an initialize request without clientCapabilities is unchanged", () => {
    const request = { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: 1 } };
    expect(withoutHostCapabilities(request)).toEqual({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: 1 } });
});

test("a message other than initialize is unchanged", () => {
    const request = {
        jsonrpc: "2.0",
        id: 1,
        method: "session/new",
        params: { cwd: "/projects/app", clientCapabilities: { fs: { readTextFile: true }, terminal: true } },
    };
    expect(withoutHostCapabilities(request)).toEqual({
        jsonrpc: "2.0",
        id: 1,
        method: "session/new",
        params: { cwd: "/projects/app", clientCapabilities: { fs: { readTextFile: true }, terminal: true } },
    });
    expect(withoutHostCapabilities("not an object")).toBe("not an object");
});

// Under WSL the projects folder has a Linux name and a Windows name.
const wslDirs = { linuxProjectsDir: "/mnt/e/projects", windowsProjectsDir: "E:\\projects" };
const wslHomeDirs = {
    linuxProjectsDir: "/home/ann/projects",
    windowsProjectsDir: "\\\\wsl.localhost\\Ubuntu\\home\\ann\\projects",
};

test("under WSL an editor that sends Windows paths gets Windows paths back", () => {
    const rewriter = createPathRewriter(wslDirs, true);
    expect(rewriter.toAgent({ params: { cwd: "e:\\projects\\app" } })).toEqual({ params: { cwd: "/mnt/e/projects/app" } });
    expect(rewriter.toEditor({ path: "/mnt/e/projects/app/a.ts" })).toEqual({ path: "E:\\projects\\app\\a.ts" });
});

test("under WSL an editor that sends Linux paths gets Linux paths back", () => {
    const rewriter = createPathRewriter(wslDirs, true);
    const request = { params: { cwd: "/mnt/e/projects/app" } };
    const update = { path: "/mnt/e/projects/app/a.ts" };
    expect(rewriter.toAgent(request)).toEqual(request);
    expect(rewriter.toEditor(update)).toEqual(update);
});

test("a project in the files of WSL maps both ways", () => {
    const rewriter = createPathRewriter(wslHomeDirs, true);
    const editorMessage = {
        cwd: "\\\\wsl.localhost\\Ubuntu\\home\\ann\\projects\\app",
        uri: "file://wsl.localhost/Ubuntu/home/ann/projects/app/a.ts",
    };
    const agentMessage = { cwd: "/home/ann/projects/app", uri: "file:///home/ann/projects/app/a.ts" };
    expect(rewriter.toAgent(editorMessage)).toEqual(agentMessage);
    expect(rewriter.toEditor(agentMessage)).toEqual(editorMessage);
});

test("on Windows the editor gets Windows paths before it has sent one", () => {
    const rewriter = createPathRewriter(dirs, false);
    expect(rewriter.toEditor({ cwd: "/projects/app" })).toEqual({ cwd: "C:\\Users\\Jan de Vries\\Projecten\\app" });
});

test("the two Windows names of the files of WSL both work, and the answer has the name that the editor used", () => {
    const otherName = "\\\\wsl$\\Ubuntu\\home\\ann\\projects";
    const pairs = [
        { fromWslpath: wslHomeDirs.windowsProjectsDir, fromEditor: otherName },
        { fromWslpath: otherName, fromEditor: wslHomeDirs.windowsProjectsDir },
    ];
    for (const { fromWslpath, fromEditor } of pairs) {
        const rewriter = createPathRewriter({ ...wslHomeDirs, windowsProjectsDir: fromWslpath }, true);
        const editorMessage = { cwd: `${fromEditor}\\app` };
        const agentMessage = { cwd: "/home/ann/projects/app" };
        expect(rewriter.toAgent(editorMessage)).toEqual(agentMessage);
        expect(rewriter.toEditor(agentMessage)).toEqual(editorMessage);
    }
});

function openProject(cwd: string, method: string = "session/new"): unknown {
    return { jsonrpc: "2.0", id: 7, method, params: { cwd, mcpServers: [] } };
}

test("a project in the projects folder may open, and so may the folder itself", () => {
    expect(projectOutsideError(openProject("/mnt/e/projects/app"), wslDirs)).toBeNull();
    expect(projectOutsideError(openProject("/mnt/e/projects"), wslDirs)).toBeNull();
});

test("a project outside the projects folder gets an error that names the folder", () => {
    for (const folder of ["D:\\other\\app", "/mnt/e/projects-old/app", "/mnt/e/projects/../secret"]) {
        const reply = projectOutsideError(openProject(folder), wslDirs) as { id: number; error: { code: number; message: string } };
        expect(reply.id).toBe(7);
        expect(reply.error.code).toBe(-32602);
        expect(reply.error.message).toContain(folder);
        expect(reply.error.message).toContain("E:\\projects (in WSL: /mnt/e/projects)");
    }
    const onWindows = projectOutsideError(openProject("D:\\app", "session/load"), dirs) as { error: { message: string } };
    expect(onWindows.error.message).toContain(`the projects in ${dirs.windowsProjectsDir}. `);
});

test("only a request that opens a project is refused", () => {
    expect(projectOutsideError(openProject("/elsewhere", "session/list"), wslDirs)).toBeNull();
    expect(projectOutsideError({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, wslDirs)).toBeNull();
    expect(projectOutsideError({ jsonrpc: "2.0", id: 1, result: {} }, wslDirs)).toBeNull();
});
