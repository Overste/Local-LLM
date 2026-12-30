import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pageAddress } from "../src/commands/ui.ts";
import { parseConfig, saveConfig, type HarnessConfig } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import { browserCommand } from "../src/ui/open-browser.ts";
import { dockerStatus, readStatus } from "../src/ui/status.ts";
import { changedSinceLastUp, saveLastUpSettings } from "../src/up-settings.ts";
import { linuxHost, macHost, windowsHost } from "./hosts.ts";

// These tests start the real docker command, and its first start on Windows takes seconds. The code
// itself waits at most 10 seconds for each command.
setDefaultTimeout(30_000);

let tempDir = "";
let host: HostInfo;
let modelServer: Bun.Server<undefined>;
let config: HarnessConfig;

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-status-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: tempDir, XDG_DATA_HOME: tempDir } };
    modelServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => Response.json({ version: "0.40.26", models: [{ name: "agent:latest" }] }),
    });
    const value = {
        projectsDir: "/srv/projects",
        model: { serverKind: "ollama", port: modelServer.port, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b" },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
    };
    config = parseConfig(value, "config.json", host);
});

afterEach(async () => {
    await modelServer.stop(true);
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function running(...services: string[]) {
    return { status: 0, stdout: `${services.join("\n")}\n`, stderr: "" };
}

test("the services run when each one that the config needs runs", () => {
    expect(dockerStatus(running("relay", "ollama-proxy"), config)).toEqual({
        state: "running",
        detail: null,
        servicesRunning: true,
        anyServiceRunning: true,
        sessions: 0,
    });
    const withTests = { ...config, testCommands: { "my-app": "npm test" } };
    expect(dockerStatus(running("relay", "ollama-proxy"), withTests).servicesRunning).toBe(false);
    expect(dockerStatus(running("relay", "ollama-proxy", "test-runner"), withTests).servicesRunning).toBe(true);
    const withTunnel = { ...config, tunnel: { sshHost: "server", sshKey: "/key", useAgent: false, remotePort: null } };
    expect(dockerStatus(running("relay", "ollama-proxy"), withTunnel).servicesRunning).toBe(false);
});

test("an OpenCode session is counted, and is not one of the services", () => {
    const status = dockerStatus(running("opencode", "opencode"), config);
    expect(status.sessions).toBe(2);
    expect(status.anyServiceRunning).toBe(false);
    expect(dockerStatus(running(), config).anyServiceRunning).toBe(false);
});

test("Docker that is off differs from Docker that is not installed", () => {
    expect(dockerStatus({ status: 1, stdout: "", stderr: "Cannot connect\n" }, config).state).toBe("stopped");
    expect(dockerStatus({ status: 127, stdout: "", stderr: "Error: spawn docker ENOENT" }, config).state).toBe("missing");
});

test("the status says that there is no config, or what is wrong in it", async () => {
    const missing = await readStatus(host);
    expect(missing.config.state).toBe("missing");
    expect(missing.model).toBeNull();

    const filePath = saveConfig(host, config);
    fs.writeFileSync(filePath, "{");
    const wrong = await readStatus(host);
    expect(wrong.config.state).toBe("wrong");
    expect(wrong.config.problem?.what).toContain("is not valid JSON");
});

test("the status says whether the model server answers and has the model", async () => {
    saveConfig(host, config);
    const status = await readStatus(host);
    expect(status.config.state).toBe("right");
    expect(status.projectsDir).toBe("/srv/projects");
    expect(status.model).toEqual({
        name: "gemma4:e4b",
        serverKind: "ollama",
        url: `http://127.0.0.1:${config.model.port}`,
        answers: true,
        present: true,
    });

    saveConfig(host, { ...config, model: { ...config.model, name: "other" } });
    expect((await readStatus(host)).model?.present).toBe(false);

    await modelServer.stop(true);
    expect((await readStatus(host)).model?.answers).toBe(false);
});

test("the status sees a change since the last up, also one made by hand", () => {
    expect(changedSinceLastUp(host, config)).toBe(false);

    fs.mkdirSync(path.join(tempDir, "local-llm", "run"), { recursive: true });
    saveLastUpSettings(host, config);
    expect(changedSinceLastUp(host, config)).toBe(false);
    expect(changedSinceLastUp(host, { ...config, rulesFile: "/srv/rules.md" })).toBe(false);
    expect(changedSinceLastUp(host, { ...config, model: { ...config.model, contextTokens: 65536 } })).toBe(true);
});

test("each system opens the browser its own way", () => {
    const wslHost: HostInfo = { ...linuxHost, env: { WSL_DISTRO_NAME: "Ubuntu" } };
    expect(browserCommand(linuxHost, "http://x")).toEqual(["xdg-open", "http://x"]);
    expect(browserCommand(macHost, "http://x")).toEqual(["open", "http://x"]);
    expect(browserCommand(windowsHost, "http://x")[0]).toBe("rundll32.exe");
    expect(browserCommand(wslHost, "http://x")[0]).toBe("/mnt/c/Windows/System32/rundll32.exe");

    expect(pageAddress(linuxHost, 4000, "abc")).toBe("http://127.0.0.1:4000/#token=abc");
    expect(pageAddress(wslHost, 4000, "abc")).toBe("http://localhost:4000/#token=abc");
});
