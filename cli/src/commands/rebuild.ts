import { existsSync } from "node:fs";
import { TOOL_NAME } from "../constants.ts";
import { composeFileArgs, runCompose } from "../docker.ts";
import { pathFor, type HostInfo } from "../host.ts";
import { HarnessError, info } from "../output.ts";
import { prepareRun } from "../prepare.ts";
import { runCommand } from "../process-runner.ts";
import { runUp } from "./up.ts";

// Builds the images from the start, for when an image is broken: up itself reuses each step that did
// not change. The test runner has the same image as opencode, so up then takes it from the cache.
export async function runRebuild(host: HostInfo): Promise<void> {
    const sshConfigExists = existsSync(pathFor(host).join(host.homeDir, ".ssh", "config"));
    const context = prepareRun(host, runCommand);

    const profiles = ["harness", "opencode"];
    const services = ["relay", "opencode"];
    if (context.config.tunnel !== null) {
        profiles.push("tunnel");
        services.push("tunnel");
    }

    info("building the images again, which takes a few minutes");
    const fileArgs = composeFileArgs(context, profiles, sshConfigExists);
    const result = runCompose(context, [...fileArgs, "build", "--no-cache", ...services], runCommand);
    if (result.status !== 0) {
        throw new HarnessError(
            `building the images failed with status ${result.status}: ${result.stderr.trim()}`,
            `check the internet connection, then run: ${TOOL_NAME} rebuild. The earlier images still work`,
        );
    }
    await runUp(host);
}
