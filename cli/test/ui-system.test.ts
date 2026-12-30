import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseConfig, saveConfig, type HarnessConfig } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import { parseContainers, parseGraphicsCards, parseLoadedModels, readSystem } from "../src/ui/system.ts";
import { describeContainer, describeLoadedModel, describeUse } from "../ui/system-text.js";
import { linuxHost } from "./hosts.ts";

const GIGABYTE = 1024 ** 3;

let tempDir = "";
let host: HostInfo;
let config: HarnessConfig;

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-system-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: tempDir, XDG_DATA_HOME: tempDir } };
    const value = {
        projectsDir: "/srv/projects",
        model: { serverKind: "ollama", port: 1, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b" },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
    };
    config = parseConfig(value, "config.json", host);
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

test("each NVIDIA card has its memory, also when it does not tell how busy it is", () => {
    const stdout = "NVIDIA GeForce RTX 4090, 24564, 1200, 3\nTesla K80, 11441, 0, [N/A]\nBroken, [N/A], [N/A], 0\n";
    const cards = parseGraphicsCards({ status: 0, stdout, stderr: "" });
    expect(cards.map((card) => card.name)).toEqual(["NVIDIA GeForce RTX 4090", "Tesla K80"]);
    expect(cards[0].memory).toEqual({ usedBytes: 1200 * 1024 ** 2, totalBytes: 24564 * 1024 ** 2 });
    expect(cards.map((card) => card.busyPercent)).toEqual([3, null]);
    expect(parseGraphicsCards({ status: 127, stdout: "", stderr: "ENOENT" })).toEqual([]);
});

test("a loaded model tells how much of it does not fit on the GPU", () => {
    const body = {
        models: [
            { name: "agent:latest", size: 10 * GIGABYTE, size_vram: 10 * GIGABYTE },
            { name: "qwen3.5:9b", size: 8 * GIGABYTE, size_vram: 6 * GIGABYTE },
            { name: "no-size" },
        ],
    };
    expect(parseLoadedModels(body, config)).toEqual([
        { name: "agent:latest", baseName: "gemma4:e4b", sizeBytes: 10 * GIGABYTE, cpuPercent: 0 },
        { name: "qwen3.5:9b", baseName: null, sizeBytes: 8 * GIGABYTE, cpuPercent: 25 },
    ]);
    expect(parseLoadedModels(null, config)).toBeNull();
});

test("the containers are those that docker ps lists, sorted by name", () => {
    const listing = { status: 0, stdout: "relay running\nollama-proxy exited\n", stderr: "" };
    expect(parseContainers(listing)).toEqual([{ service: "ollama-proxy", state: "exited" }, { service: "relay", state: "running" }]);
    expect(parseContainers({ status: 0, stdout: "\n", stderr: "" })).toEqual([]);
    expect(parseContainers({ status: 1, stdout: "", stderr: "off" })).toBeNull();
});

test("the system is shown without a config, and with one whose model server and folder are gone", async () => {
    const withoutConfig = await readSystem(host);
    expect(withoutConfig.disk).toBeNull();
    expect(withoutConfig.loadedModels).toBeNull();
    expect(withoutConfig.memory.totalBytes).toBeGreaterThan(withoutConfig.memory.usedBytes);

    saveConfig(host, config);
    const withConfig = await readSystem(host);
    expect(withConfig.disk).toBeNull();
    expect(withConfig.loadedModels).toBeNull();
    expect(withConfig.versions.ollama).toBeNull();
    expect(withConfig.modelIsElsewhere).toBe(false);
});

test("the system reads Ollama and the disk of the projects", async () => {
    const ollama = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
            if (request.url.endsWith("/api/version")) {
                return Response.json({ version: "0.40.26" });
            }
            return Response.json({ models: [] });
        },
    });
    // The host says Linux, so a path such as C:\\Temp is refused. "/" exists on Windows too.
    saveConfig(host, { ...config, projectsDir: "/", model: { ...config.model, port: Number(ollama.port) } });
    const system = await readSystem(host);
    await ollama.stop(true);
    expect(system.versions.ollama).toBe("0.40.26");
    expect(system.loadedModels).toEqual([]);
    expect(system.disk?.totalBytes).toBeGreaterThan(0);
});

test("the page says in Dutch what the numbers mean", () => {
    expect(describeUse({ usedBytes: 5.5 * GIGABYTE, totalBytes: 24 * GIGABYTE })).toBe("5,5 GB van 24 GB in gebruik, 19 GB vrij");
    const model = { name: "agent:latest", baseName: "gemma4:e4b", sizeBytes: 9.5 * GIGABYTE, cpuPercent: 0 };
    expect(describeLoadedModel(model)).toEqual({ name: "gemma4:e4b, voor de agent", text: "9,5 GB, past helemaal op de GPU.", isGood: true });
    expect(describeLoadedModel({ ...model, cpuPercent: 25 }).text).toContain("waarvan 25% op de processor");
    expect(describeLoadedModel({ ...model, cpuPercent: 100 }).text).toContain("helemaal op de processor");
    expect(describeContainer({ service: "relay", state: "restarting" })).toEqual({
        name: "Doorgeefluik naar het model",
        state: "Start steeds opnieuw",
        isGood: false,
    });
    expect(describeContainer({ service: "new", state: "odd" }).name).toBe("new");
});
