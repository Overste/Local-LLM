import type { CommandRunner } from "./process-runner.ts";

const NVIDIA_SMI_TIMEOUT_MS = 10000;
const MEBIBYTES_PER_GIBIBYTE = 1024;

// The memory of the largest NVIDIA graphics card in whole gigabytes, such as 8 or 24. Null without
// NVIDIA's driver, which brings nvidia-smi along on Windows, in WSL and on Linux.
export function nvidiaMemoryGigabytes(runner: CommandRunner): number | null {
    const result = runner(
        "nvidia-smi",
        ["--query-gpu=memory.total", "--format=csv,noheader,nounits"],
        { timeoutMs: NVIDIA_SMI_TIMEOUT_MS },
    );
    if (result.status !== 0) {
        return null;
    }

    // One line per card, in MiB. A card of 24 GB reports a little less, such as 24564.
    let largest: number | null = null;
    for (const line of result.stdout.split("\n")) {
        const mebibytes = Number.parseInt(line.trim(), 10);
        if (Number.isNaN(mebibytes)) {
            continue;
        }
        const gigabytes = Math.round(mebibytes / MEBIBYTES_PER_GIBIBYTE);
        if (largest === null || gigabytes > largest) {
            largest = gigabytes;
        }
    }
    return largest;
}
