import { runConfigCheck } from "./commands/config-check.ts";
import { runConfigSet } from "./commands/config-set.ts";
import { runDown } from "./commands/down.ts";
import { runAcp, runExec, runOpencode } from "./commands/opencode.ts";
import { runNewProject } from "./commands/new-project.ts";
import { runRebuild } from "./commands/rebuild.ts";
import { parseSetupOptions, runSetup } from "./commands/setup.ts";
import { runUi } from "./commands/ui.ts";
import { runUp } from "./commands/up.ts";
import { runUpdate } from "./commands/update.ts";
import { runVerify } from "./commands/verify.ts";
import { loadConfig } from "./config.ts";
import { PROFILE_VARIABLE, TOOL_NAME, TOOL_VERSION } from "./constants.ts";
import { repairCurrentFolder } from "./current-folder.ts";
import { commandHelp, GENERAL_HELP, requestedHelp } from "./help.ts";
import { currentHost } from "./host.ts";
import { formatError, HarnessError } from "./output.ts";
import { runCommand } from "./process-runner.ts";
import { checkForUpdate } from "./update-check.ts";

// The exit code of a command that is used in a wrong way.
const USAGE_ERROR = 2;

function reportWrongUsage(command: string): number {
    process.stderr.write(commandHelp(command));
    return USAGE_ERROR;
}

async function dispatch(command: string | undefined, args: string[]): Promise<number> {
    const help = requestedHelp(command, args);
    if (help !== null) {
        process.stdout.write(help);
        return 0;
    }
    if (command === "up") {
        await checkForUpdate(currentHost());
        await runUp(currentHost());
        return 0;
    }
    if (command === "down") {
        if (args.length > 0) {
            return reportWrongUsage(command);
        }
        runDown(runCommand);
        return 0;
    }
    if (command === "rebuild") {
        if (args.length > 0) {
            return reportWrongUsage(command);
        }
        await runRebuild(currentHost());
        return 0;
    }
    if (command === "ui") {
        if (args.some((argument) => argument !== "--no-browser" && argument !== "--network")) {
            return reportWrongUsage(command);
        }
        await runUi(currentHost(), {
            opensBrowser: !args.includes("--no-browser"),
            sharesView: args.includes("--network"),
        });
        return 0;
    }
    if (command === "opencode") {
        return runOpencode(currentHost(), args);
    }
    if (command === "acp") {
        return runAcp(currentHost());
    }
    if (command === "exec") {
        return runExec(currentHost(), args);
    }
    if (command === "verify") {
        if (args.length > 0 && !(args.length === 1 && args[0] === "--no-agent")) {
            return reportWrongUsage(command);
        }
        await checkForUpdate(currentHost());
        return runVerify(currentHost(), { agentChecks: args[0] !== "--no-agent" });
    }
    if (command === "config") {
        if (args.length === 1 && args[0] === "check") {
            return runConfigCheck(currentHost());
        }
        if (args[0] === "set") {
            const fieldsAndValues = args.slice(1);
            if (fieldsAndValues.length === 0 || fieldsAndValues.length % 2 !== 0) {
                return reportWrongUsage(command);
            }
            return runConfigSet(currentHost(), fieldsAndValues);
        }
        if (args.length > 0) {
            return reportWrongUsage(command);
        }
        const config = loadConfig(currentHost());
        process.stdout.write(`${JSON.stringify(config, null, 4)}\n`);
        return 0;
    }
    if (command === "setup") {
        const options = parseSetupOptions(args);
        if (options === null) {
            return reportWrongUsage(command);
        }
        await checkForUpdate(currentHost());
        return runSetup(currentHost(), options);
    }
    if (command === "new-project") {
        if (args.length > 1) {
            return reportWrongUsage(command);
        }
        return runNewProject(currentHost(), args[0] ?? null);
    }
    if (command === "update") {
        if (args.length > 0) {
            return reportWrongUsage(command);
        }
        return runUpdate();
    }
    if (command === "version") {
        process.stdout.write(`${TOOL_VERSION}\n`);
        return 0;
    }
    process.stderr.write(GENERAL_HELP);
    return USAGE_ERROR;
}

// Takes --profile <name> from before or right after the command. Further on it belongs to the command
// itself, such as "opencode", which passes its arguments on.
export function takeProfileOption(argv: string[]): { profile: string | null; args: string[] } {
    const index = argv.slice(0, 2).indexOf("--profile");
    if (index === -1) {
        return { profile: null, args: argv };
    }
    const profile = argv[index + 1];
    if (profile === undefined) {
        throw new HarnessError("--profile needs a name", `such as: ${TOOL_NAME} --profile big up`);
    }
    return { profile, args: [...argv.slice(0, index), ...argv.slice(index + 2)] };
}

export async function main(argv: string[]): Promise<number> {
    try {
        const { profile, args } = takeProfileOption(argv);
        if (profile !== null) {
            // Each command reads the config itself, also one that it starts.
            process.env[PROFILE_VARIABLE] = profile;
        }
        return await dispatch(args[0], args.slice(1));
    } catch (error) {
        if (error instanceof HarnessError) {
            process.stderr.write(`${formatError(error)}\n`);
            return 1;
        }
        throw error;
    }
}

if (import.meta.main) {
    repairCurrentFolder();
    process.exit(await main(process.argv.slice(2)));
}
