import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import type { CommandResult } from "../src/process-runner.ts";
import { BUILT_SERVICES, parseDockerSize, readBuilds, releasedCacheIds, removeBuilds } from "../src/ui/builds.ts";
import { describeBuild, describeBuildGroups, describeCache, describeRemoval, formatSize } from "../ui/system-text.js";

const OLD_AGENT = "sha256:aaa";
const OLD_RELAY = "sha256:bbb";
const FOREIGN = "sha256:ccc";

function cacheEntry(id: string, shared: boolean, size: string): Record<string, string> {
    return { ID: id, Shared: String(shared), Size: size };
}

const IMAGES = [
    { ID: OLD_AGENT, UniqueSize: "1.5GB", Containers: "0" },
    { ID: OLD_RELAY, UniqueSize: "N/A", Containers: "1" },
    { ID: FOREIGN, UniqueSize: "2GB", Containers: "0" },
];
const CACHE_BEFORE = [cacheEntry("old", true, "1.5GB"), cacheEntry("current", true, "1GB"), cacheEntry("webshop", false, "300MB")];
const CACHE_AFTER = [cacheEntry("old", false, "1.5GB"), cacheEntry("current", true, "1GB"), cacheEntry("webshop", false, "300MB")];

// Answers as Docker with the images and cache above, and remembers what is removed.
function fakeDocker(removals: string[][]): (command: string, args: string[]) => Promise<CommandResult> {
    return async (_command, args) => {
        let stdout = "";
        if (args[0] === "system") {
            const cache = removals.length === 0 ? CACHE_BEFORE : CACHE_AFTER;
            stdout = JSON.stringify({ Images: IMAGES, BuildCache: cache });
        } else if (args[0] === "images") {
            expect(args).toContain("dangling=true");
            expect(args).toContain("label=com.docker.compose.project=local-llm");
            stdout = `${OLD_AGENT}\n${OLD_RELAY}\n${FOREIGN}\n`;
        } else if (args[0] === "image") {
            stdout = `${OLD_AGENT} 2026-12-29T10:00:00Z opencode\n${OLD_RELAY} 2026-12-30T10:00:00Z relay\n${FOREIGN} 2026-12-30T10:00:00Z shop\n`;
        } else {
            removals.push(args);
        }
        return { status: 0, stdout, stderr: "" };
    };
}

test("the old builds are those of the services of Local-LLM", async () => {
    expect(await readBuilds(fakeDocker([]))).toEqual({
        oldBuilds: [
            { id: OLD_RELAY, service: "relay", createdAt: "2026-12-30T10:00:00Z", uniqueBytes: null, isInUse: true },
            { id: OLD_AGENT, service: "opencode", createdAt: "2026-12-29T10:00:00Z", uniqueBytes: 1.5e9, isInUse: false },
        ],
        unusedCacheBytes: 300e6,
    });
});

test("removing a build also removes the layers that only it held, and nothing else", async () => {
    const removals: string[][] = [];
    await removeBuilds([OLD_AGENT], fakeDocker(removals));
    expect(removals).toEqual([
        ["rmi", OLD_AGENT],
        ["builder", "prune", "--all", "--force", "--filter", "id~=^(old)$"],
    ]);
});

test("a build in use, of another project or unknown is not removed, and nothing with it", async () => {
    for (const ids of [[OLD_RELAY], [FOREIGN], ["sha256:unknown"], [OLD_AGENT, FOREIGN], ["--force"], []]) {
        const removals: string[][] = [];
        await expect(removeBuilds(ids, fakeDocker(removals))).rejects.toThrow("nothing was removed");
        expect(removals).toEqual([]);
    }
});

test("a layer that was free before, or that another image still holds, is not released", () => {
    const before = [{ id: "a", isShared: true, bytes: 1 }, { id: "b", isShared: true, bytes: 1 }, { id: "c", isShared: false, bytes: 1 }];
    const after = [{ id: "a", isShared: false, bytes: 1 }, { id: "b", isShared: true, bytes: 1 }, { id: "c", isShared: false, bytes: 1 }, { id: "new", isShared: false, bytes: 1 }];
    expect(releasedCacheIds(before, after)).toEqual(["a"]);
});

test("a size is read as Docker prints it", () => {
    expect(["0B", "4.096kB", "38.3MB", "1.91GB"].map(parseDockerSize)).toEqual([0, 4096, 38.3e6, 1.91e9]);
    expect(parseDockerSize("N/A")).toBeNull();
});

test("each service with a build in compose.yaml is known", () => {
    const compose = fs.readFileSync(path.resolve(import.meta.dir, "..", "..", "compose.yaml"), "utf8");
    const services: string[] = [];
    let serviceName = "";
    for (const line of compose.split("\n")) {
        const nameMatch = /^ {2}([a-z-]+):$/.exec(line);
        if (nameMatch !== null) {
            serviceName = nameMatch[1];
        }
        if (line.startsWith("    build:")) {
            services.push(serviceName);
        }
    }
    expect(services.toSorted()).toEqual(BUILT_SERVICES.toSorted());
});

test("the page says in Dutch what goes away", () => {
    const build = { id: "a", service: "opencode", createdAt: "2026-12-29T10:00:00Z", uniqueBytes: 1.5 * 1024 ** 3, isInUse: false };
    expect(describeBuild(build).name).toBe("Agent");
    expect(describeBuild(build).detail).toContain("1,5 GB");
    expect(describeBuild({ ...build, isInUse: true }).detail).toContain("gebruikt deze build nog");
    expect(describeBuild({ ...build, uniqueBytes: null }).detail).toContain("niet bekend");
    expect(describeRemoval([build, { ...build, uniqueBytes: null }])).toContain("minstens 1,5 GB");
    const relay = { ...build, service: "relay" };
    expect(describeBuildGroups([build, relay, build])).toEqual(["Agent: 2 oude builds", "Doorgeefluik naar het model: 1 oude build"]);
    expect(describeBuildGroups([build])[0]).toStartWith("Agent. Van ");
    expect(describeCache(300 * 1024 ** 2)).toContain("300 MB");
    expect(describeCache(237)).toBe("");
    expect(formatSize(0)).toBe("0 MB");
});
