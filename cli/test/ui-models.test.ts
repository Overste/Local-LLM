import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { builtModelNames, loadOwnConfig, parseConfig, saveConfig, type HarnessConfig } from "../src/config.ts";
import type { HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { ModelManager } from "../src/ui/models.ts";
import { listVersions, parseSearchPage, parseVersionsPage, searchModels } from "../src/ui/model-search.ts";
import {
    ANY_SIZE,
    describeDownload,
    describeFoundModel,
    describeModel,
    FITS_GPU,
    isFullModelName,
    searchAddress,
    searchError,
    sizeChoices,
    suggestionAddress,
    versionsOfSize,
} from "../ui/models-text.js";
import { linuxHost } from "./hosts.ts";

const GIGABYTE = 1_000_000_000;
const cardOf8Gigabytes: CommandRunner = () => ({ status: 0, stdout: "8192\n", stderr: "" });

let tempDir = "";
let host: HostInfo;
let config: HarnessConfig;
let ollama: Bun.Server<undefined>;
let removedNames: string[] = [];
// Sends the rest of a download, or ends it.
let pull: ReadableStreamDefaultController<string>;

beforeEach(() => {
    removedNames = [];
    ollama = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
            const urlPath = new URL(request.url).pathname;
            if (urlPath === "/api/pull") {
                return new Response(new ReadableStream({ start: (controller) => void (pull = controller) }) as ReadableStream);
            }
            if (urlPath === "/api/delete") {
                removedNames.push(((await request.json()) as { model: string }).model);
                return new Response("");
            }
            return Response.json({
                models: [
                    { name: "qwen3.5:9b", size: 6.6 * GIGABYTE },
                    { name: "agent:latest", size: 9 * GIGABYTE },
                    { name: "gemma4:e4b", size: 9 * GIGABYTE },
                ],
            });
        },
    });
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-models-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: tempDir, XDG_DATA_HOME: tempDir } };
    const value = {
        projectsDir: "/srv/projects",
        model: { serverKind: "ollama", port: ollama.port, name: "agent", contextTokens: 32768, ollamaBase: "gemma4:e4b" },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
    };
    config = parseConfig(value, "config.json", host);
    saveConfig(host, config);
});

afterEach(async () => {
    await ollama.stop(true);
    fs.rmSync(tempDir, { recursive: true, force: true });
});

async function waitUntil(condition: () => Promise<boolean>): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        if (await condition()) {
            return;
        }
        await Bun.sleep(5);
    }
    throw new Error("this did not happen in time");
}

test("the list has the models of Ollama without the one that up builds", async () => {
    const models = await new ModelManager(host, cardOf8Gigabytes).read();
    expect(models.installed).toEqual([
        { name: "gemma4:e4b", gigabytes: 9, isChosen: true },
        { name: "qwen3.5:9b", gigabytes: 6.6, isChosen: false },
    ]);
    expect(models.gpuGigabytes).toBe(8);
    expect(models.suggested.length).toBeGreaterThan(0);
});

test("the models of the profiles are in use too, and the chosen profile decides which one is chosen", async () => {
    saveConfig(host, { ...config, profile: "small", profiles: { small: { model: { ollamaBase: "qwen3.5:9b" } } } });
    const manager = new ModelManager(host, cardOf8Gigabytes);
    expect((await manager.read()).installed).toEqual([
        { name: "gemma4:e4b", gigabytes: 9, isChosen: false },
        { name: "qwen3.5:9b", gigabytes: 6.6, isChosen: true },
    ]);
    for (const name of ["gemma4:e4b", "qwen3.5:9b", "agent-small"]) {
        expect(manager.remove(name)).rejects.toThrow("the agent uses");
    }
});

test("the card of this computer says nothing about a model on another one", async () => {
    saveConfig(host, { ...config, tunnel: { sshHost: "server", sshKey: "/key", useAgent: false, remotePort: null } });
    expect((await new ModelManager(host, cardOf8Gigabytes).read()).gpuGigabytes).toBeNull();
});

test("another server than Ollama has no models to manage", async () => {
    saveConfig(host, { ...config, model: { ...config.model, serverKind: "openai-compatible" } });
    const manager = new ModelManager(host, cardOf8Gigabytes);
    expect(await manager.read()).toMatchObject({ usesOllama: false, installed: null });
    expect(() => manager.startDownload("gemma4:e4b")).toThrow("another model server");
    expect(manager.remove("qwen3.5:9b")).rejects.toThrow("another model server");
});

test("a download shows its progress, can be paused, and goes on", async () => {
    const manager = new ModelManager(host, cardOf8Gigabytes);
    manager.startDownload("gpt-oss:20b");
    expect(() => manager.startDownload("qwen3.5:4b")).toThrow("still downloading");
    await waitUntil(async () => pull !== undefined);
    pull.enqueue('{"status":"pulling","digest":"a","total":100,"completed":40}\n');
    await waitUntil(async () => (await manager.read()).download?.completedBytes === 40);
    expect((await manager.read()).download).toMatchObject({ name: "gpt-oss:20b", state: "running", totalBytes: 100 });

    manager.pauseDownload();
    await waitUntil(async () => (await manager.read()).download?.state === "paused");
    expect(manager.isDownloading()).toBe(false);

    const pausedPull = pull;
    manager.startDownload("gpt-oss:20b");
    await waitUntil(async () => pull !== pausedPull);
    pull.enqueue('{"status":"success"}\n');
    pull.close();
    await waitUntil(async () => (await manager.read()).download?.state === "finished");

    await manager.remove("gpt-oss:20b");
    expect((await manager.read()).download).toBeNull();
});

test("a download of a cloud model fails with the reason", async () => {
    const manager = new ModelManager(host, cardOf8Gigabytes);
    manager.startDownload("gpt-oss:120b-cloud");
    await waitUntil(async () => !manager.isDownloading());
    const download = (await manager.read()).download;
    expect(download?.state).toBe("failed");
    expect(download?.problem).toContain("runs on ollama.com");
});

test("a model that the agent uses is not removed", async () => {
    const manager = new ModelManager(host, cardOf8Gigabytes);
    for (const name of ["gemma4:e4b", "agent", "agent:latest"]) {
        expect(manager.remove(name)).rejects.toThrow("the agent uses");
    }
    await manager.remove("qwen3.5:9b");
    expect(removedNames).toEqual(["qwen3.5:9b"]);
});

test("a search page gives each model once, with what it can do", () => {
    const html = `
        <label>vision</label><label>thinking</label>
        <a href="/library/qwen3.8" class="x">Qwen</a>
        <a href="/library/qwen3.8"><p>A model with vision and thinking.</p><span class="tag">tools</span><span> thinking </span><span>9b</span></a>
        <li><a href="/library/qwen4">4</a>
        <a href="/someone/other">other</a><a href="/library">all</a></li><label>vision</label>`;
    expect(parseSearchPage(html)).toEqual([
        { name: "qwen3.8", abilities: ["tools", "thinking"] },
        { name: "qwen4", abilities: null },
    ]);
    expect(parseSearchPage("<p>No models found</p>")).toEqual([]);
});

test("a page with versions gives the size of each, without those in the cloud", () => {
    const html = `
        <a href="/library/qwen3.5:latest" class="md:hidden"><p>qwen3.5:latest</p></a>
        <a href="/library/qwen3.5:latest">qwen3.5:latest</a><p class="w-2">6.6GB</p><p>256K</p>
        <a href="/library/qwen3.5:0.8b">qwen3.5:0.8b</a><p>988 MB</p>
        <a href="/library/qwen3.5:cloud">qwen3.5:cloud</a><p>-</p>
        <a href="/library/qwen3.5:odd">qwen3.5:odd</a><p>-</p>`;
    expect(parseVersionsPage(html)).toEqual([
        { name: "qwen3.5:latest", downloadGigabytes: 6.6 },
        { name: "qwen3.5:0.8b", downloadGigabytes: 0.988 },
        { name: "qwen3.5:odd", downloadGigabytes: null },
    ]);
});

test("a search sends the words safely, and names a site that fails", async () => {
    const requestedUrls: string[] = [];
    const library = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
            requestedUrls.push(request.url.slice(request.url.indexOf("/", 8)));
            return new Response('<a href="/library/qwen4:9b">', { status: request.url.includes("broken") ? 500 : 200 });
        },
    });
    const libraryUrl = `http://127.0.0.1:${library.port}`;
    await searchModels("a&c=b", ["vision"], libraryUrl);
    expect(await listVersions("qwen4", libraryUrl)).toEqual([{ name: "qwen4:9b", downloadGigabytes: null }]);
    expect(requestedUrls).toEqual(["/search?q=a%26c%3Db&c=tools&c=vision", "/library/qwen4/tags"]);
    expect(searchModels("broken", [], libraryUrl)).rejects.toThrow("answered 500");
    expect(listVersions("../search", libraryUrl)).rejects.toThrow("not the name");
    await library.stop(true);
});

test("a search leaves out a model without the asked abilities, but keeps one without known abilities", async () => {
    const html = `
        <a href="/library/sees"><i>tools</i><i>vision</i></a>
        <a href="/library/blind"><i>tools</i></a>
        <a href="/library/no-tools"><i>vision</i></a>
        <a href="/library/unknown"></a>`;
    const library = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(html) });
    const libraryUrl = `http://127.0.0.1:${library.port}`;
    expect((await searchModels("", ["vision"], libraryUrl)).map(({ name }) => name)).toEqual(["sees", "unknown"]);
    expect((await searchModels("", [], libraryUrl)).map(({ name }) => name)).toEqual(["sees", "blind", "unknown"]);
    expect(searchModels("", ["code"], libraryUrl)).rejects.toThrow("not an ability");
    await library.stop(true);
});

test("the filter on size keeps the versions that fit", () => {
    const suggested = [{ name: "m:9b", downloadGigabytes: 6, gpuGigabytes: 12 }];
    const models = { suggested, gpuGigabytes: 10 };
    const versions = [
        { name: "m:4b", downloadGigabytes: 3 },
        // Measured: it needs more than its size.
        { name: "m:9b", downloadGigabytes: 6 },
        { name: "m:14b", downloadGigabytes: 9 },
        { name: "m:odd", downloadGigabytes: null },
    ];
    const namesOfSize = (size: string) => versionsOfSize(versions, size, models).map(({ name }: { name: string }) => name);
    expect(namesOfSize(ANY_SIZE)).toEqual(["m:4b", "m:9b", "m:14b", "m:odd"]);
    expect(namesOfSize(FITS_GPU)).toEqual(["m:4b"]);
    expect(namesOfSize("8")).toEqual(["m:4b", "m:9b"]);
    expect(sizeChoices(10).map(({ value }) => value)).toEqual([ANY_SIZE, FITS_GPU, "8", "16", "32", "64"]);
    expect(sizeChoices(null).map(({ value }) => value)).not.toContain(FITS_GPU);
});

test("a found model says what it can do and how large its versions are", () => {
    const versions = [{ name: "m:4b", downloadGigabytes: 3.4 }, { name: "m:14b", downloadGigabytes: 9 }];
    expect(describeFoundModel(["tools", "thinking", "vision"], versions)).toBe("Kan nadenken en afbeeldingen bekijken. 2 versies, van 3,4 GB tot 9 GB.");
    expect(describeFoundModel(["tools"], versions.slice(0, 1))).toBe("1 versie van 3,4 GB.");
    expect(describeFoundModel(["tools", "vision"], undefined)).toBe("Kan afbeeldingen bekijken.");
    expect(describeFoundModel(null, undefined)).toContain("niet bekend");
});

test("the page says in Dutch whether a model fits", () => {
    const suggested = [{ name: "qwen3.5:9b", downloadGigabytes: 6.6, gpuGigabytes: 12 }];
    const models = { suggested, gpuGigabytes: 8 };
    // The measured need counts, not the size of the download.
    expect(describeModel("qwen3.5:9b", 5, models)).toBe("5 GB. Past waarschijnlijk niet helemaal in je GPU en is dan traag.");
    expect(describeModel("other:4b", 3.4, models)).toBe("3,4 GB. Past waarschijnlijk in je GPU.");
    expect(describeModel("other:4b", 3.4, { suggested, gpuGigabytes: null })).toBe("3,4 GB.");
    expect(describeModel("qwen3.5:9b", 6.6, { suggested, gpuGigabytes: null })).toContain("met 12 GB of meer");
    expect(describeModel("other:4b", null, models)).toBe("De grootte is niet bekend.");
});

test("the page says in Dutch how far a download is", () => {
    const download = { name: "m:1b", state: "running", completedBytes: 1.5 * GIGABYTE, totalBytes: 6 * GIGABYTE, problem: null };
    expect(describeDownload(download)).toBe("m:1b downloaden: 1,5 GB van 6 GB.");
    expect(describeDownload({ ...download, completedBytes: 0, totalBytes: 0 })).toContain("begint");
    expect(describeDownload({ ...download, state: "paused" })).toContain("gepauzeerd bij 1,5 GB");
    expect(describeDownload({ ...download, state: "failed", problem: "no space" })).toContain("no space");
});

test("a search for a cloud model gives an error, one for nothing does not, and a full name needs no search", () => {
    expect(searchError("")).toBe("");
    expect(searchError("gpt-oss:120b-cloud")).toContain("ollama.com");
    expect(searchError("glm:cloud")).toContain("ollama.com");
    expect(searchError("cloud")).toBe("");
    expect(isFullModelName("gemma4:e4b")).toBe(true);
    expect(isFullModelName("qwen")).toBe(false);
});

test("suggestions are models, or the versions of a model after its name", () => {
    expect(suggestionAddress("q")).toBeNull();
    expect(suggestionAddress("qwen 3")).toBe("/api/models/search?text=qwen+3");
    expect(searchAddress("qwen", ["vision", "thinking"])).toBe("/api/models/search?text=qwen&ability=vision&ability=thinking");
    expect(suggestionAddress("gemma4:")).toBe("/api/models/versions?name=gemma4");
    expect(suggestionAddress("gemma4:e4")).toBe("/api/models/versions?name=gemma4");
    expect(suggestionAddress("gpt-oss:120b-cloud")).toBeNull();
    expect(suggestionAddress("hf.co/someone/model:Q4")).toBeNull();
});

test("the model of the review cannot be removed", async () => {
    saveConfig(host, { ...config, harness: { ...config.harness, review: { ...config.harness.review, model: "qwen3.5:9b" } } });
    expect(new ModelManager(host, cardOf8Gigabytes).remove("qwen3.5:9b")).rejects.toThrow("the agent uses");
});

test("the list leaves out the model that up builds for the review", async () => {
    saveConfig(host, { ...config, model: { ...config.model, name: "coder" }, harness: { ...config.harness, review: { ...config.harness.review, model: "gemma4:e4b" } } });
    expect(builtModelNames(loadOwnConfig(host), host)).toEqual(["coder", "coder-review"]);
});
