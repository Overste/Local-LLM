import { existsSync } from "node:fs";
import { configFilePath, modelServerPort, reviewModelName } from "../config.ts";
import { TOOL_NAME } from "../constants.ts";
import { composeFileArgs, hasTestCommands, runCompose, type ComposeContext } from "../docker.ts";
import { buildImage, updateFoundLanguages } from "../found-languages.ts";
import { pathFor, type HostInfo } from "../host.ts";
import {
    createOllamaModel,
    createOllamaReviewModel,
    endpointAnswers,
    portInUse,
    unreachableEndpointError,
    waitForEndpoint,
} from "../model-server.ts";
import { startStoppedOllamaContainer } from "../ollama-container.ts";
import { HarnessError, info } from "../output.ts";
import { checkTunnelFiles, prepareRun } from "../prepare.ts";
import { runCommand } from "../process-runner.ts";
import { saveLastUpSettings } from "../up-settings.ts";

const ENDPOINT_WAIT_SECONDS = 30;
const TUNNEL_LOG_LINES = 20;

export function runtimeOtherNote(operatingSystem: string): string {
    return (
        `${operatingSystem} is not tested with this tool; ` +
        "run verify, which checks the safety guarantees on this machine."
    );
}

// The tunnel container of this project may hold the port from an earlier run; that is fine.
async function checkPortFree(context: ComposeContext, fileArgs: string[]): Promise<void> {
    const port = context.config.model.port;
    if (!(await portInUse(port))) {
        return;
    }
    const result = runCompose(context, [...fileArgs, "ps", "-q", "tunnel"], runCommand);
    if (result.status === 0 && result.stdout.trim() !== "") {
        return;
    }
    throw new HarnessError(
        `port ${port} on this computer is already in use`,
        `stop the program that holds port ${port}. Or in ${configFilePath(context.host)}, set model.port to a free port ` +
            `and tunnel.remotePort to ${modelServerPort(context.config)}, the port on the other machine`,
    );
}

function runComposeOrThrow(context: ComposeContext, args: string[]): void {
    const result = runCompose(context, args, runCommand);
    if (result.status !== 0) {
        throw new HarnessError(
            `\`docker compose ${args.join(" ")}\` failed with status ${result.status}: ${result.stderr.trim()}`,
        );
    }
}

export async function runUp(host: HostInfo): Promise<void> {
    const sshConfigExists = existsSync(pathFor(host).join(host.homeDir, ".ssh", "config"));
    const context = updateFoundLanguages(prepareRun(host, runCommand), sshConfigExists, runCommand);
    const config = context.config;

    if (context.runtime.kind === "other") {
        info(runtimeOtherNote(context.runtime.operatingSystem));
    }

    info("building the container of the agent");
    buildImage(context, sshConfigExists, runCommand);

    if (config.tunnel !== null) {
        checkTunnelFiles(host, config.tunnel);
        const tunnelArgs = composeFileArgs(context, ["tunnel"], sshConfigExists);
        await checkPortFree(context, tunnelArgs);
        info(`starting the tunnel to ${config.tunnel.sshHost}`);
        runComposeOrThrow(context, [...tunnelArgs, "up", "-d", "--build", "tunnel"]);
    }

    if (config.tunnel === null) {
        // The tunnel of an earlier config would keep its connection and its port.
        const tunnelArgs = composeFileArgs(context, ["tunnel"], sshConfigExists);
        runComposeOrThrow(context, [...tunnelArgs, "rm", "--stop", "--force", "tunnel"]);
        if (!(await endpointAnswers(config))) {
            startStoppedOllamaContainer(config, runCommand);
        }
    }

    info("starting the relay and the proxy");
    const harnessArgs = composeFileArgs(context, ["harness"], sshConfigExists);
    runComposeOrThrow(context, [...harnessArgs, "up", "-d", "--build", "--force-recreate", "relay", "ollama-proxy"]);

    const testArgs = composeFileArgs(context, ["tests"], sshConfigExists);
    if (hasTestCommands(config)) {
        info("starting the test runner");
        runComposeOrThrow(context, [...testArgs, "up", "-d", "--build", "--force-recreate", "test-runner"]);
    } else {
        // One of an earlier config would keep running.
        runComposeOrThrow(context, [...testArgs, "rm", "--stop", "--force", "test-runner"]);
    }

    info(`waiting for the model server (up to ${ENDPOINT_WAIT_SECONDS} seconds)`);
    const answers = await waitForEndpoint(config, ENDPOINT_WAIT_SECONDS);
    if (!answers) {
        if (config.tunnel !== null) {
            const tunnelArgs = composeFileArgs(context, ["tunnel"], sshConfigExists);
            const logs = runCompose(context, [...tunnelArgs, "logs", "--tail", String(TUNNEL_LOG_LINES), "tunnel"], runCommand);
            process.stderr.write(logs.stdout + logs.stderr);
        }
        throw unreachableEndpointError(config, configFilePath(host));
    }

    if (config.model.serverKind === "ollama" && config.model.ollamaBase !== null) {
        info(`building the model ${config.model.name} from ${config.model.ollamaBase}`);
        await createOllamaModel(config);
    }
    const reviewModel = reviewModelName(config);
    const reviewBase = config.harness.review.model;
    if (config.model.serverKind === "ollama" && reviewModel !== null && reviewBase !== null) {
        info(`building the model ${reviewModel} for the review from ${reviewBase}`);
        await createOllamaReviewModel(config, reviewModel, reviewBase);
    }
    saveLastUpSettings(host, config);
    info("the model server is ready");
}
