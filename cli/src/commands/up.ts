import { existsSync } from "node:fs";
import { configFilePath } from "../config.ts";
import { TOOL_NAME } from "../constants.ts";
import { composeFileArgs, runCompose, type ComposeContext } from "../docker.ts";
import { pathFor, type HostInfo } from "../host.ts";
import {
    createOllamaModel,
    endpointAnswers,
    portInUse,
    unreachableEndpointError,
    waitForEndpoint,
} from "../model-server.ts";
import { startStoppedOllamaContainer } from "../ollama-container.ts";
import { HarnessError, info } from "../output.ts";
import { prepareRun } from "../prepare.ts";
import { runCommand } from "../process-runner.ts";

const ENDPOINT_WAIT_SECONDS = 30;
const TUNNEL_LOG_LINES = 20;

export function runtimeOtherNote(operatingSystem: string): string {
    return (
        `${operatingSystem} is not tested with this tool; ` +
        "run verify, which checks the safety guarantees on this machine."
    );
}

function checkTunnelFiles(context: ComposeContext): void {
    const tunnel = context.config.tunnel;
    if (tunnel === null) {
        return;
    }
    const host = context.host;

    if (!existsSync(tunnel.sshKey)) {
        throw new HarnessError(
            `the tunnel key ${tunnel.sshKey} does not exist`,
            `run: ${TOOL_NAME} setup, which creates it, or set tunnel.sshKey in ${configFilePath(host)}`,
        );
    }
    const knownHostsPath = pathFor(host).join(host.homeDir, ".ssh", "known_hosts");
    if (!existsSync(knownHostsPath)) {
        throw new HarnessError(
            `${knownHostsPath} does not exist, so the tunnel cannot check the identity of ${tunnel.sshHost}`,
            `run: ${TOOL_NAME} setup, or log in once with: ssh ${tunnel.sshHost}`,
        );
    }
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
        `stop the program that holds port ${port}. Or set model.port in ${configFilePath(context.host)}: the model ` +
            "server on the other machine must then listen on that port, and the permitopen port in its " +
            "authorized_keys line must change with it",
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
    const context = prepareRun(host, runCommand);
    const config = context.config;
    const sshConfigExists = existsSync(pathFor(host).join(host.homeDir, ".ssh", "config"));

    if (context.runtime.kind === "other") {
        info(runtimeOtherNote(context.runtime.operatingSystem));
    }

    if (config.tunnel !== null) {
        checkTunnelFiles(context);
        const tunnelArgs = composeFileArgs(context, ["tunnel"], sshConfigExists);
        await checkPortFree(context, tunnelArgs);
        info(`starting the tunnel to ${config.tunnel.sshHost}`);
        runComposeOrThrow(context, [...tunnelArgs, "up", "-d", "--build", "tunnel"]);
    }

    if (config.tunnel === null && !(await endpointAnswers(config))) {
        startStoppedOllamaContainer(config, runCommand);
    }

    info("starting the relay and the proxy");
    const harnessArgs = composeFileArgs(context, ["harness"], sshConfigExists);
    runComposeOrThrow(context, [...harnessArgs, "up", "-d", "--build", "--force-recreate", "relay", "ollama-proxy"]);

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
    info("the model server is ready");
}
