// The old builds of Local-LLM's own images: how much space they take, and how they go away.
import { isRecord } from "../config.ts";
import { TOOL_NAME } from "../constants.ts";
import { HarnessError } from "../output.ts";
import type { BackgroundCommandRunner } from "../process-runner.ts";

const LIST_TIMEOUT_MS = 10_000;
// Docker measures every image and volume for this.
const DISK_USE_TIMEOUT_MS = 60_000;
const REMOVE_TIMEOUT_MS = 120_000;

// The services in compose.yaml that have an image of their own.
export const BUILT_SERVICES = ["opencode", "test-runner", "relay", "tunnel"];

const UNIT_BYTES: Record<string, number> = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };

export interface OldBuild {
    id: string;
    service: string;
    createdAt: string;
    // What only this image holds. Null when Docker does not tell.
    uniqueBytes: number | null;
    // A container still uses it, such as an agent that was open during a new build.
    isInUse: boolean;
}

export interface UiBuilds {
    oldBuilds: OldBuild[];
    // The build cache that no image uses, of all projects on this computer together.
    unusedCacheBytes: number | null;
}

interface ImageUse {
    uniqueBytes: number | null;
    containerCount: number;
}

interface CacheEntry {
    id: string;
    // True while an image holds the same layer.
    isShared: boolean;
    bytes: number;
}

interface DiskUse {
    images: Map<string, ImageUse>;
    cache: CacheEntry[];
}

// Reads a size as Docker prints it, such as "1.91GB". Null for another text, such as "N/A".
export function parseDockerSize(text: string): number | null {
    const match = /^([\d.]+)([kMGT]?B)$/.exec(text);
    if (match === null) {
        return null;
    }
    return Math.round(Number.parseFloat(match[1]) * UNIT_BYTES[match[2]]);
}

// json is what docker system df --verbose prints. All its values are texts.
export function parseDiskUse(json: string): DiskUse {
    const report: unknown = JSON.parse(json);
    if (!isRecord(report) || !Array.isArray(report.Images) || !Array.isArray(report.BuildCache)) {
        throw new HarnessError("`docker system df` did not print the images and the build cache");
    }
    const images = new Map<string, ImageUse>();
    for (const image of report.Images as Record<string, string>[]) {
        images.set(image.ID, { uniqueBytes: parseDockerSize(image.UniqueSize), containerCount: Number(image.Containers) });
    }
    const cache = (report.BuildCache as Record<string, string>[]).map((entry) => ({
        id: entry.ID,
        isShared: entry.Shared === "true",
        bytes: parseDockerSize(entry.Size) ?? 0,
    }));
    return { images, cache };
}

async function runDocker(args: string[], timeoutMs: number, runner: BackgroundCommandRunner): Promise<string> {
    const result = await runner("docker", args, timeoutMs);
    if (result.status !== 0) {
        throw new HarnessError(`\`docker ${args[0]}\` failed with status ${result.status}: ${result.stderr.trim()}`);
    }
    return result.stdout;
}

async function readDiskUse(runner: BackgroundCommandRunner): Promise<DiskUse> {
    return parseDiskUse(await runDocker(["system", "df", "--verbose", "--format", "{{json .}}"], DISK_USE_TIMEOUT_MS, runner));
}

// A new build takes the name of the image, and the old one stays without a name. Docker Compose puts
// the labels on each image that it builds, so these are found by what they are, never by their name.
async function listOldBuilds(diskUse: DiskUse, runner: BackgroundCommandRunner): Promise<OldBuild[]> {
    const filters = ["--filter", "dangling=true", "--filter", `label=com.docker.compose.project=${TOOL_NAME}`];
    const listing = await runDocker(["images", "--quiet", "--no-trunc", ...filters], LIST_TIMEOUT_MS, runner);
    const ids = new Set(listing.split("\n").map((id) => id.trim()).filter((id) => id !== ""));
    if (ids.size === 0) {
        return [];
    }

    const format = '{{.Id}} {{.Created}} {{index .Config.Labels "com.docker.compose.service"}}';
    const details = await runDocker(["image", "inspect", "--format", format, ...ids], LIST_TIMEOUT_MS, runner);
    const builds: OldBuild[] = [];
    for (const line of details.trim().split("\n")) {
        const [id, createdAt, service] = line.trim().split(" ");
        // Another project can have the same name as this tool.
        if (!BUILT_SERVICES.includes(service)) {
            continue;
        }
        const use = diskUse.images.get(id);
        builds.push({
            id,
            service,
            createdAt,
            uniqueBytes: use === undefined ? null : use.uniqueBytes,
            isInUse: use !== undefined && use.containerCount > 0,
        });
    }
    return builds.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
}

export async function readBuilds(runner: BackgroundCommandRunner): Promise<UiBuilds> {
    const diskUse = await readDiskUse(runner);
    let unusedCacheBytes = 0;
    for (const entry of diskUse.cache) {
        if (!entry.isShared) {
            unusedCacheBytes += entry.bytes;
        }
    }
    return { oldBuilds: await listOldBuilds(diskUse, runner), unusedCacheBytes };
}

// The entries that an image held before, and none holds now.
export function releasedCacheIds(before: CacheEntry[], after: CacheEntry[]): string[] {
    const sharedBefore = new Set(before.filter((entry) => entry.isShared).map((entry) => entry.id));
    return after.filter((entry) => !entry.isShared && sharedBefore.has(entry.id)).map((entry) => entry.id);
}

// The build cache still holds the layers of a removed image, so removing only the image frees nothing.
// The cache is of all projects together: only the layers that were in the removed images may go.
async function removeReleasedCache(before: DiskUse, runner: BackgroundCommandRunner): Promise<void> {
    const after = await readDiskUse(runner);
    const ids = releasedCacheIds(before.cache, after.cache);
    if (ids.length === 0) {
        return;
    }
    await runDocker(["builder", "prune", "--all", "--force", "--filter", `id~=^(${ids.join("|")})$`], REMOVE_TIMEOUT_MS, runner);
}

// ids are those that the user confirmed. Each must still be an old build that nothing uses.
export async function removeBuilds(ids: string[], runner: BackgroundCommandRunner): Promise<void> {
    const before = await readDiskUse(runner);
    const removableIds = (await listOldBuilds(before, runner)).filter((build) => !build.isInUse).map((build) => build.id);
    if (ids.length === 0 || !ids.every((id) => removableIds.includes(id))) {
        throw new HarnessError("the old builds have changed since the page showed them, so nothing was removed", "look at the list again");
    }
    // Without --force, Docker refuses an image that a container started to use just now.
    await runDocker(["rmi", ...ids], REMOVE_TIMEOUT_MS, runner);
    await removeReleasedCache(before, runner);
}
