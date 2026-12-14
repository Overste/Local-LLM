import fs from "node:fs";
import { RELEASES_REPOSITORY, TOOL_NAME, TOOL_VERSION } from "./constants.ts";
import { dataDir, pathFor } from "./host.ts";
import type { HostInfo } from "./host.ts";
import { info } from "./output.ts";

// Turns the check off, with any value.
export const NO_UPDATE_CHECK_VARIABLE = "LOCAL_LLM_NO_UPDATE_CHECK";

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 3000;
const LATEST_RELEASE_URL = `https://api.github.com/repos/${RELEASES_REPOSITORY}/releases/latest`;
const DOWNLOAD_URL = `https://github.com/${RELEASES_REPOSITORY}/releases/latest`;

// Only numbers split by dots, such as 1.2.0.
const PLAIN_VERSION_PATTERN = /^[0-9]+(\.[0-9]+)*$/;

// True when candidate, such as 1.10.0, is a later version than current, such as 1.2.0. A version
// that is not only numbers and dots, such as 1.3.0-rc1, is never later.
export function isNewerVersion(candidate: string, current: string): boolean {
    if (!PLAIN_VERSION_PATTERN.test(candidate) || !PLAIN_VERSION_PATTERN.test(current)) {
        return false;
    }
    const candidateParts = candidate.split(".").map(Number);
    const currentParts = current.split(".").map(Number);
    const partCount = Math.max(candidateParts.length, currentParts.length);
    for (let index = 0; index < partCount; index += 1) {
        const candidatePart = candidateParts[index] ?? 0;
        const currentPart = currentParts[index] ?? 0;
        if (candidatePart !== currentPart) {
            return candidatePart > currentPart;
        }
    }
    return false;
}

// The version of the latest release, such as 1.2.0, or null when the repository has no release yet.
async function fetchLatestVersion(): Promise<string | null> {
    const response = await fetch(LATEST_RELEASE_URL, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": `${TOOL_NAME}/${TOOL_VERSION}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404) {
        return null;
    }
    if (!response.ok) {
        throw new Error(`GitHub answered ${response.status} to ${LATEST_RELEASE_URL}`);
    }
    const release: unknown = await response.json();
    if (typeof release !== "object" || release === null || !("tag_name" in release) || typeof release.tag_name !== "string") {
        throw new Error(`the answer of ${LATEST_RELEASE_URL} has no tag_name`);
    }
    return release.tag_name.replace(/^v/, "");
}

// Users get the security fixes of the container images only with a new release, so setup, up and
// verify ask GitHub for the latest release, at most once a day, and say when there is a newer one.
// GitHub sees the address and the time of the request. CI and NO_UPDATE_CHECK_VARIABLE turn it off.
export async function checkForUpdate(host: HostInfo): Promise<void> {
    const turnedOff = host.env[NO_UPDATE_CHECK_VARIABLE];
    const ci = host.env.CI;
    if ((turnedOff !== undefined && turnedOff !== "") || (ci !== undefined && ci !== "")) {
        return;
    }

    // The time of the last check is the time this file changed.
    const stampPath = pathFor(host).join(dataDir(host), "last-update-check");
    const stamp = fs.statSync(stampPath, { throwIfNoEntry: false });
    if (stamp !== undefined && Date.now() - stamp.mtimeMs < CHECK_INTERVAL_MS) {
        return;
    }
    // Written before the request, so a failed check also waits a day.
    fs.mkdirSync(dataDir(host), { recursive: true });
    fs.writeFileSync(stampPath, `${new Date().toISOString()}\n`);

    let latestVersion: string | null;
    try {
        latestVersion = await fetchLatestVersion();
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        info(`could not check for a newer ${TOOL_NAME}: ${reason}. Set ${NO_UPDATE_CHECK_VARIABLE}=1 to turn the check off`);
        return;
    }
    if (latestVersion !== null && isNewerVersion(latestVersion, TOOL_VERSION)) {
        info(`${TOOL_NAME} ${latestVersion} is out, you have ${TOOL_VERSION}. It may hold security fixes: ${DOWNLOAD_URL}`);
    }
}
