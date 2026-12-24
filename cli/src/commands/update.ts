import path from "node:path";
import { RELEASES_REPOSITORY, TOOL_NAME } from "../constants.ts";
import { HarnessError, info } from "../output.ts";
import { runsFromSource } from "../prepare.ts";
import { runCommand, runInteractive } from "../process-runner.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..");

function currentCommit(): string {
    const result = runCommand("git", ["-C", REPO_ROOT, "rev-parse", "--short", "HEAD"]);
    if (result.status !== 0) {
        throw new HarnessError(`could not read the commit of ${REPO_ROOT}: ${result.stderr.trim()}`);
    }
    return result.stdout.trim();
}

// Brings a checkout up to date and starts the services with it. This process still holds the old
// code, so the new code runs in processes of its own.
export async function runUpdate(): Promise<number> {
    if (!runsFromSource()) {
        throw new HarnessError(
            "update works only for a run from source",
            `download the new executable from https://github.com/${RELEASES_REPOSITORY}/releases/latest`,
        );
    }

    const oldCommit = currentCommit();
    info(`updating ${REPO_ROOT}`);
    // --ff-only: never makes a merge commit, and stops when local work is in the way.
    const pullStatus = await runInteractive("git", ["-C", REPO_ROOT, "pull", "--ff-only"]);
    if (pullStatus !== 0) {
        throw new HarnessError(
            "git pull failed, see its message above; nothing was changed",
            `solve it in ${REPO_ROOT}, then run: ${TOOL_NAME} update`,
        );
    }

    const newCommit = currentCommit();
    if (newCommit === oldCommit) {
        info(`already up to date at ${newCommit}`);
    } else {
        info(`updated from ${oldCommit} to ${newCommit}`);
    }

    const generateScript = path.join(REPO_ROOT, "cli", "scripts", "generate-assets.ts");
    const generateStatus = await runInteractive(process.execPath, [generateScript]);
    if (generateStatus !== 0) {
        throw new HarnessError("could not embed the container files, see the message above");
    }
    return runInteractive(process.execPath, [path.join(REPO_ROOT, "cli", "src", "main.ts"), "up"]);
}
