import { afterEach, expect, test } from "bun:test";
import { downloadOllamaModel, isCloudModelName, type DownloadProgress } from "../src/model-download.ts";
import { HarnessError } from "../src/output.ts";

let server: ReturnType<typeof Bun.serve> | null = null;

afterEach(async () => {
    await server?.stop(true);
    server = null;
});

// A stand-in for Ollama that answers /api/pull with these pieces of text.
function startOllama(pieces: string[], status = 200): string {
    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
            const body = new ReadableStream({
                async start(controller) {
                    for (const piece of pieces) {
                        controller.enqueue(new TextEncoder().encode(piece));
                        await Bun.sleep(5);
                    }
                    controller.close();
                },
            });
            return new Response(body, { status });
        },
    });
    return `http://127.0.0.1:${server.port}`;
}

async function failedDownload(url: string, name: string): Promise<HarnessError> {
    try {
        await downloadOllamaModel(url, name, () => {});
    } catch (error) {
        if (error instanceof HarnessError) {
            return error;
        }
        throw error;
    }
    throw new Error("the download did not fail");
}

test("the progress adds up the files of the model, also when a line arrives in pieces", async () => {
    const url = startOllama([
        '{"status":"pulling manifest"}\n{"status":"pulling a","digest":"a","total":100,"comp',
        'leted":40}\n{"status":"pulling a","digest":"a","total":100,"completed":100}\n',
        '{"status":"pulling b","digest":"b","total":10}\n{"status":"success"}\n',
    ]);
    const reports: DownloadProgress[] = [];
    await downloadOllamaModel(url, "gemma4:e4b", (progress) => reports.push(progress));
    expect(reports).toEqual([
        { status: "pulling manifest", completedBytes: 0, totalBytes: 0 },
        { status: "pulling a", completedBytes: 40, totalBytes: 100 },
        { status: "pulling a", completedBytes: 100, totalBytes: 100 },
        { status: "pulling b", completedBytes: 100, totalBytes: 110 },
        { status: "success", completedBytes: 100, totalBytes: 110 },
    ]);
});

test("a name that Ollama does not know gives an error with a fix", async () => {
    const url = startOllama(['{"status":"pulling manifest"}\n{"error":"pull model manifest: file does not exist"}\n']);
    const error = await failedDownload(url, "gemma4:e4");
    expect(error.what).toBe("Ollama's library has no model gemma4:e4");
    expect(error.fix).toContain("ollama.com/library");
});

test("an answer that ends early, an error status and a stopped server are errors", async () => {
    const early = await failedDownload(startOllama(['{"status":"pulling manifest"}\n']), "gemma4:e4b");
    expect(early.what).toContain("stopped before the model was complete");
    await server?.stop(true);

    const refused = await failedDownload(startOllama(["no space left on device"], 500), "gemma4:e4b");
    expect(refused.what).toContain("500: no space left on device");
    await server?.stop(true);

    const stopped = await failedDownload(`http://127.0.0.1:${server?.port ?? 1}`, "gemma4:e4b");
    expect(stopped.what).toStartWith("could not download gemma4:e4b");
});

test("an abort stops the download", async () => {
    const url = startOllama(['{"status":"pulling manifest"}\n', '{"status":"pulling a"}\n', '{"status":"success"}\n']);
    const controller = new AbortController();
    const download = downloadOllamaModel(url, "gemma4:e4b", () => controller.abort(), controller.signal);
    await expect(download).rejects.toThrow(/abort/i);
});

test("a cloud model is refused before any request", async () => {
    expect(isCloudModelName("kimi-k2.6:cloud")).toBe(true);
    expect(isCloudModelName("gpt-oss:120b-cloud")).toBe(true);
    expect(isCloudModelName("gemma4:e4b")).toBe(false);
    expect(isCloudModelName("cloud")).toBe(false);
    const error = await failedDownload("http://127.0.0.1:1", "kimi-k2.6:cloud");
    expect(error.what).toContain("runs on ollama.com");
});
