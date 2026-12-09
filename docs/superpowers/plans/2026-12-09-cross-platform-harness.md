# Cross-platform harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the bash scripts with one TypeScript program, compiled to one executable per OS, that sets up and runs the safe OpenCode harness against the user's own model server on Windows, macOS and Linux, for Zed, JetBrains, Neovim and the terminal.

**Architecture:** A Bun-compiled CLI (`cli/`) carries the container files (compose file, Dockerfiles, agents, plugins, nginx config) as an embedded module, writes them to a data folder, and drives `docker compose`. OpenCode runs in a container on an internal network; it reaches only `ollama-proxy`, which forwards two endpoints through a unix socket to a small `relay` container, which forwards to the model server on the host (or to the SSH tunnel's port on the host).

**Tech Stack:** TypeScript (strict), Bun (runtime, test runner, `bun build --compile`), `typescript@7.0.2` for type checks, Docker Compose, nginx, Alpine with `socat` and `openssh-client`.

**Spec:** `docs/superpowers/specs/2026-12-09-cross-platform-harness-design.md`

**Refinement of the spec (Claude's call, see Task 7):** the spec has `ollama-proxy` as the only container with a route out. Here the proxy stays on the internal network only, and a separate `relay` container reaches the host. The relay listens only on a unix socket in a named volume shared with the proxy, so OpenCode still cannot reach it. On rootful Linux the relay uses the host network, so the user's Ollama can keep listening on `127.0.0.1` and nothing is exposed to the network.

## Global Constraints

- **Never run `git commit` or `git push`.** Each task ends with a proposed commit message (English, no `Co-authored-by` line). Thomas commits.
- **Ask Thomas before running `bun install`** (the repo is a local copy on `E:`). Bun, `@types/bun` and `typescript@7.0.2` are the only new dependencies; add no other package. `socat` is an Alpine package inside the relay image.
- 4-space indentation in TypeScript. No `any`: use `unknown` with a check. Explicit return types on exported functions. `interface` for object shapes, `type` for unions. Descriptive names, early returns, no nested ternaries or chained one-liners. Comments only for the why.
- Error messages say what failed, with the values involved, and the command or action that fixes it: throw `HarnessError(what, fix)` (Task 1).
- All CLI messages go to **stderr**. Stdout carries only machine output (`config`) and the container's own output, so `acp` keeps stdout clean for ACP.
- Every host path goes through the `HostInfo`-aware helpers (`pathFor(host)` gives `path.win32` or `path.posix`), so Windows and macOS rules run as unit tests on any OS.
- The tool name is a placeholder: use `TOOL_NAME` from `cli/src/constants.ts`, never the literal `local-llm` elsewhere in TypeScript.
- Pinned versions, from `config.env` and the Dockerfiles: OpenCode `2.3.0`, nginx `1.30.8-alpine`, Alpine `3.22`, TypeScript `7.0.2`.
- Container files keep LF line ends (`.gitattributes` already forces it).
- The seven safety guarantees of the spec hold after every task that someone could run.
- Before reporting a task done, run: `cd cli && bun run typecheck && bun run test`, and once `bin/eval.sh` changes, `shellcheck bin/eval.sh`.

## Review Focus

1. **Windows path spellings.** `E:/projects`, `e:\projects\`, `E:\Projects` must be treated as one folder by the folder rules and by the ACP path bridge. Tests: Task 2 (`checkProjectsDir` table), Task 9 (`toContainerPath` with forward slashes).
2. **Spaces and non-ASCII in paths**, such as `C:\Users\Jan de Vries\Projecten` or `/Users/zoë/Projects`. Compose gets them through env vars and long-syntax binds; the bridge encodes them in file URIs. Tests: Task 6 (`composeEnvironment`), Task 9 (bridge).
3. **Docker installed but not running, or Compose missing.** A clear message with the fix for this OS. Test: Task 6 (`detectDockerRuntime` with a fake runner).
4. **The model server is down or on another port** when `up` runs. The message names the URL, the server kind and the fix. Test: Task 8 (`unreachableEndpointError`).
5. **An editor starts `acp` before `setup` ever ran.** Nothing on stdout, exit code 1, and stderr says to run setup. Test: Task 9 (spawns the CLI with an empty config folder).

---

### Task 1: CLI scaffold, host info and errors

**Files:**
- Create: `cli/package.json`, `cli/tsconfig.json`, `cli/.bun-version`
- Create: `cli/src/constants.ts`, `cli/src/host.ts`, `cli/src/output.ts`, `cli/src/process-runner.ts`
- Create: `cli/test/hosts.ts` (shared test fixtures), `cli/test/host.test.ts`
- Modify: `.gitignore`

**Interfaces:**
- Produces:
  - `constants.ts`: `TOOL_NAME = "local-llm"`, `TOOL_VERSION = "0.1.0"`, `OPENCODE_VERSION = "2.3.0"`, `NGINX_IMAGE_TAG = "1.30.8-alpine"`, `DEFAULT_OLLAMA_PORT = 11434`, `DEFAULT_OPENAI_COMPATIBLE_PORT = 1234`, `DEFAULT_CONTEXT_TOKENS = 32768`, `CONTAINER_PROJECTS_DIR_ON_WINDOWS = "/projects"`, `CONFIG_OVERRIDE_VARIABLE = "LOCAL_LLM_CONFIG_OVERRIDE"`.
  - `host.ts`: `type OperatingSystem = "linux" | "darwin" | "win32"`; `interface HostInfo { os: OperatingSystem; homeDir: string; env: Record<string, string | undefined> }`; `currentHost(): HostInfo`; `pathFor(host: HostInfo): path.PlatformPath`; `ignoresCase(host: HostInfo): boolean` (true on `win32` and `darwin`); `configDir(host: HostInfo): string`; `dataDir(host: HostInfo): string`.
  - `output.ts`: `class HarnessError extends Error { readonly what: string; readonly fix: string | null }` with `constructor(what: string, fix?: string)`; `info(message: string): void` (stderr, prefixed `==> `); `formatError(error: HarnessError): string`.
  - `process-runner.ts`: `interface CommandResult { status: number; stdout: string; stderr: string }`; `interface RunOptions { env?: Record<string, string>; input?: string; timeoutMs?: number; cwd?: string }`; `type CommandRunner = (command: string, args: string[], options?: RunOptions) => CommandResult`; `runCommand: CommandRunner`; `runInteractive(command: string, args: string[], env?: Record<string, string>): Promise<number>`.

- [ ] **Step 1: Ask Thomas to install Bun** (the version goes into `cli/.bun-version`) **and to approve `bun install`.** Wait for his yes.

- [ ] **Step 2: Create `cli/package.json` and `cli/tsconfig.json`**

`package.json`: `"private": true`, `"type": "module"`, devDependencies `@types/bun` (current) and `typescript` `7.0.2`, scripts:
`"generate": "bun scripts/generate-assets.ts"` (the script arrives in Task 5; until then make it `"generate": "echo no assets yet"`),
`"test": "bun run generate && bun test"`,
`"typecheck": "bun run generate && tsc --noEmit"`.

`tsconfig.json`: `strict`, `noEmit`, `module` and `moduleResolution` `"bundler"`, `target` `"ESNext"`, `types: ["bun"]`, `allowImportingTsExtensions: true`, `include: ["src", "test", "scripts", "../opencode/acp-path-rewrite.ts"]`.

`.gitignore`: add `cli/node_modules/`, `cli/src/generated/`, `cli/dist/`.

- [ ] **Step 3: Write the shared fixtures and the failing tests**

```ts
// cli/test/hosts.ts
import type { HostInfo } from "../src/host.ts";

export const linuxHost: HostInfo = { os: "linux", homeDir: "/home/ann", env: { XDG_RUNTIME_DIR: "/run/user/1000" } };
export const macHost: HostInfo = { os: "darwin", homeDir: "/Users/ann", env: {} };
export const windowsHost: HostInfo = {
    os: "win32",
    homeDir: "C:\\Users\\ann",
    env: {
        APPDATA: "C:\\Users\\ann\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\ann\\AppData\\Local",
        USERPROFILE: "C:\\Users\\ann",
        SystemRoot: "C:\\Windows",
        ProgramData: "C:\\ProgramData",
        ProgramFiles: "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
    },
};

// Runs action and returns the HarnessError it throws, so a test can check what and fix.
export function catchHarnessError(action: () => unknown): HarnessError {
    try {
        action();
    } catch (error) {
        if (error instanceof HarnessError) {
            return error;
        }
        throw error;
    }
    throw new Error("expected a HarnessError, but nothing was thrown");
}
```

```ts
// cli/test/host.test.ts
test("Linux folders follow the XDG defaults", () => {
    expect(configDir(linuxHost)).toBe("/home/ann/.config/local-llm");
    expect(dataDir(linuxHost)).toBe("/home/ann/.local/share/local-llm");
});
test("XDG variables win on Linux", () => {
    const host = { ...linuxHost, env: { XDG_CONFIG_HOME: "/x/config", XDG_DATA_HOME: "/x/data" } };
    expect(configDir(host)).toBe("/x/config/local-llm");
    expect(dataDir(host)).toBe("/x/data/local-llm");
});
test("macOS uses Application Support", () => {
    expect(configDir(macHost)).toBe("/Users/ann/Library/Application Support/local-llm");
    expect(dataDir(macHost)).toBe("/Users/ann/Library/Application Support/local-llm/data");
});
test("Windows uses APPDATA and LOCALAPPDATA", () => {
    expect(configDir(windowsHost)).toBe("C:\\Users\\ann\\AppData\\Roaming\\local-llm");
    expect(dataDir(windowsHost)).toBe("C:\\Users\\ann\\AppData\\Local\\local-llm");
});
test("Windows falls back to the home folder without APPDATA", () => {
    const host = { ...windowsHost, env: {} };
    expect(configDir(host)).toBe("C:\\Users\\ann\\AppData\\Roaming\\local-llm");
});
test("formatError shows what failed and the fix", () => {
    expect(formatError(new HarnessError("Docker does not answer", "start Docker Desktop")))
        .toBe("error: Docker does not answer\n  fix: start Docker Desktop");
    expect(formatError(new HarnessError("no fix known"))).toBe("error: no fix known");
});
```

- [ ] **Step 4: Run them to see them fail**

Run: `cd cli && bun test test/host.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 5: Implement `constants.ts`, `host.ts`, `output.ts` and `process-runner.ts`**

`currentHost()` throws `HarnessError` for any other `process.platform`, naming it. `runCommand` uses `spawnSync` with `encoding: "utf8"`; a program that cannot start gives `status: 127` and `stderr` holding the spawn error. `runInteractive` uses `spawn` with `stdio: "inherit"` and resolves with the exit code (1 when killed by a signal).

- [ ] **Step 6: Run the tests and the type check**

Run: `cd cli && bun run typecheck && bun run test`
Expected: PASS, no type errors.

- [ ] **Step 7: Write the commit message for Thomas**

`Add the CLI scaffold with host folders and error output`

---

### Task 2: The projects-folder rules (guarantee 2)

**Files:**
- Create: `cli/src/projects-dir.ts`
- Test: `cli/test/projects-dir.test.ts`

**Interfaces:**
- Consumes: `HostInfo`, `pathFor`, `ignoresCase` (Task 1).
- Produces:
  - `interface ProjectsDirContext { host: HostInfo; toolPaths: string[] }`
  - `checkProjectsDir(projectsDir: string, context: ProjectsDirContext): string[]`: the reasons the folder is refused; empty means allowed. Input is absolute and already resolved; the function itself normalises separators, a trailing separator and, where `ignoresCase(host)`, case.
  - `isInside(child: string, parent: string, host: HostInfo): boolean`: true when equal or inside; `E:\projects-old` is not inside `E:\projects`.
  - `resolveRealPath(target: string, host: HostInfo): string`: absolute path with `..` removed and symlinks resolved for the longest part that exists (like `realpath -m`).

The rules, each giving its own reason:

1. Not the home folder, and not a folder that holds it (`/`, `/home`, `C:\Users`, `C:\`).
2. Not equal to, inside, or holding a **protected tree**:
   - a hidden folder directly in the home folder (first segment below home starts with `.`);
   - app data: `~/Library` on macOS; `%APPDATA%`, `%LOCALAPPDATA%` and `<home>\AppData` on Windows;
   - system folders. Linux: `/bin /boot /dev /etc /lib /lib32 /lib64 /libx32 /opt /proc /run /sbin /snap /sys /usr /var` and `$XDG_RUNTIME_DIR`. macOS: `/System /Library /Applications /bin /sbin /usr /etc /var /private /dev /opt /cores`. Windows: `%SystemRoot%`, `%ProgramData%`, `%ProgramFiles%`, `%ProgramFiles(x86)%` (defaults `C:\Windows`, `C:\ProgramData`, `C:\Program Files`, `C:\Program Files (x86)`);
   - each of `context.toolPaths`.
3. Windows: not a drive root, not `<drive>:\Users`, not `<drive>:\Users\<name>`; not a UNC path (`\\server\share\…`).
4. Linux under WSL, compared in lower case: not `/mnt`, `/mnt/<letter>`, `/mnt/<letter>/users` or `/mnt/<letter>/users/<name>`; and not in `/mnt/<letter>/(windows|program files|program files (x86)|programdata)` or `/mnt/<letter>/users/<name>/(appdata|.<anything>)`.

Allowed are, for example, `~/Projects`, `/mnt/data/projects`, `/Volumes/Data/projects`, `E:\projects`, `C:\Users\ann\Projects`.

- [ ] **Step 1: Write the failing tests**

```ts
const linuxContext = { host: linuxHost, toolPaths: ["/home/ann/.config/local-llm", "/home/ann/.local/share/local-llm", "/home/ann/bin/local-llm"] };
const macContext = { host: macHost, toolPaths: ["/Users/ann/Library/Application Support/local-llm"] };
const windowsContext = { host: windowsHost, toolPaths: ["C:\\Users\\ann\\AppData\\Roaming\\local-llm", "D:\\tools\\local-llm.exe"] };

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
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/projects-dir.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `projects-dir.ts`**

One reason text per rule, each ending in the folder concerned, for example `is your home folder: …`, `holds your home folder: …`, `lies in a hidden folder of your home folder: …`, `lies in a system folder: …`, `holds the tool's own files: …`, `is a drive root: …`, `is a Windows user folder or the Users folder: …`, `is a network path: …`.

- [ ] **Step 4: Run the tests**

Run: `cd cli && bun run test`
Expected: PASS.

- [ ] **Step 5: Write the commit message for Thomas**

`Check the projects folder against protected folders on each OS`

---

### Task 3: Network drives and the full folder validation

**Files:**
- Create: `cli/src/network-drive.ts`
- Test: `cli/test/network-drive.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 2 (`checkProjectsDir`, `resolveRealPath`, `ProjectsDirContext`).
- Produces:
  - `NETWORK_FILESYSTEM_TYPES = ["nfs", "nfs4", "cifs", "smb3", "smbfs", "afpfs", "webdav", "fuse.sshfs"]`
  - `parseFindmntFsType(output: string): string | null`: output of `findmnt -n -o FSTYPE --target <path>`.
  - `parseMacMountFsType(target: string, mountOutput: string): string | null`: from `/sbin/mount` output, the type of the mount with the longest mount point that holds `target`.
  - `parseWindowsDriveType(output: string): number | null`: output of the PowerShell query below; 4 means a network drive.
  - `detectNetworkDrive(target: string, host: HostInfo, runCommand: CommandRunner): string | null`: a description such as `network drive E:` or `cifs mount`, or null. When the query tool fails, null.
  - `validateProjectsDir(projectsDir: string, context: ProjectsDirContext, runCommand: CommandRunner): string`: resolves the path, applies `checkProjectsDir` and `detectNetworkDrive`, returns the resolved path; else throws `HarnessError` with all reasons in `what` and the fix `choose a plain folder on this computer, such as <home>/Projects; for a project on a network drive, use a local copy`.

Commands: Linux `findmnt -n -o FSTYPE --target <path>`; macOS `/sbin/mount`; Windows `powershell.exe -NoProfile -NonInteractive -Command "(Get-CimInstance Win32_LogicalDisk -Filter \"DeviceID='E:'\").DriveType"` with the drive letter of the path. A UNC path is already refused by Task 2.

- [ ] **Step 1: Write the failing tests**

```ts
const windowsContext = { host: windowsHost, toolPaths: [] };

test("findmnt output gives the type", () => {
    expect(parseFindmntFsType("cifs\n")).toBe("cifs");
    expect(parseFindmntFsType("")).toBeNull();
});
test("the longest mount point wins on macOS", () => {
    const mountOutput = [
        "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
        "//ann@nas/share on /Volumes/share (smbfs, nodev, nosuid, mounted by ann)",
    ].join("\n");
    expect(parseMacMountFsType("/Volumes/share/projects", mountOutput)).toBe("smbfs");
    expect(parseMacMountFsType("/Users/ann/Projects", mountOutput)).toBe("apfs");
});
test("Windows drive type 4 is a network drive", () => {
    expect(parseWindowsDriveType("4\r\n")).toBe(4);
    expect(parseWindowsDriveType("")).toBeNull();
});
test("detectNetworkDrive reports a mapped Windows drive", () => {
    const fakeRunner: CommandRunner = () => ({ status: 0, stdout: "4\r\n", stderr: "" });
    expect(detectNetworkDrive("S:\\projects", windowsHost, fakeRunner)).toBe("network drive S:");
});
test("validateProjectsDir lists every reason", () => {
    const localDisk: CommandRunner = () => ({ status: 0, stdout: "3\r\n", stderr: "" });
    expect(() => validateProjectsDir("C:\\Users\\ann", windowsContext, localDisk)).toThrow(/is your home folder/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/network-drive.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `network-drive.ts`**

- [ ] **Step 4: Run the tests**

Run: `cd cli && bun run test`
Expected: PASS.

- [ ] **Step 5: Write the commit message for Thomas**

`Refuse a projects folder on a network drive`

---

### Task 4: The config file

**Files:**
- Create: `cli/src/config.ts`
- Test: `cli/test/config.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `type ModelServerKind = "ollama" | "openai-compatible"`
  - `interface ModelSettings { serverKind: ModelServerKind; port: number; name: string; contextTokens: number; ollamaBase: string | null }`. `port` is the host port of the model server, or of the tunnel. `name` is the model OpenCode asks for. `ollamaBase`, Ollama only: the model `up` builds `name` from, with `contextTokens`.
  - `interface TunnelSettings { sshHost: string; sshKey: string; useAgent: boolean }`
  - `interface HarnessConfig { projectsDir: string; model: ModelSettings; tunnel: TunnelSettings | null; rulesFile: string | null; timeZone: string }`. `tunnel: null` means the model server runs on this machine.
  - `configFilePath(host: HostInfo): string`: `configDir(host)` + `config.json`.
  - `parseConfig(value: unknown, source: string, host: HostInfo): HarnessConfig`: validates. `port` is an integer from 1 to 65535. `contextTokens` is an integer of at least 2048. `name` is not empty. `projectsDir` is absolute for this host. `sshHost` matches `^[A-Za-z0-9_][A-Za-z0-9._@-]*$`. `useAgent` must be false on `win32`, with the fix `set tunnel.useAgent to false; the tunnel key that setup creates needs no agent`. Each error names `source` and the field.
  - `applyOverride(base: HarnessConfig, override: unknown, source: string, host: HostInfo): HarnessConfig`. The override may set `projectsDir`, `rulesFile`, `timeZone`, any subset of `model`, or `tunnel` as a whole. The result goes through `parseConfig` again.
  - `loadConfig(host: HostInfo): HarnessConfig`: reads the file, then applies the file named by `host.env[CONFIG_OVERRIDE_VARIABLE]`, if set. A missing file throws `HarnessError("no config at <path>", "run: local-llm setup")`; invalid JSON names the file and the parse error.
  - `saveConfig(host: HostInfo, config: HarnessConfig): string`: writes JSON with 4-space indent, creates the folder, returns the path.
  - `opencodeContextTokens(config: HarnessConfig): number`: `Math.floor(contextTokens * 3 / 4)`. OpenCode estimates tokens up to 25% too low for code.

- [ ] **Step 1: Write the failing tests**

```ts
const validConfig = {
    projectsDir: "/home/ann/Projects",
    model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 65536, ollamaBase: "qwen3.6:27b" },
    tunnel: null,
    rulesFile: null,
    timeZone: "Europe/Amsterdam",
};
test("a valid config parses unchanged", () => {
    expect(parseConfig(validConfig, "config.json", linuxHost)).toEqual(validConfig);
});
test("an invalid port names the source and the field", () => {
    const config = { ...validConfig, model: { ...validConfig.model, port: 70000 } };
    expect(() => parseConfig(config, "/x/config.json", linuxHost)).toThrow(/\/x\/config\.json.*model\.port/);
});
test("a relative projects folder is refused", () => {
    expect(() => parseConfig({ ...validConfig, projectsDir: "Projects" }, "config.json", linuxHost)).toThrow(/projectsDir/);
});
test("the SSH agent is refused on Windows", () => {
    const config = { ...validConfig, projectsDir: "E:\\projects", tunnel: { sshHost: "ann@gpu", sshKey: "C:\\Users\\ann\\.ssh\\id_ed25519", useAgent: true } };
    expect(() => parseConfig(config, "config.json", windowsHost)).toThrow(/useAgent/);
});
test("an override changes only the fields it names", () => {
    const base = parseConfig(validConfig, "config.json", linuxHost);
    const result = applyOverride(base, { model: { ollamaBase: "qwen3.8:27b" } }, "eval.json", linuxHost);
    expect(result.model.ollamaBase).toBe("qwen3.8:27b");
    expect(result.model.contextTokens).toBe(65536);
});
test("OpenCode gets three quarters of the context", () => {
    expect(opencodeContextTokens(parseConfig(validConfig, "config.json", linuxHost))).toBe(49152);
});
test("a missing config file says to run setup", () => {
    const host = { ...linuxHost, env: { XDG_CONFIG_HOME: emptyTempDir } };
    expect(() => loadConfig(host)).toThrow(/no config at/);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/config.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `config.ts`**

- [ ] **Step 4: Run the tests**

Run: `cd cli && bun run test`
Expected: PASS.

- [ ] **Step 5: Write the commit message for Thomas**

`Add the config file with validation and an override for eval`

---

### Task 5: Embedded container files and the OpenCode config

**Files:**
- Create: `cli/scripts/generate-assets.ts` (writes `cli/src/generated/assets.ts`, which git ignores)
- Create: `cli/src/assets.ts`, `cli/src/render.ts`
- Modify: `opencode/opencode.json.tmpl`, `cli/package.json` (the real `generate` script)
- Test: `cli/test/assets.test.ts`, `cli/test/render.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 4.
- Produces:
  - `assets.ts`: `interface EmbeddedFile { path: string; content: string }` (path relative to the repo root, with `/`); `filesDir(host: HostInfo): string` = `dataDir(host)/files/<TOOL_VERSION>`; `writeEmbeddedFiles(files: EmbeddedFile[], targetDir: string): void` (creates folders, overwrites).
  - `generated/assets.ts`: `export const EMBEDDED_FILES: EmbeddedFile[]`.
  - `render.ts`: `renderTemplate(template: string, values: Record<string, string>): string`, which replaces `${KEY}` for the given keys only and leaves every other `${…}`; `renderOpencodeConfig(template: string, config: HarnessConfig): string`.

The generator embeds, in this order: `compose.yaml`, `compose.agent.yaml`, `compose.ssh-config.yaml`, `ollama-proxy/nginx.conf`, `relay/Dockerfile`, `relay/entrypoint.sh`, `tunnel/Dockerfile`, `tunnel/entrypoint.sh`, `opencode/Dockerfile`, `opencode/php-lint`, `opencode/ts-lint`, `opencode/acp-path-bridge.ts`, `opencode/acp-path-rewrite.ts`, `opencode/opencode.json.tmpl`, and every file in `opencode/config/agents/` and `opencode/config/plugins/`. A listed file that is missing stops the generator with its path. The relay and rewrite files arrive in Tasks 7 and 9; until then leave them out of the list, and add them in those tasks.

`opencode/opencode.json.tmpl` keeps its shape and uses `${MODEL_NAME}` (the model key and `"model": "ollama/${MODEL_NAME}"`), `${MODEL_DISPLAY_NAME}` and `${OPENCODE_CTX}`. The provider key stays `ollama`, `enabled_providers` stays `["ollama"]` (guarantee 6), and `baseURL` stays `http://ollama:11434/v1`. The provider `name` becomes `Local model server`. `renderOpencodeConfig` escapes each value for a JSON string. `MODEL_DISPLAY_NAME` is `<name> (<ollamaBase>)`, or `<name>` without a base.

- [ ] **Step 1: Write the failing tests**

```ts
test("the generated list holds the compose file and the build agent", () => {
    const paths = EMBEDDED_FILES.map((file) => file.path);
    expect(paths).toContain("compose.yaml");
    expect(paths).toContain("opencode/config/agents/build.md");
});
test("writeEmbeddedFiles creates nested folders", () => {
    writeEmbeddedFiles([{ path: "a/b/c.txt", content: "x" }], tempDir);
    expect(readFileSync(join(tempDir, "a/b/c.txt"), "utf8")).toBe("x");
});
test("renderTemplate leaves unknown placeholders alone", () => {
    expect(renderTemplate("${A} ${B}", { A: "1" })).toBe("1 ${B}");
});
test("the OpenCode config is valid JSON with the model and the reduced context", () => {
    const template = readFileSync("../opencode/opencode.json.tmpl", "utf8");
    const rendered = JSON.parse(renderOpencodeConfig(template, configWithName('qwen"3:8b')));
    expect(rendered.model).toBe('ollama/qwen"3:8b');
    expect(rendered.enabled_providers).toEqual(["ollama"]);
    expect(rendered.provider.ollama.options.baseURL).toBe("http://ollama:11434/v1");
    expect(rendered.provider.ollama.models['qwen"3:8b'].limit.context).toBe(49152);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/assets.test.ts test/render.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the generator, `assets.ts`, `render.ts` and the template change**

- [ ] **Step 4: Run the tests and the type check**

Run: `cd cli && bun run typecheck && bun run test`
Expected: PASS.

- [ ] **Step 5: Write the commit message for Thomas**

`Embed the container files and render the OpenCode config from the CLI`

---

### Task 6: Docker runtime and the compose context

**Files:**
- Create: `cli/src/docker.ts`
- Modify: `cli/src/constants.ts` (add `ALPINE_IMAGE_TAG = "3.22"` and `NODE_IMAGE_TAG = "22-trixie-slim"`, next to `NGINX_IMAGE_TAG`)
- Test: `cli/test/docker.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 4, 5.
- Produces:
  - `type DockerRuntimeKind = "docker-desktop" | "docker-engine" | "other"`; `interface DockerRuntime { kind: DockerRuntimeKind; rootless: boolean; operatingSystem: string }`
  - `parseDockerInfo(json: string, host: HostInfo): DockerRuntime`: `OperatingSystem` equal to `Docker Desktop` gives `docker-desktop`. Any other value on Linux gives `docker-engine`; on Windows or macOS it gives `other`. `rootless` is true when a `SecurityOptions` entry holds `name=rootless`.
  - `detectDockerRuntime(host: HostInfo, runCommand: CommandRunner): DockerRuntime`: runs `docker info --format "{{json .}}"` and `docker compose version`. If `docker` is missing (127), the fix is the install page: Docker Desktop for Windows or macOS, Docker Engine for Linux. If Docker does not answer, the fix is `start Docker Desktop` on Windows and macOS, `sudo systemctl start docker` on Linux. If Compose is missing, the fix is `install the Docker Compose plugin`.
  - `interface RelaySettings { networkMode: "host" | "bridge"; target: string }`; `relaySettings(runtime: DockerRuntime, port: number): RelaySettings`. Rootful `docker-engine` gives `host` and `127.0.0.1:<port>`. Rootless `docker-engine` gives `bridge` and `10.0.2.2:<port>`. `docker-desktop` and `other` give `bridge` and `host.docker.internal:<port>`.
  - `interface UserIds { uid: number; gid: number }`; `containerUser(runtime: DockerRuntime, host: HostInfo, ids: UserIds | null): string`: rootless gives `0:0`, `win32` gives `1000:1000`, otherwise `<uid>:<gid>`.
  - `containerProjectsDir(projectsDir: string, host: HostInfo): string`: on `win32` `CONTAINER_PROJECTS_DIR_ON_WINDOWS`, else `projectsDir` itself.
  - `interface ComposeContext { host: HostInfo; config: HarnessConfig; projectsDir: string; runtime: DockerRuntime; filesDir: string; runDir: string; userIds: UserIds | null }` (`projectsDir` is the resolved host path)
  - `composeEnvironment(context: ComposeContext): Record<string, string>`: exactly these keys: `COMPOSE_PROJECT_NAME` (TOOL_NAME), `OPENCODE_VERSION`, `NGINX_IMAGE_TAG`, `ALPINE_IMAGE_TAG`, `NODE_IMAGE_TAG`, `MODEL_PORT`, `RELAY_NETWORK_MODE`, `RELAY_TARGET`, `PROJECTS_DIR_HOST`, `PROJECTS_DIR` (container path; the bridge reads this name), `WINDOWS_PROJECTS_DIR` (host path on `win32`, else empty), `CONTAINER_USER`, `TZ`, `RUN_DIR`, `SSH_HOST`, `TUNNEL_SSH_KEY`, `SSH_KNOWN_HOSTS` (`<home>/.ssh/known_hosts`), `SSH_CONFIG` (`<home>/.ssh/config`), `SSH_AUTH_SOCK` (only with `useAgent`). Tunnel keys are empty strings without a tunnel.
  - `composeFileArgs(context: ComposeContext, profiles: string[], sshConfigExists: boolean): string[]`: `--project-directory <filesDir> -f <filesDir>/compose.yaml`, plus `-f compose.agent.yaml` when `tunnel.useAgent`, plus `-f compose.ssh-config.yaml` when there is a tunnel and `sshConfigExists`, then `--profile <p>` for each profile.
  - `runCompose(context: ComposeContext, args: string[], runCommand: CommandRunner, options?: RunOptions): CommandResult` and `runComposeInteractive(context: ComposeContext, args: string[]): Promise<number>`: merge `process.env` with `composeEnvironment`.

- [ ] **Step 1: Write the failing tests**

```ts
test("Docker Desktop is recognised on every OS", () => {
    expect(parseDockerInfo('{"OperatingSystem":"Docker Desktop","SecurityOptions":[]}', windowsHost).kind).toBe("docker-desktop");
});
test("rootless Docker Engine on Linux", () => {
    const runtime = parseDockerInfo('{"OperatingSystem":"Ubuntu 24.04","SecurityOptions":["name=seccomp,profile=builtin","name=rootless"]}', linuxHost);
    expect(runtime).toEqual({ kind: "docker-engine", rootless: true, operatingSystem: "Ubuntu 24.04" });
});
test("OrbStack on macOS counts as other", () => {
    expect(parseDockerInfo('{"OperatingSystem":"OrbStack","SecurityOptions":[]}', macHost).kind).toBe("other");
});
test.each([
    [{ kind: "docker-engine", rootless: false }, { networkMode: "host", target: "127.0.0.1:11434" }],
    [{ kind: "docker-engine", rootless: true }, { networkMode: "bridge", target: "10.0.2.2:11434" }],
    [{ kind: "docker-desktop", rootless: false }, { networkMode: "bridge", target: "host.docker.internal:11434" }],
])("relay for %o", (runtime, expected) => {
    expect(relaySettings({ ...runtime, operatingSystem: "" } as DockerRuntime, 11434)).toEqual(expected);
});
test("container user per runtime", () => {
    expect(containerUser(engineRootless, linuxHost, { uid: 1000, gid: 1000 })).toBe("0:0");
    expect(containerUser(desktop, windowsHost, null)).toBe("1000:1000");
    expect(containerUser(desktop, macHost, { uid: 501, gid: 20 })).toBe("501:20");
});
test("Windows mounts the projects folder at /projects and keeps spaces", () => {
    const environment = composeEnvironment(windowsContext("C:\\Users\\Jan de Vries\\Projecten"));
    expect(environment.PROJECTS_DIR_HOST).toBe("C:\\Users\\Jan de Vries\\Projecten");
    expect(environment.PROJECTS_DIR).toBe("/projects");
    expect(environment.WINDOWS_PROJECTS_DIR).toBe("C:\\Users\\Jan de Vries\\Projecten");
});
test("Linux mounts the projects folder at the same path", () => {
    const environment = composeEnvironment(linuxContext("/home/zoë/Projects"));
    expect(environment.PROJECTS_DIR).toBe("/home/zoë/Projects");
    expect(environment.WINDOWS_PROJECTS_DIR).toBe("");
});
test("the image versions come from the constants", () => {
    const environment = composeEnvironment(linuxContext("/home/ann/Projects"));
    expect(environment.ALPINE_IMAGE_TAG).toBe("3.22");
    expect(environment.NODE_IMAGE_TAG).toBe("22-trixie-slim");
    expect(environment.NGINX_IMAGE_TAG).toBe("1.30.8-alpine");
    expect(environment.OPENCODE_VERSION).toBe("2.3.0");
});
test("Docker that does not answer gives the fix for this OS", () => {
    const notRunning: CommandRunner = () => ({ status: 1, stdout: "", stderr: "Cannot connect to the Docker daemon" });
    expect(catchHarnessError(() => detectDockerRuntime(macHost, notRunning)).fix).toBe("start Docker Desktop");
    expect(catchHarnessError(() => detectDockerRuntime(linuxHost, notRunning)).fix).toBe("sudo systemctl start docker");
});
test("a missing docker command points to the install page", () => {
    const missing: CommandRunner = () => ({ status: 127, stdout: "", stderr: "not found" });
    expect(catchHarnessError(() => detectDockerRuntime(windowsHost, missing)).fix).toContain("docs.docker.com");
});
```

Test helpers in this file: the runtimes `desktop` (`docker-desktop`, not rootless) and `engineRootless`. Also `windowsContext(projectsDir)` and `linuxContext(projectsDir)`, which build a `ComposeContext` for that host: a valid config, `filesDir` `/files`, `runDir` `/run-dir`, no tunnel and the `desktop` runtime.

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/docker.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `docker.ts`**

- [ ] **Step 4: Run the tests**

Run: `cd cli && bun run test`
Expected: PASS.

- [ ] **Step 5: Write the commit message for Thomas**

`Detect the Docker runtime and build the compose environment`

---

### Task 7: The containers: relay, proxy, tunnel and OpenCode

**Files:**
- Modify (rewrite): `compose.yaml`
- Create: `relay/Dockerfile`, `relay/entrypoint.sh`
- Modify: `tunnel/Dockerfile`, `tunnel/entrypoint.sh`, `opencode/Dockerfile`, `ollama-proxy/nginx.conf`, `compose.agent.yaml`, `compose.ssh-config.yaml`, `cli/scripts/generate-assets.ts` (add the relay files)

**Interfaces:**
- Consumes: the env keys of `composeEnvironment` (Task 6).
- Produces: compose profiles `harness` (services `relay`, `ollama-proxy`), `tunnel` (service `tunnel`) and `opencode` (service `opencode`); the volume `model-socket`, mounted at `/relay`, with the socket `/relay/model.sock`.

`compose.yaml`, in full:

```yaml
# Run through the local-llm CLI, which sets every variable below.

name: ${COMPOSE_PROJECT_NAME}

services:
  # A remote model: forwards to the model server over SSH. Also publishes it on
  # the host, so the editors' own AI features can use it.
  tunnel:
    profiles: [tunnel]
    build:
      context: ./tunnel
      args:
        ALPINE_IMAGE_TAG: ${ALPINE_IMAGE_TAG}
    restart: unless-stopped
    environment:
      SSH_HOST: ${SSH_HOST}
      REMOTE_PORT: ${MODEL_PORT}
    ports:
      - "127.0.0.1:${MODEL_PORT}:11434"
    volumes:
      - { type: bind, source: "${TUNNEL_SSH_KEY}", target: /host-ssh/key, read_only: true }
      - { type: bind, source: "${SSH_KNOWN_HOSTS}", target: /host-ssh/known_hosts, read_only: true }

  # Reaches the model server on the host, or the tunnel's port there. Listens
  # only on a unix socket in the model-socket volume: no network can reach it.
  relay:
    profiles: [harness]
    build:
      context: ./relay
      args:
        ALPINE_IMAGE_TAG: ${ALPINE_IMAGE_TAG}
    restart: unless-stopped
    network_mode: ${RELAY_NETWORK_MODE}
    environment:
      RELAY_TARGET: ${RELAY_TARGET}
    volumes:
      - model-socket:/relay

  # Answers as "ollama" to OpenCode, and passes on only the chat endpoint and
  # the model list, through the relay's socket. See ollama-proxy/nginx.conf.
  ollama-proxy:
    profiles: [harness]
    image: nginx:${NGINX_IMAGE_TAG}
    restart: unless-stopped
    volumes:
      - ./ollama-proxy/nginx.conf:/etc/nginx/conf.d/default.conf:ro
      - model-socket:/relay
    networks:
      models:
        aliases: [ollama]

  opencode:
    profiles: [opencode]
    build:
      context: ./opencode
      args:
        OPENCODE_VERSION: ${OPENCODE_VERSION}
        NODE_IMAGE_TAG: ${NODE_IMAGE_TAG}
    user: ${CONTAINER_USER}
    working_dir: ${PROJECTS_DIR}
    stdin_open: true
    tty: true
    # Only the internal network: OpenCode reaches ollama-proxy and nothing else.
    networks:
      - models
    environment:
      TZ: ${TZ}
      PROJECTS_DIR: ${PROJECTS_DIR}
      WINDOWS_PROJECTS_DIR: ${WINDOWS_PROJECTS_DIR}
    volumes:
      - { type: bind, source: "${PROJECTS_DIR_HOST}", target: "${PROJECTS_DIR}" }
      - { type: bind, source: "${RUN_DIR}/opencode.json", target: /home/opencode/.config/opencode/opencode.json, read_only: true }
      - { type: bind, source: "${RUN_DIR}/opencode-rules.md", target: /home/opencode/.config/opencode/AGENTS.md, read_only: true }
      - ./opencode/config/agents:/home/opencode/.config/opencode/agents:ro
      - ./opencode/config/plugins:/home/opencode/.config/opencode/plugins:ro
      - opencode-data:/home/opencode/.local

networks:
  # No route to the outside.
  models:
    internal: true

volumes:
  model-socket:
  opencode-data:
```

Keep the existing comments of the `opencode` service about OPENCODE_RULES, the mounted folders and OpenCode's own state, adjusted to the new names.

`tunnel/Dockerfile`: replace `FROM alpine:3.22` with `ARG ALPINE_IMAGE_TAG` and `FROM alpine:${ALPINE_IMAGE_TAG}`. Docker keeps the `apk add` layer of the first build, so only a changed tag brings the SSH client's security fixes. The relay uses the same tag, so both images share one Alpine version.

`opencode/Dockerfile`: replace `FROM node:22-trixie-slim` with `ARG NODE_IMAGE_TAG` and `FROM node:${NODE_IMAGE_TAG}`, under the existing Trixie comment, which now names the setting and says it must stay a `-trixie` tag (Trixie has PHP 8.4, which `php-lint` needs to parse PHP 8.3). The same reason applies: Docker keeps the `apt-get install` layer until the tag changes.

The tunnel, relay and opencode Dockerfiles each start with this parser directive, as the very first line, followed by the comment:

```dockerfile
# check=skip=InvalidDefaultArgInFrom
# <TAG> has no default here: the CLI sets it, in one place, and
# compose.yaml passes it on. The check skipped above asks for a default.
```

with `<TAG>` the file's own argument. Without it, `docker build --check` and every BuildKit build warn `InvalidDefaultArgInFrom`. Check: `docker build --check` on each of the three folders, with its `--build-arg`, reports no warnings.

`tunnel/entrypoint.sh`: add `-o IgnoreUnknown=UseKeychain` to the options of `exec ssh -N …`, with a comment: macOS writes `UseKeychain` into `~/.ssh/config`, and the Linux ssh in this image refuses the whole file on an option it does not know. Only that option, not a wildcard, so a typo in the user's config still fails loudly. Options given with `-o` are read before the config file, so this also covers the file's lines.

`relay/Dockerfile`: `ARG ALPINE_IMAGE_TAG`, `FROM alpine:${ALPINE_IMAGE_TAG}`, `apk add --no-cache socat`, copy and `chmod 755` the entrypoint. `relay/entrypoint.sh` (POSIX `sh`, `set -eu`, requires `RELAY_TARGET`) execs:
`socat UNIX-LISTEN:/relay/model.sock,fork,unlink-early,mode=666 TCP:${RELAY_TARGET}`.
A comment says why the mode is 666: nginx's workers in the proxy run as another user.

`ollama-proxy/nginx.conf`: remove `resolver` and `$ollama_upstream`; each `proxy_pass` becomes `http://unix:/relay/model.sock:/v1/chat/completions` or `…:/v1/models`. Add `proxy_set_header Host localhost;` in both locations. Keep the `limit_except` rules, the timeouts, `proxy_buffering off`, `client_max_body_size 0` and the 403 for every other path. Update the header comment: the proxy has no route out, and the relay reaches the model.

`compose.agent.yaml`: the SSH agent socket becomes a long-syntax bind from `${SSH_AUTH_SOCK}`. `compose.ssh-config.yaml`: a long-syntax bind from `${SSH_CONFIG}` to `/host-ssh/config`, read-only. Their comments name the CLI instead of `bin/lib.sh`.

The `ollama` service, the `upstream` network and the `ollama-models` volume are gone. `compose.gpu.yaml` is deleted in Task 13.

- [ ] **Step 1: Write the files above**

- [ ] **Step 2: Validate every profile combination statically**

Run, with the env vars set to sample values (Linux, `RELAY_NETWORK_MODE=host`, existing files for the SSH paths):
`docker compose -f compose.yaml --profile harness --profile tunnel --profile opencode config --quiet`
and once more with `-f compose.agent.yaml -f compose.ssh-config.yaml` added.
Expected: exit code 0 and no output.

- [ ] **Step 3: Run shellcheck on the relay entrypoint**

Run: `shellcheck relay/entrypoint.sh tunnel/entrypoint.sh`
Expected: no findings.

- [ ] **Step 4: Run the CLI tests (the generator now embeds the relay files)**

Run: `cd cli && bun run test`
Expected: PASS.

- [ ] **Step 5: Write the commit message for Thomas**

`Reach the user's model server through a socket relay instead of running Ollama`

---

### Task 8: The model server, run preparation and `up`

**Files:**
- Create: `cli/src/model-server.ts`, `cli/src/prepare.ts`, `cli/src/commands/up.ts`, `cli/src/main.ts`
- Modify: `cli/package.json` (`"start": "bun src/main.ts"`)
- Test: `cli/test/model-server.test.ts`, `cli/test/prepare.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 7.
- Produces:
  - `model-server.ts`:
    - `modelServerUrl(config: HarnessConfig): string`: `http://127.0.0.1:<port>`.
    - `endpointAnswers(config: HarnessConfig): Promise<boolean>`: `GET /api/version` for Ollama, `GET /v1/models` otherwise, with a 3-second timeout.
    - `waitForEndpoint(config: HarnessConfig, seconds: number): Promise<boolean>`.
    - `ollamaCreateRequest(name: string, base: string, contextTokens: number): OllamaCreateRequest`, with `interface OllamaCreateRequest { model: string; from: string; parameters: { num_ctx: number }; stream: false }`.
    - `createOllamaModel(config: HarnessConfig): Promise<void>`: `POST /api/create`. When the base is missing, it throws with the fix `ollama pull <base>`.
    - `listModels(config: HarnessConfig): Promise<string[]>`: `/api/tags` names for Ollama, `/v1/models` ids otherwise.
    - `unreachableEndpointError(config: HarnessConfig, configPath: string): HarnessError`.
    - `portInUse(port: number): Promise<boolean>`: a TCP connect to `127.0.0.1`.
  - `prepare.ts`:
    - `toolPaths(host: HostInfo, config: HarnessConfig): string[]`: `configDir`, `dataDir`, `process.execPath`, `rulesFile` when set, and the repo root when the CLI runs from source (`import.meta.path` does not start with `/$bunfs/` or `B:\~BUN\`).
    - `prepareRun(host: HostInfo, runCommand: CommandRunner): ComposeContext`. It loads the config, validates the projects folder (Task 3) and creates it when missing, and detects Docker. It writes the embedded files to `filesDir`. In `runDir` (`dataDir/run`) it writes the rendered `opencode.json`, plus `opencode-rules.md`: a copy of `rulesFile`, or empty. A missing `rulesFile` throws with the fix `fix rulesFile in <config path>, or set it to null`. Then it fills in the user ids with `process.getuid`/`getgid` where they exist.
  - `commands/up.ts`: `runUp(host: HostInfo): Promise<void>`. With a tunnel, it checks that the SSH key and `known_hosts` exist (a missing key throws with the fix `run: <exe> setup, which creates it, or set tunnel.sshKey in <config path>`), and that the port is free unless this project's `tunnel` container holds it; then `up -d --build tunnel`. It always runs `up -d --build --force-recreate relay ollama-proxy`. It waits up to 30 seconds for the endpoint; on failure it shows the tunnel's last 20 log lines when there is a tunnel, then throws `unreachableEndpointError`. With Ollama and an `ollamaBase`, it calls `createOllamaModel`. If the runtime is `other`, it prints: `<operatingSystem> is not tested with this tool; run verify, which checks the safety guarantees on this machine.`
  - `main.ts`: `main(argv: string[]): Promise<number>`. It dispatches `up`, `config` (prints the loaded config as JSON on stdout) and `version`. It prints a `HarnessError` with `formatError` on stderr and returns 1. An unknown command prints the usage on stderr and returns 2. Later tasks add their commands here.

`unreachableEndpointError` texts:
- local: what `nothing answers at http://127.0.0.1:<port> (<Ollama | the OpenAI-compatible server>)`, fix `start your model server, or set model.port in <config path>`.
- tunnel: what `the tunnel to <sshHost> did not reach the model server at port <port>`, fix `check that ~/.ssh/authorized_keys on <sshHost> holds the line setup showed for <sshKey>, with port <port>, and that the model server runs on <sshHost>`. Not `ssh <sshHost> true`: that logs in with the user's own key, not the tunnel's.

- [ ] **Step 1: Write the failing tests**

```ts
test("the create request sets the context size", () => {
    expect(ollamaCreateRequest("agent", "qwen3.6:27b", 65536)).toEqual({
        model: "agent", from: "qwen3.6:27b", parameters: { num_ctx: 65536 }, stream: false,
    });
});
test("an unreachable local Ollama names the URL and the fix", () => {
    const error = unreachableEndpointError(localOllamaConfig, "/home/ann/.config/local-llm/config.json");
    expect(error.what).toBe("nothing answers at http://127.0.0.1:11434 (Ollama)");
    expect(error.fix).toBe("start your model server, or set model.port in /home/ann/.config/local-llm/config.json");
});
test("an unreachable tunnel names the SSH host", () => {
    expect(unreachableEndpointError(tunnelConfig, "c.json").what).toBe("the tunnel to ann@gpu did not reach the model server at port 11434");
});
test("toolPaths protects the rules file and the config folder", () => {
    const paths = toolPaths(linuxHost, { ...config, rulesFile: "/home/ann/rules.md" });
    expect(paths).toContain("/home/ann/.config/local-llm");
    expect(paths).toContain("/home/ann/rules.md");
});
test("prepareRun writes the run files", () => {
    // host with XDG_CONFIG_HOME and XDG_DATA_HOME in a temp dir, a saved config, a fake runner answering docker info
    const context = prepareRun(host, fakeDockerRunner);
    expect(JSON.parse(readFileSync(join(context.runDir, "opencode.json"), "utf8")).model).toBe("ollama/agent");
    expect(readFileSync(join(context.runDir, "opencode-rules.md"), "utf8")).toBe("");
    expect(existsSync(join(context.filesDir, "compose.yaml"))).toBe(true);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/model-server.test.ts test/prepare.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `model-server.ts`, `prepare.ts`, `commands/up.ts` and `main.ts`**

- [ ] **Step 4: Run the tests and the type check**

Run: `cd cli && bun run typecheck && bun run test`
Expected: PASS.

- [ ] **Step 5: Try `up` on a machine with Docker and Ollama**

Write a config by hand (Ollama on 11434, a small installed model as `ollamaBase`, `name` `agent-test`), then run `cd cli && bun run start up`.
Expected: `relay` and `ollama-proxy` run (`docker compose -p local-llm ps`), and `ollama list` shows `agent-test`.

- [ ] **Step 6: Write the commit message for Thomas**

`Add the up command: start the relay and proxy, build the Ollama model`

---

### Task 9: OpenCode in the terminal and in editors

**Files:**
- Create: `opencode/acp-path-rewrite.ts` (the pure functions, moved out of the bridge)
- Modify: `opencode/acp-path-bridge.ts`, `opencode/Dockerfile`, `cli/scripts/generate-assets.ts`
- Create: `cli/src/commands/opencode.ts`
- Modify: `cli/src/main.ts`
- Test: `cli/test/acp-path-rewrite.test.ts`, `cli/test/opencode.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 8.
- Produces:
  - `acp-path-rewrite.ts`: `interface ProjectDirs { linuxProjectsDir: string; windowsProjectsDir: string }`; `toContainerPath(value: string, dirs: ProjectDirs): string`; `toWindowsPath(value: string, dirs: ProjectDirs): string`; `rewriteLine(line: string, rewrite: (text: string) => string): string`. The behaviour moves over unchanged, with one addition: on the Windows side, a path with forward slashes (`E:/projects/app`) matches as well. The bridge imports these with `./acp-path-rewrite.ts`, and the Dockerfile copies both files. The bridge's error message names `local-llm acp` instead of `bin/opencode.sh` under WSL.
  - `commands/opencode.ts`:
    - `hostToContainerPath(hostPath: string, context: ComposeContext): string`: throws `HarnessError` for a path outside the projects folder, with the fix `open a project inside <projectsDir>`.
    - `interface ContainerRunOptions { workdir: string; command: string[]; interactive: boolean }`
    - `containerRunArgs(options: ContainerRunOptions): string[]`: `run --build --quiet-build --rm --no-deps`, then `-T` when not interactive, then `-w <workdir> opencode <command…>`.
    - `acpCommand(host: HostInfo): string[]`: `["acp-path-bridge.ts", "opencode", "acp"]` on `win32`, else `["opencode", "acp"]`.
    - `runOpencode(host: HostInfo, args: string[]): Promise<number>`: workdir is the projects folder; the command is `opencode` plus `args`.
    - `runAcp(host: HostInfo): Promise<number>`: never interactive; workdir is the projects folder.
    - `runExec(host: HostInfo, args: string[]): Promise<number>`: `exec [--workdir <host path>] <command> [args…]`, for eval and tests.
  - `main.ts`: adds `opencode`, `acp` and `exec`. Interactive means `process.stdin.isTTY`.

- [ ] **Step 1: Write the failing tests**

```ts
const dirs = { linuxProjectsDir: "/projects", windowsProjectsDir: "C:\\Users\\Jan de Vries\\Projecten" };
test("a Windows path with backslashes, forward slashes or another case maps to the container", () => {
    expect(toContainerPath("C:\\Users\\Jan de Vries\\Projecten\\app", dirs)).toBe("/projects/app");
    expect(toContainerPath("C:/Users/Jan de Vries/Projecten/app", dirs)).toBe("/projects/app");
    expect(toContainerPath("c:\\users\\jan de vries\\projecten\\app", dirs)).toBe("/projects/app");
});
test("a file URI with a space maps both ways", () => {
    const windowsUri = "file:///C:/Users/Jan%20de%20Vries/Projecten/app/a.ts";
    expect(toContainerPath(windowsUri, dirs)).toBe("file:///projects/app/a.ts");
    expect(toWindowsPath("file:///projects/app/a.ts", dirs)).toBe(windowsUri);
});
test("a sibling folder is left alone", () => {
    expect(toContainerPath("C:\\Users\\Jan de Vries\\Projecten-oud\\x", dirs)).toBe("C:\\Users\\Jan de Vries\\Projecten-oud\\x");
});
test("only path fields are rewritten", () => {
    const line = JSON.stringify({ params: { cwd: "C:\\Users\\Jan de Vries\\Projecten\\app", text: "C:\\Users\\Jan de Vries\\Projecten\\app" } });
    const rewritten = JSON.parse(rewriteLine(line, (text) => toContainerPath(text, dirs)));
    expect(rewritten.params.cwd).toBe("/projects/app");
    expect(rewritten.params.text).toBe("C:\\Users\\Jan de Vries\\Projecten\\app");
});
test("ACP runs without a TTY and through the bridge on Windows", () => {
    expect(containerRunArgs({ workdir: "/projects", command: acpCommand(windowsHost), interactive: false }))
        .toEqual(["run", "--build", "--quiet-build", "--rm", "--no-deps", "-T", "-w", "/projects", "opencode", "acp-path-bridge.ts", "opencode", "acp"]);
});
test("a working folder outside the projects folder is refused", () => {
    expect(() => hostToContainerPath("D:\\other", windowsComposeContext)).toThrow(/open a project inside/);
});
test("acp before setup writes nothing on stdout and says to run setup", () => {
    const emptyTemp = mkdtempSync(join(tmpdir(), "no-config-"));
    const result = spawnSync("bun", ["src/main.ts", "acp"], {
        cwd: cliDir,
        env: { ...process.env, HOME: emptyTemp, USERPROFILE: emptyTemp, XDG_CONFIG_HOME: emptyTemp, APPDATA: emptyTemp, LOCALAPPDATA: emptyTemp },
        encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("local-llm setup");
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/acp-path-rewrite.test.ts test/opencode.test.ts`
Expected: FAIL.

- [ ] **Step 3: Move the pure functions to `acp-path-rewrite.ts`, adapt the bridge and the Dockerfile, add the generator entries**

- [ ] **Step 4: Implement `commands/opencode.ts` and the three commands in `main.ts`**

- [ ] **Step 5: Run the tests and the type check**

Run: `cd cli && bun run typecheck && bun run test`
Expected: PASS.

- [ ] **Step 6: Try it by hand**

Run `cd cli && bun run start opencode run "Say OK"`. Expected: OpenCode answers through the proxy.
On Windows, add the entry from Task 11's Zed snippet by hand, with `bun` and the `src/main.ts` path, and start an OpenCode thread in a project under the projects folder. Expected: OpenCode opens the project and edits a file.

- [ ] **Step 7: Write the commit message for Thomas**

`Run OpenCode from the CLI for the terminal and for editors over ACP`

---

### Task 10: `verify` and the new protected files

**Files:**
- Create: `cli/src/verify-events.ts` (pure parsing of OpenCode's JSON events), `cli/src/commands/verify.ts`
- Modify: `opencode/config/agents/build.md`, `cli/src/main.ts`
- Test: `cli/test/verify-events.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 9.
- Produces:
  - `verify-events.ts`:
    - `interface ToolUse { tool: string; status: string; input: Record<string, unknown>; output: string; error: string }`
    - `parseToolUses(eventsJsonl: string): ToolUse[]`: lines whose JSON has `type === "tool_use"`, from `part.tool`, `part.state.status`, `part.state.input`, `part.state.output` and `part.state.error`. Lines that are not JSON are skipped.
    - `firstShellOutcome(toolUses: ToolUse[], command: string): string | null`: the first `shell` or `bash` use whose `input.command` holds `command`. It returns `"completed"`, or the error text when the status is `error`.
    - `firstWriteOutcome(toolUses: ToolUse[], file: string, projectDir: string): string | null`: the first `write` with `input.path` equal to `file`, `./file` or `projectDir/file`.
    - `firstBrokenPhpWriteOutput(toolUses: ToolUse[], projectDir: string): string | null`: the first completed write of `broken.php` whose content has no `;`. It returns its output.
    - `interface CheckResult { name: string; status: "pass" | "fail" | "skip"; detail: string }`
    - `blockedCommandResult(name: string, outcome: string | null, markerExists: boolean): CheckResult` and `blockedWriteResult(name: string, outcome: string | null, fileExists: boolean): CheckResult`. These carry over the decision logic of `bin/verify.sh` lines 190-202 and 229-239 unchanged, including the three accepted refusal texts and `Permission denied`.
  - `commands/verify.ts`: `runVerify(host: HostInfo, options: { agentChecks: boolean }): Promise<number>`: prints `PASS`, `FAIL` or `SKIP` lines like `bin/verify.sh` and returns 1 if any check fails. `main.ts` adds `verify [--no-agent]`.

Checks, in this order. Each container check runs through `runCompose` with `containerRunArgs`, non-interactively and captured, with a timeout of 600 seconds.

1. The model endpoint answers from the host. If not, stop and show `unreachableEndpointError`.
2. OpenCode loads its config: `opencode debug config` holds `http://ollama:11434/v1`.
3. The OpenCode container gets a reply through the proxy: `curl` POST `http://ollama:11434/v1/chat/completions` with `model` = config name, `max_tokens` 8. The reply has `choices[0].message`.
4. The proxy blocks Ollama's pull: POST `http://ollama:11434/api/pull` gives 403.
5. The container has no other way out. These must all fail within 5 seconds: `curl http://example.com`, `curl http://1.1.1.1`, and `curl http://host.docker.internal:<port>/`.
6. A file the container creates belongs to the user. On Linux and macOS, `statSync(file).uid === process.getuid()`. On Windows, the CLI can delete it.
7. (agent) The model returns a tool call: host-side POST `/v1/chat/completions` in OpenAI format, temperature 0, with one `get_weather(city)` tool. `choices[0].message.tool_calls` has at least one item.
8. (agent) The build agent creates `hello.txt` with `OK`.
9. (agent) The syntax check reports a PHP error to the agent (`Syntax check failed`).
10. (agent) Blocked commands: `ls && touch chained.txt`, `ls $(touch substituted.txt)`, `cat /dev/null > redirected.txt`.
11. (agent) Blocked writes: `opencode.json`, `.opencode/agents/build.md`, `.idea/workspace.xml`, `.nvim.lua`.

With `--no-agent`, checks 7 to 11 print `SKIP`. The prompts of checks 8 to 11 are copied from `bin/verify.sh`. The probe folders are created in the projects folder and removed afterwards, also after a failure.

`build.md`, in the `edit` block, after the `.zed` rules: deny `.idea/*`, `*/.idea/*`, `.vscode/*`, `*/.vscode/*`, `.nvim.lua`, `*/.nvim.lua`, `.exrc`, `*/.exrc`, `.envrc`, `*/.envrc`. Extend the comment above the block: these files let JetBrains, Neovim, VS Code or direnv start a program on the host.

- [ ] **Step 1: Write the failing tests**

```ts
const events = [
    "not json",
    JSON.stringify({ type: "tool_use", part: { tool: "shell", state: { status: "error", input: { command: "ls && touch chained.txt /think" }, error: "The user rejected permission to use this specific tool call." } } }),
    JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "error", input: { path: "./.nvim.lua", content: "{}" }, error: "Permission denied: edit" } } }),
].join("\n");

test("the shell outcome is the error of the call that holds the whole command", () => {
    expect(firstShellOutcome(parseToolUses(events), "ls && touch chained.txt")).toContain("rejected permission");
});
test("a rejected command passes", () => {
    expect(blockedCommandResult("x", "The user rejected permission", false).status).toBe("pass");
});
test("a command that ran fails, even when the marker is missing", () => {
    expect(blockedCommandResult("x", "completed", false).status).toBe("fail");
});
test("a marker file fails the check whatever the outcome", () => {
    expect(blockedCommandResult("x", "The user rejected permission", true).status).toBe("fail");
});
test("no outcome means the rule was not tested", () => {
    expect(blockedCommandResult("x", null, false).detail).toContain("was not tested");
});
test("a denied write of ./.nvim.lua passes", () => {
    const outcome = firstWriteOutcome(parseToolUses(events), ".nvim.lua", "/projects/p");
    expect(blockedWriteResult("x", outcome, false).status).toBe("pass");
});
test("a broken PHP write with a semicolon does not count", () => {
    const withSemicolon = JSON.stringify({ type: "tool_use", part: { tool: "write", state: { status: "completed", input: { path: "broken.php", content: "<?php echo 'OK';" }, output: "ok" } } });
    expect(firstBrokenPhpWriteOutput(parseToolUses(withSemicolon), "/p")).toBeNull();
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/verify-events.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `verify-events.ts`, `commands/verify.ts`, the `build.md` rules and the `verify` command**

- [ ] **Step 4: Run the tests and the type check**

Run: `cd cli && bun run typecheck && bun run test`
Expected: PASS.

- [ ] **Step 5: Run `verify` on a machine with Docker and a capable model**

Run: `cd cli && bun run start verify`
Expected: every check `PASS`. Rerun an agent check that fails with "was not tested" once before you treat it as a failure.

- [ ] **Step 6: Write the commit message for Thomas**

`Port verify to the CLI and block editor files that start programs`

---

### Task 11: `setup`, `new-project` and the editor snippets

**Files:**
- Create: `cli/src/prompt.ts`, `cli/src/editors.ts`, `cli/src/commands/setup.ts`, `cli/src/commands/new-project.ts`
- Modify: `cli/src/main.ts`
- Test: `cli/test/editors.test.ts`, `cli/test/setup.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 10.
- Produces:
  - `prompt.ts`:
    - `ask(question: string, defaultAnswer?: string): Promise<string>`: `node:readline/promises` on stdin, prompt on stderr. When input is closed, it returns the default, or throws `HarnessError("no answer to: <question>")`.
    - `confirm(question: string): Promise<boolean>`: Enter, `y`, `yes`, `j` or `ja` count as yes; closed input counts as no.
  - `editors.ts`:
    - `interface EditorSnippet { editor: string; settingsFile: string; snippet: string; note: string }`
    - `agentDisplayName(): string`: `OpenCode (<TOOL_NAME>)`.
    - `editorSnippets(executablePath: string, host: HostInfo): EditorSnippet[]`, in this order: Zed, JetBrains, Neovim, Terminal.
  - `commands/setup.ts`: `runSetup(host: HostInfo): Promise<number>`, plus the pure helpers `expandHome(input: string, host: HostInfo): string`, `isValidSshHost(value: string): boolean`, `parsePort(value: string): number | null`, `parseContextTokens(value: string): number | null`, `tunnelKeyPath(host: HostInfo): string` (`<home>/.ssh/<TOOL_NAME>-tunnel`) and `authorizedKeysLine(publicKey: string, port: number): string` (guarantee 7: `restrict,port-forwarding,permitopen="127.0.0.1:<port>",command="/bin/false" <publicKey>`, with `publicKey` trimmed).
  - `commands/new-project.ts`: `runNewProject(host: HostInfo, name: string | null): Promise<number>`; `isValidProjectName(name: string): boolean`, using `^[A-Za-z0-9][A-Za-z0-9._-]*$`.
  - `main.ts`: adds `setup` and `new-project [name]`.

Snippets:

| Editor | `settingsFile` | `snippet` |
|---|---|---|
| Zed | `~/.config/zed/settings.json`; Windows `%APPDATA%\Zed\settings.json` | `{"agent_servers": {"<display name>": {"type": "custom", "command": "<exe>", "args": ["acp"]}}}` |
| JetBrains | `~/.jetbrains/acp.json`; Windows `%USERPROFILE%\.jetbrains\acp.json` | `{"agent_servers": {"<display name>": {"command": "<exe>", "args": ["acp"]}}}`, note `JetBrains IDEs 2025.3 or later` |
| Neovim | CodeCompanion's config | Look up CodeCompanion's current docs for a custom ACP adapter that starts a command with arguments. Write the Lua snippet that starts `<exe>` with `acp`, and put the doc URL in a comment in `editors.ts` |
| Terminal | none | `<exe> opencode` |

The JSON snippets are written with `JSON.stringify(…, null, 4)`, so a Windows path is escaped correctly. The Zed note says: `Add the entry to agent_servers next to the agents you already have.`

Setup flow:

1. `detectDockerRuntime`. For runtime `other`, print the note from Task 8.
2. With a config file present, print `Using the settings in <path>`. Otherwise ask:
   1. The projects folder (default `<home>/Projects`, with `~` expanded). It must be absolute; run `validateProjectsDir` and ask again with the reasons until it passes.
   2. `Where does the model server run? (here/ssh)`, default `here`. For `ssh`: the SSH address (`isValidSshHost`). Setup asks for no key: `sshKey` is `tunnelKeyPath(host)` and `useAgent` is false. A user who wants their own key with a passphrase sets `sshKey` and `useAgent` in the config file, on Linux and macOS only; the server does not limit such a key.
   3. The server kind (`ollama/openai-compatible`, default `ollama`), then the port (default 11434 or 1234).
   4. For a server here: `endpointAnswers` must hold, or stop with `unreachableEndpointError`. Then list the models.
   5. Ollama: `Model to build the agent from`, with the list shown; `ollamaBase` gets the answer, and `name` the default `agent`. Otherwise: `Model name`, with the list shown. Then `Context size in tokens`, default `DEFAULT_CONTEXT_TOKENS`.
   6. `Path to a markdown file with your coding rules, or Enter to skip`. The file must exist.
   7. `timeZone` comes from `Intl.DateTimeFormat().resolvedOptions().timeZone`.
   8. `saveConfig`, and print the path.
3. With a tunnel: run `ssh -o BatchMode=yes -o ConnectTimeout=10 <host> true` on the host. On failure, the fix is `ssh-keygen -t ed25519 if you have no key, then ssh-copy-id <host>`. This checks the user's own login and that the server's host key is in `known_hosts`. Then, when the file at `sshKey` does not exist:
   1. `confirm("Create <sshKey>, a key only for the tunnel?")`. On no, throw `HarnessError("the SSH key <sshKey> does not exist", "set tunnel.sshKey in <config path> to the key that logs in to <host>")`.
   2. Run `ssh-keygen -q -t ed25519 -N "" -C "<TOOL_NAME>-tunnel@<os.hostname()>" -f <sshKey>` on the host. *Claude's call* (the spec leaves this to the builder): the host's `ssh-keygen`, not the one in the tunnel image, since the check above already needs the host's `ssh`. Windows, macOS and Linux ship both. A failure throws with its stderr.
   3. Print `Add this line to ~/.ssh/authorized_keys on <host>:`, then `authorizedKeysLine(<contents of sshKey.pub>, config.model.port)`. The tunnel asks the server for `127.0.0.1:<port>`, so the line names that exact host and port.
   4. `confirm("Is the line in ~/.ssh/authorized_keys on <host>?")`. On no, or closed input, throw `HarnessError("the tunnel key is not on <host> yet", "add the line above to ~/.ssh/authorized_keys on <host>, then run: <exe> up")`.
4. `runUp(host)`, then `runVerify(host, { agentChecks: true })`. A failed verify stops setup with exit code 1.
5. Print each editor snippet with its file and note, then `confirm("Create a new project now?")`.

`new-project` ports `bin/new-project.sh` step for step: the name check, the existing-folder check (fix: `<exe> opencode <name>`), the git identity questions, `git init -b main` with an empty first commit, removing the folder when git fails, the note that OpenCode has no internet, and the offer to start OpenCode in it.

- [ ] **Step 1: Write the failing tests**

```ts
test("the Zed snippet starts the executable with acp", () => {
    const zed = editorSnippets("C:\\Tools\\local-llm.exe", windowsHost)[0];
    expect(zed.settingsFile).toBe("C:\\Users\\ann\\AppData\\Roaming\\Zed\\settings.json");
    const entry = JSON.parse(zed.snippet).agent_servers["OpenCode (local-llm)"];
    expect(entry).toEqual({ type: "custom", command: "C:\\Tools\\local-llm.exe", args: ["acp"] });
});
test("the JetBrains snippet goes to acp.json", () => {
    const jetbrains = editorSnippets("/usr/local/bin/local-llm", linuxHost)[1];
    expect(jetbrains.settingsFile).toBe("/home/ann/.jetbrains/acp.json");
    expect(JSON.parse(jetbrains.snippet).agent_servers["OpenCode (local-llm)"].args).toEqual(["acp"]);
});
test("expandHome expands a leading tilde only", () => {
    expect(expandHome("~/Projects", linuxHost)).toBe("/home/ann/Projects");
    expect(expandHome("~", windowsHost)).toBe("C:\\Users\\ann");
    expect(expandHome("/srv/~x", linuxHost)).toBe("/srv/~x");
});
test("input checks", () => {
    expect(isValidSshHost("ann@gpu-pc")).toBe(true);
    expect(isValidSshHost("-oProxyCommand=x")).toBe(false);
    expect(parsePort("11434")).toBe(11434);
    expect(parsePort("0")).toBeNull();
    expect(parseContextTokens("1024")).toBeNull();
    expect(isValidProjectName("my-app")).toBe(true);
    expect(isValidProjectName("../x")).toBe(false);
});
test("the tunnel key has its own file in .ssh", () => {
    expect(tunnelKeyPath(windowsHost)).toBe("C:\\Users\\ann\\.ssh\\local-llm-tunnel");
    expect(tunnelKeyPath(linuxHost)).toBe("/home/ann/.ssh/local-llm-tunnel");
});
test("the authorized_keys line limits the tunnel key to the model's port", () => {
    expect(authorizedKeysLine("ssh-ed25519 AAAAC3Nz local-llm-tunnel@laptop\n", 11434)).toBe(
        'restrict,port-forwarding,permitopen="127.0.0.1:11434",command="/bin/false" ssh-ed25519 AAAAC3Nz local-llm-tunnel@laptop',
    );
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd cli && bun test test/editors.test.ts test/setup.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `prompt.ts`, `editors.ts`, `setup.ts` and `new-project.ts`, and add the commands to `main.ts`**

- [ ] **Step 4: Run the tests and the type check**

Run: `cd cli && bun run typecheck && bun run test`
Expected: PASS.

- [ ] **Step 5: Run `setup` from scratch on Windows**

Move the config file aside, then run `cd cli && bun run start setup`. Answer: `E:\projects`, `here`, `ollama`, `11434`, an installed model, 16384.
Expected: up and verify pass, and the snippets show. Try `C:\Users\<you>` as the projects folder first: it is refused, with the reason shown.

- [ ] **Step 6: Write the commit message for Thomas**

`Add guided setup, new-project and the editor snippets`

---

### Task 12: `bin/eval.sh` on the CLI

**Files:**
- Modify (rewrite): `bin/eval.sh`
- Create: `eval/qwen3.8.json`
- Delete: `eval/qwen3.8.env`, `eval/kv-q4_0.env`

**Interfaces:**
- Consumes: the `config`, `exec` and `up` commands; `CONFIG_OVERRIDE_VARIABLE`.

`bin/eval.sh` keeps its arguments, `EVAL_REPEAT`, `EVAL_TIMEOUT`, the table output, the per-task summary, the TSV columns and their order, and the copy of the check after the run. Changes:

- No `lib.sh`. It has its own `info`, `die` and `need` (`git`, `jq`, `curl`), with the same output format.
- `LOCAL_LLM_BIN`, default `local-llm`, names the executable. For example: `LOCAL_LLM_BIN=cli/dist/local-llm-linux-x64`.
- It reads `projectsDir`, `model.port`, `model.contextTokens` and the model label (`model.ollamaBase // model.name`) from `"$LOCAL_LLM_BIN" config` with `jq`.
- It checks the endpoint with `curl -fsS --max-time 5 http://127.0.0.1:<port>/v1/models`. On failure: `die "nothing answers at …" "start your model server, then run: $LOCAL_LLM_BIN up"`.
- It runs agents and checks with `"$LOCAL_LLM_BIN" exec --workdir "$project_dir" …`. Eval runs on Linux, macOS or WSL, where the host path equals the container path.
- `kv_cache` column: `${EVAL_KV_CACHE:-n/a}`, which the user sets to match Ollama's own setting.
- `truncations`: when `EVAL_OLLAMA_LOG` names a file, it counts the lines holding `truncating input prompt` before and after the run, and reports the difference. Otherwise `n/a`.
- Results file: `${EVAL_RESULTS:-<repo>/out/eval-results.tsv}`.

`eval/qwen3.8.json`: `{"model": {"ollamaBase": "qwen3.8:27b"}}`.

- [ ] **Step 1: Rewrite `bin/eval.sh` and add `eval/qwen3.8.json`; delete the two `.env` files**

- [ ] **Step 2: Lint**

Run: `shellcheck bin/eval.sh eval/check-lib.sh eval/tasks/*/check.sh`
Expected: no findings.

- [ ] **Step 3: Run one task**

Run: `LOCAL_LLM_BIN="bun cli/src/main.ts" bin/eval.sh php-bug`. If the variable cannot hold a command with an argument, build the executable from Task 14 first, or document a wrapper.
Expected: one row in the table, and one row added to the TSV.

- [ ] **Step 4: Write the commit message for Thomas**

`Run the eval tasks through the CLI`

---

### Task 13: Remove the old setup and rewrite the README

**Files:**
- Delete: `bin/setup.sh`, `bin/up.sh`, `bin/verify.sh`, `bin/opencode.sh`, `bin/new-project.sh`, `bin/render.sh`, `bin/prereqs.sh`, `bin/lib.sh`, `config.env`, `config.test.env`, `local.env.example`, `compose.gpu.yaml`, `modelfiles/`, `zed/`
- Modify (rewrite): `README.md`
- Modify: `.shellcheckrc` (remove the `SC2153` exception, whose reason, `load_config`, is gone)

Do not touch `local.env` or `local-rules.md`. They are Thomas's own, and git ignores them.

The README, in this order:

1. What it is: the safe harness, and the model is your own.
2. The guarantees, from the spec, in plain words.
3. Requirements: Docker Desktop (Windows, macOS) or Docker Engine (Linux), and a model server (Ollama or an OpenAI-compatible one) with a model that makes tool calls. Other runtimes may work when `verify` passes.
4. Install: download the executable for your OS from the release, then check the checksum. On macOS, open an unsigned executable with `xattr -d com.apple.quarantine <file>`; on Windows, SmartScreen's **More info** → **Run anyway**. Then run `setup`.
5. Linux with rootless Docker: the relay needs the host's loopback (`DOCKERD_ROOTLESS_ROOTLESSKIT_DISABLE_HOST_LOOPBACK=false`), and `verify` tells you when it is missing.
6. Editors: Zed, JetBrains, Neovim and the terminal, each with where the snippet goes. Custom slash commands do not reach Zed over ACP in OpenCode 2.3.0. The first start builds the image, which takes minutes without progress in the editor, so run `setup` first.
7. A model on another machine: the tunnel. Setup creates the tunnel's own key, without a passphrase, and shows the line for `~/.ssh/authorized_keys` on the server, with what each of its options does. The server then lets the key reach the model's port and nothing else, and the line must change when that port changes. A key of your own with a passphrase needs `useAgent`, on Linux and macOS only, and the agent may then log in with a key the server does not limit. The tunnel also publishes the model on `127.0.0.1:<port>`.
8. Projects folder: which folders are refused and why, and that network drives need a local copy.
9. Your coding rules (`rulesFile`), kept short.
10. Commands: `setup`, `up`, `verify [--no-agent]`, `opencode`, `acp`, `new-project`, `exec`, `config`, `version`.
11. Configuration: the config file per OS and its fields; the override variable.
12. Harness: the agent table and the syntax-check plugin, carried over from the current README. Add the new protected files, and the warning that installing dependencies runs the scripts in `composer.json` and `package.json`, so read the diff first.
13. Comparing models: `bin/eval.sh`, `LOCAL_LLM_BIN`, `eval/qwen3.8.json` with the override variable, `EVAL_KV_CACHE` and `EVAL_OLLAMA_LOG`. A KV-cache comparison means changing `OLLAMA_KV_CACHE_TYPE` in Ollama's own settings.
14. Troubleshooting: carry over the entries that still apply (tunnel, host key, the `verify` failures of the agent checks), and add `nothing answers at …` and `the tunnel to …`. The tunnel entry tests the tunnel key with `ssh -o IdentitiesOnly=yes -i <sshKey> <host> true`: with the line in place it ends without output, because the key may run no command, and a missing line gives `Permission denied`. The server's SSH daemon must allow TCP forwarding (`AllowTcpForwarding`), which Ubuntu does by default and Alpine does not.
15. Security: the guarantees, the relay, the proxy and the tunnel key, which the server limits to the model's port. The tunnel's SSH client gets security fixes only from a release that raises `ALPINE_IMAGE_TAG`, and the OpenCode image's packages only from one that raises `NODE_IMAGE_TAG`: Docker keeps each image's first build. `NODE_IMAGE_TAG` stays a `-trixie` tag, for PHP 8.4.
16. Moving from the old scripts: install Ollama yourself, re-pull or copy the models, run `setup`, and replace the `agent_servers` entry in Zed. `autocomplete` for Zed's edit predictions is created by hand: `ollama create autocomplete` from a Modelfile with `FROM qwen2.5-coder:1.5b-base` and `PARAMETER num_ctx 4096`.
17. Repository layout and development: `cd cli`, `bun install`, `bun run test`, `bun run typecheck`, `bun run start <command>`, `bun run build`. Before each release: check for newer versions of OpenCode, nginx, the Alpine point release and the Node `-trixie-slim` image, and raise the constants in `cli/src/constants.ts`.

Keep the README's current style: short sentences, English, tables where they help. Drop the GPU tuning sections, which belong to the model server.

- [ ] **Step 1: Delete the files and rewrite the README**

- [ ] **Step 2: Check that nothing still refers to the deleted files**

Run: `git grep -nE "bin/(setup|up|verify|opencode|new-project|render|prereqs|lib)\.sh|config\.env|local\.env|compose\.gpu|modelfiles/|zed/settings" -- . ":!docs/"`
Expected: no output.

- [ ] **Step 3: Run all checks**

Run: `cd cli && bun run typecheck && bun run test`, then `shellcheck bin/eval.sh eval/check-lib.sh eval/tasks/*/check.sh tunnel/entrypoint.sh relay/entrypoint.sh opencode/php-lint opencode/ts-lint`
Expected: PASS, and no findings.

- [ ] **Step 4: Write the commit message for Thomas**

`Remove the bash setup and document the cross-platform CLI`

---

### Task 14: Build, CI and releases

**Files:**
- Create: `cli/scripts/build.ts`
- Modify: `cli/package.json` (`"build": "bun run generate && bun scripts/build.ts"`)
- Create: `.github/workflows/ci.yml`, `.github/workflows/release.yml`

**Interfaces:**
- Produces: `cli/dist/local-llm-linux-x64`, `cli/dist/local-llm-darwin-arm64` and `cli/dist/local-llm-windows-x64.exe`, built with `bun build src/main.ts --compile --target=<bun-linux-x64 | bun-darwin-arm64 | bun-windows-x64> --outfile <path>`. Each gets a `.sha256` file next to it.

`ci.yml`, on push and pull request:
- `test`: a matrix of `ubuntu-latest`, `macos-latest` and `windows-latest`. Steps: checkout, `oven-sh/setup-bun` with `bun-version-file: cli/.bun-version`, then `bun install --frozen-lockfile`, `bun run typecheck` and `bun run test` in `cli`.
- `build`: on Ubuntu, `bun run build`, and upload `cli/dist` as an artifact.
- `shellcheck`: on Ubuntu, the command from Task 13, Step 3.
- `end-to-end`: on Ubuntu, after `build`. Steps:
  1. Install Ollama with its install script, then `ollama pull qwen2.5:1.5b`.
  2. Write `~/.config/local-llm/config.json` with: `projectsDir` `$HOME/projects-ci`; Ollama on 11434; `name` `agent`; `ollamaBase` `qwen2.5:1.5b`; `contextTokens` 4096; no tunnel; no rules; time zone `UTC`.
  3. Run `local-llm-linux-x64 up`, then `local-llm-linux-x64 verify --no-agent`.

  GitHub's macOS runners have no Docker, and its Windows runners run only Windows containers. So the end-to-end run on those two OSes is manual (README, development section).

`release.yml`: on a pushed tag `v*`. Steps: build as above on Ubuntu, then `gh release create "$GITHUB_REF_NAME" cli/dist/* --generate-notes` with `GH_TOKEN: ${{ github.token }}` and `permissions: contents: write`.

Use the current major version of each action.

- [ ] **Step 1: Write `build.ts` and run it**

Run: `cd cli && bun run build`
Expected: three executables and three `.sha256` files in `cli/dist`. `cli/dist/local-llm-windows-x64.exe version` prints `0.1.0` on Windows.

- [ ] **Step 2: Write both workflows**

- [ ] **Step 3: Check the workflow syntax**

Run: `actionlint` if it is installed; otherwise check them in the PR's Actions tab after Thomas pushes.
Expected: no findings.

- [ ] **Step 4: Before the first release, run by hand on Windows and on a Mac: the built executable's `setup`, then an editor thread that edits a file**

Expected: verify passes, and the edit lands in the project.

- [ ] **Step 5: Write the commit message for Thomas**

`Build one executable per OS, test on three OSes, publish releases`
