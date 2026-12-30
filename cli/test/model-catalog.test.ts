import { expect, test } from "bun:test";
import { nvidiaMemoryGigabytes } from "../src/gpu-memory.ts";
import { MODEL_CATALOG, suggestedModel } from "../src/model-catalog.ts";
import { isCloudModelName } from "../src/model-download.ts";
import type { CommandRunner } from "../src/process-runner.ts";

function nvidiaSmi(stdout: string, status = 0): CommandRunner {
    return () => ({ status, stdout, stderr: "" });
}

test("the suggestion is the largest model for the graphics card", () => {
    expect(suggestedModel(8).name).toBe("gemma4:e4b");
    expect(suggestedModel(12).name).toBe("qwen3.5:9b");
    expect(suggestedModel(16).name).toBe("gpt-oss:20b");
    expect(suggestedModel(24).name).toBe("qwen3.8:27b-q4_K_M");
    expect(suggestedModel(48).name).toBe("qwen3.8:27b-q4_K_M");
});

test("without a known graphics card, or with a small one, the suggestion is the smallest model", () => {
    expect(suggestedModel(null).name).toBe("gemma4:e4b");
    expect(suggestedModel(4).name).toBe("gemma4:e4b");
});

test("the list goes from small to large and holds no cloud model", () => {
    const memoryNeeds = MODEL_CATALOG.map((model) => model.gpuGigabytes);
    expect(memoryNeeds).toEqual([...memoryNeeds].sort((first, second) => first - second));
    expect(MODEL_CATALOG.some((model) => isCloudModelName(model.name))).toBe(false);
});

test("nvidia-smi gives the memory in whole gigabytes, of the largest card", () => {
    expect(nvidiaMemoryGigabytes(nvidiaSmi("8188\n"))).toBe(8);
    expect(nvidiaMemoryGigabytes(nvidiaSmi("8188\r\n24564\r\n"))).toBe(24);
    expect(nvidiaMemoryGigabytes(nvidiaSmi("[N/A]\n"))).toBeNull();
    expect(nvidiaMemoryGigabytes(nvidiaSmi("", 127))).toBeNull();
});
