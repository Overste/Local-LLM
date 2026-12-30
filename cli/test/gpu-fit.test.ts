import { expect, test } from "bun:test";
import {
    contextCandidates,
    cpuPercent,
    fitsOnGpu,
    GPU_CHECK_MODEL_NAME,
    largestContextOnGpu,
    loadAndReadGpuUse,
    parseLoadedModel,
} from "../src/gpu-fit.ts";

test("contextCandidates halves down to 8192 tokens", () => {
    expect(contextCandidates(65536)).toEqual([65536, 32768, 16384, 8192]);
    expect(contextCandidates(8192)).toEqual([8192]);
    expect(contextCandidates(4096)).toEqual([4096]);
});

test("parseLoadedModel finds the model with or without :latest", () => {
    const body = {
        models: [
            { name: "other:latest", size: 1, size_vram: 1 },
            { name: `${GPU_CHECK_MODEL_NAME}:latest`, size: 8_000, size_vram: 6_000 },
        ],
    };
    expect(parseLoadedModel(body, GPU_CHECK_MODEL_NAME)).toEqual({ sizeBytes: 8_000, vramBytes: 6_000 });
    expect(parseLoadedModel(body, "missing")).toBeNull();
    expect(parseLoadedModel({ models: [{ name: "x:1", size: 1 }] }, "x:1")).toBeNull();
});

test("fitsOnGpu and cpuPercent", () => {
    expect(fitsOnGpu({ sizeBytes: 100, vramBytes: 100 })).toBe(true);
    expect(fitsOnGpu({ sizeBytes: 100, vramBytes: 70 })).toBe(false);
    expect(cpuPercent({ sizeBytes: 100, vramBytes: 70 })).toBe(30);
});

// A fake Ollama whose GPU holds 6 GB weights plus 1 GB per 16384 tokens of context, up to 8 GB.
function startFakeOllama(vramLimitBytes: number): { url: string; requests: string[]; stop: () => void } {
    const requests: string[] = [];
    let loadedContext = 0;
    const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
            const path = new URL(request.url).pathname;
            requests.push(`${request.method} ${path}`);
            if (path === "/api/create") {
                const body = (await request.json()) as { parameters: { num_ctx: number } };
                loadedContext = body.parameters.num_ctx;
                return Response.json({ status: "success" });
            }
            if (path === "/api/generate" || path === "/api/delete") {
                return Response.json({});
            }
            if (path === "/api/ps") {
                const size = 6e9 + (loadedContext / 16384) * 1e9;
                const sizeVram = Math.min(size, vramLimitBytes);
                return Response.json({ models: [{ name: `${GPU_CHECK_MODEL_NAME}:latest`, size, size_vram: sizeVram }] });
            }
            return new Response("not found", { status: 404 });
        },
    });
    return { url: `http://127.0.0.1:${server.port}`, requests, stop: () => server.stop(true) };
}

test("largestContextOnGpu returns the first context that fits and deletes its model", async () => {
    const fake = startFakeOllama(8e9);
    try {
        const fit = await largestContextOnGpu(fake.url, "qwen3.5:9b", {}, 65536, () => {});
        expect(fit).toEqual({ kind: "fits", contextTokens: 32768 });
        expect(fake.requests.at(-1)).toBe("DELETE /api/delete");
    } finally {
        fake.stop();
    }
});

test("largestContextOnGpu reports a model that never fits", async () => {
    const fake = startFakeOllama(5e9);
    try {
        const fit = await largestContextOnGpu(fake.url, "qwen3.5:9b", {}, 16384, () => {});
        expect(fit.kind).toBe("too-large");
    } finally {
        fake.stop();
    }
});

test("largestContextOnGpu reports a machine without GPU", async () => {
    const fake = startFakeOllama(0);
    try {
        expect(await largestContextOnGpu(fake.url, "qwen3.5:9b", {}, 32768, () => {})).toEqual({ kind: "no-gpu" });
    } finally {
        fake.stop();
    }
});

test("largestContextOnGpu reports a server error as unknown", async () => {
    const fit = await largestContextOnGpu("http://127.0.0.1:9", "qwen3.5:9b", {}, 32768, () => {});
    expect(fit.kind).toBe("unknown");
});

test("loadAndReadGpuUse loads the model with a prompt before it reads its size", async () => {
    let loadedModel = "";
    const server = Bun.serve({
        port: 0,
        async fetch(request) {
            if (new URL(request.url).pathname === "/api/generate") {
                const body = (await request.json()) as { model: string; prompt?: string };
                if (body.prompt !== undefined) {
                    loadedModel = body.model;
                }
                return Response.json({});
            }
            return Response.json({ models: [{ name: `${loadedModel}:latest`, size: 200, size_vram: 150 }] });
        },
    });
    try {
        const use = await loadAndReadGpuUse(`http://127.0.0.1:${server.port}`, "agent");
        expect(use).toEqual({ sizeBytes: 200, vramBytes: 150 });
        expect(fitsOnGpu(use)).toBe(false);
    } finally {
        await server.stop(true);
    }
});
