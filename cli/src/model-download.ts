// Downloads a model with Ollama's /api/pull. Only the CLI calls it, on this computer: the proxy does not
// pass this endpoint on, so the container cannot download anything.
import { HarnessError } from "./output.ts";

export interface DownloadProgress {
    // What Ollama is doing, such as "verifying sha256 digest".
    status: string;
    completedBytes: number;
    // Grows at the start: Ollama names each file of the model when it begins with it.
    totalBytes: number;
}

// One line of the answer of /api/pull.
interface PullStatus {
    status?: string;
    digest?: string;
    total?: number;
    completed?: number;
    error?: string;
}

interface FileProgress {
    completedBytes: number;
    totalBytes: number;
}

// Ollama runs such a model on ollama.com, so your code would leave this computer. The tag is "cloud", or
// ends in "-cloud", as in gpt-oss:120b-cloud.
export function isCloudModelName(name: string): boolean {
    const tag = name.split(":").at(-1) ?? "";
    return name.includes(":") && (tag === "cloud" || tag.endsWith("-cloud"));
}

function downloadError(name: string, problem: string): HarnessError {
    if (problem.includes("file does not exist")) {
        return new HarnessError(`Ollama's library has no model ${name}`, "look up the exact name on https://ollama.com/library");
    }
    return new HarnessError(
        `could not download ${name}: ${problem}`,
        "try again: Ollama goes on with the part that it already has",
    );
}

// Splits the answer into its lines, one JSON object each. A line can arrive in several pieces.
async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    let unfinishedLine = "";
    for await (const chunk of body) {
        const lines = (unfinishedLine + decoder.decode(chunk, { stream: true })).split("\n");
        unfinishedLine = lines.pop() ?? "";
        yield* lines;
    }
    yield unfinishedLine;
}

function sumOfFiles(files: Map<string, FileProgress>, status: string): DownloadProgress {
    let completedBytes = 0;
    let totalBytes = 0;
    for (const file of files.values()) {
        completedBytes += file.completedBytes;
        totalBytes += file.totalBytes;
    }
    return { status, completedBytes, totalBytes };
}

async function readPullAnswer(body: ReadableStream<Uint8Array>, name: string, report: (progress: DownloadProgress) => void): Promise<void> {
    const files = new Map<string, FileProgress>();
    let finished = false;
    for await (const line of readLines(body)) {
        if (line.trim() === "") {
            continue;
        }
        const update = JSON.parse(line) as PullStatus;
        if (update.error !== undefined) {
            throw downloadError(name, update.error);
        }
        if (update.digest !== undefined && update.total !== undefined) {
            files.set(update.digest, { completedBytes: update.completed ?? 0, totalBytes: update.total });
        }
        const status = update.status ?? "";
        finished = status === "success";
        report(sumOfFiles(files, status));
    }
    if (!finished) {
        throw downloadError(name, "Ollama stopped before the model was complete");
    }
}

// Prints nothing: the caller shows the progress. An abort of the signal stops the download with the
// signal's own error, and Ollama keeps the part that it has.
export async function downloadOllamaModel(
    serverUrl: string,
    name: string,
    report: (progress: DownloadProgress) => void,
    signal?: AbortSignal,
): Promise<void> {
    if (isCloudModelName(name)) {
        throw new HarnessError(`${name} runs on ollama.com, not on this computer`, "choose a model without cloud in its tag");
    }

    try {
        const response = await fetch(`${serverUrl}/api/pull`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: name }),
            signal,
            // Bun gives up after 5 minutes without data, and checking a large file can take that long.
            timeout: false,
        });
        if (!response.ok || response.body === null) {
            throw downloadError(name, `Ollama answered ${response.status}: ${(await response.text()).trim()}`);
        }
        await readPullAnswer(response.body, name, report);
    } catch (error) {
        if (error instanceof HarnessError || signal?.aborted === true) {
            throw error;
        }
        const problem = error instanceof Error ? error.message : String(error);
        throw downloadError(name, problem);
    }
}
