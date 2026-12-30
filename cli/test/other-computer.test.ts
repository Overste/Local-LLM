import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configFilePath, loadConfig, loadOwnConfig, modelServerPort, saveConfig } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { addToKnownHosts, loginProblem } from "../src/ssh-connection.ts";
import { tunnelKeyPath } from "../src/tunnel-key.ts";
import { agentNameOf, OtherComputer, parsePlace } from "../src/ui/other-computer.ts";
import { accessCommand, describeProblem, parseConnectionLine, portError } from "../ui/other-computer-text.js";

const noCommands: CommandRunner = () => ({ status: 1, stdout: "", stderr: "" });
const PLACE = { address: "ann@192.168.1.20", serverKind: "ollama" as const, port: 11434 };

// These pretend to run on Linux with a real home folder, which on Windows has no Linux path.
const testWithHome = test.skipIf(process.platform === "win32");

let homeDir = "";
let host: HostInfo;
let otherComputer: OtherComputer;

beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "other-computer-test-"));
    host = { os: "linux", homeDir, env: {} };
    otherComputer = new OtherComputer(host, noCommands);
});

afterEach(() => {
    fs.rmSync(homeDir, { recursive: true, force: true });
});

testWithHome("the first installation makes a config with the tunnel", async () => {
    expect(otherComputer.read().projectsDir).not.toBeNull();
    const answer = await otherComputer.use({ place: PLACE, modelName: "qwen3.6:27b", projectsDir: "~/Projects" });
    expect(answer).toEqual({ saved: true, isFirstInstall: true });

    const config = loadConfig(host);
    expect(config.tunnel).toMatchObject({ sshHost: "ann@192.168.1.20", useAgent: false, remotePort: 11434 });
    expect(config.model.ollamaBase).toBe("qwen3.6:27b");
    // A local Ollama may use 11434.
    expect(config.model.port).toBeGreaterThan(11434);
    expect(modelServerPort(config)).toBe(11434);
    expect(otherComputer.read()).toEqual({ current: PLACE, projectsDir: null });
});

testWithHome("an existing config keeps its other settings, and can go back to this computer", async () => {
    await otherComputer.use({ place: PLACE, modelName: "gemma4:e4b", projectsDir: "~/Projects" });
    otherComputer.leave();
    expect(loadConfig(host).tunnel).toBeNull();
    expect(loadConfig(host).model.port).toBe(11434);

    // Steps 2 and 3 on the page make these.
    fs.mkdirSync(path.join(homeDir, ".ssh"), { recursive: true });
    fs.writeFileSync(tunnelKeyPath(host), "");
    fs.writeFileSync(path.join(homeDir, ".ssh", "known_hosts"), "");
    const projectsDir = loadConfig(host).projectsDir;
    // A profile with another model must not win from the choice on the page.
    saveConfig(host, { ...loadOwnConfig(host), profile: "big", profiles: { big: { model: { ollamaBase: "qwen3.6:27b" } } } });
    const other = { ...PLACE, serverKind: "openai-compatible" as const, port: 1234 };
    expect(await otherComputer.use({ place: other, modelName: "some-model", projectsDir: null })).toEqual({ saved: true, isFirstInstall: false });
    const config = loadConfig(host);
    expect(config.profile).toBeNull();
    expect(config.projectsDir).toBe(projectsDir);
    expect(config.model).toMatchObject({ serverKind: "openai-compatible", name: "some-model", ollamaBase: null });
});

test("a wrong answer saves nothing", async () => {
    expect(await otherComputer.use({ place: PLACE, modelName: "kimi-k2.6:cloud", projectsDir: "~/Projects" })).toMatchObject({ saved: false });
    const wrongFolder = await otherComputer.use({ place: PLACE, modelName: "gemma4:e4b", projectsDir: "/etc/projects" });
    expect(wrongFolder).toMatchObject({ saved: false, errors: [{ field: "projectsDir" }] });
    expect(fs.existsSync(configFilePath(host))).toBe(false);
});

test("a place with a text that ssh could read as an option is refused", () => {
    expect(parsePlace(PLACE)).toEqual(PLACE);
    expect(parsePlace({ ...PLACE, address: "-oProxyCommand=evil" })).toBeNull();
    expect(parsePlace({ ...PLACE, address: "ann@pc; evil" })).toBeNull();
    expect(parsePlace({ ...PLACE, port: 0 })).toBeNull();
    expect(parsePlace({ ...PLACE, port: "11434" })).toBeNull();
    expect(parsePlace({ ...PLACE, serverKind: "other" })).toBeNull();
});

test("each computer has an agent model of its own", () => {
    expect(agentNameOf("PC-Thomas.local")).toBe("agent-pc-thomas-local");
    expect(agentNameOf("???")).toBe("agent");
});

test("the output of ssh tells what went wrong", () => {
    expect(loginProblem("No ED25519 host key is known for pc.\nHost key verification failed.")).toBe("unknown-machine");
    expect(loginProblem("WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.")).toBe("changed-machine");
    expect(loginProblem("ann@pc: Permission denied (publickey).")).toBe("key-refused");
    expect(loginProblem("ssh: connect to host pc port 22: Connection refused")).toBe("unreachable");
});

test("a new machine gets a line of its own in known_hosts", () => {
    const filePath = path.join(homeDir, ".ssh", "known_hosts");
    fs.mkdirSync(path.dirname(filePath));
    // Without a line end.
    fs.writeFileSync(filePath, "old ssh-ed25519 AAAA");
    addToKnownHosts(host, { knownHostsLine: "new ssh-ed25519 BBBB", fingerprint: "SHA256:x" });
    expect(fs.readFileSync(filePath, "utf8")).toBe("old ssh-ed25519 AAAA\nnew ssh-ed25519 BBBB\n");
});

test.skipIf(process.platform === "win32")("the command for the other computer keeps the keys that are there", () => {
    const run = (line: string): void => {
        // Without the first part, which can install SSH, and the last one, which needs an SSH server.
        const command = accessCommand(line, "linux").split(' && \\\n').slice(1, -1).join(" && ");
        expect(spawnSync("sh", ["-c", command], { env: { ...process.env, HOME: homeDir } }).status).toBe(0);
    };
    const filePath = path.join(homeDir, ".ssh", "authorized_keys");
    run('permitopen="127.0.0.1:1" key-1');
    run('permitopen="127.0.0.1:2" key-1');
    expect(fs.readFileSync(filePath, "utf8")).toBe('permitopen="127.0.0.1:2" key-1\npermitopen="127.0.0.1:1" key-1\n');
    expect(fs.statSync(filePath).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(path.dirname(filePath))).toEqual(["authorized_keys"]);
});

test("the page checks the pasted line and the port", () => {
    const fingerprint = `SHA256:${"a".repeat(43)}`;
    expect(parseConnectionLine(` ann@192.168.1.20 ${fingerprint}\n`)).toEqual({ address: "ann@192.168.1.20", fingerprint });
    expect(parseConnectionLine("ann@192.168.1.20")).toBeNull();
    expect(parseConnectionLine(`-o@pc ${fingerprint}`)).toBeNull();
    // A line that was copied only in part.
    expect(parseConnectionLine("ann@192.168.1.20 SHA256:abc")).toBeNull();
    expect(portError("11434")).toBe("");
    expect(portError("70000")).not.toBe("");
    const answer = { problem: "changed-machine", detail: "" };
    expect(describeProblem(answer, "ann@gpu-pc", 11434)).toContain("ssh-keygen -R gpu-pc");
});
