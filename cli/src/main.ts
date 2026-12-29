import { runMcp } from "./commands/mcp.ts";
import { runAcp, runExec, runOpencode } from "./commands/opencode.ts";
import { runNewProject } from "./commands/new-project.ts";
import { runSetup } from "./commands/setup.ts";
import { runUp } from "./commands/up.ts";
import { runUpdate } from "./commands/update.ts";
import { runVerify } from "./commands/verify.ts";
import { loadConfig } from "./config.ts";
import { TOOL_NAME, TOOL_VERSION } from "./constants.ts";
import { currentHost } from "./host.ts";
import { formatError, HarnessError } from "./output.ts";
import { checkForUpdate } from "./update-check.ts";

const USAGE = `usage: ${TOOL_NAME} <command>

commands:
  up       start the relay and the proxy, and build the Ollama model
           (starts a stopped Ollama container first)
  opencode start OpenCode in this terminal
  acp      start OpenCode for an editor, over ACP
  exec     run a command in the OpenCode container
  mcp      let an online LLM ask the local model about a project, over MCP
           (--search-only returns the code that a search finds, without the model)
  verify   check the safety guarantees (--no-agent skips the tool-call check and the
           build-agent checks; the chat-reply check still needs the model)
  config   print the loaded config as JSON
  setup    ask the questions, save the config, then run up and verify
           (--yes takes the answers setup finds on this machine and asks nothing)
  new-project  make a new project folder with a git repository
  update   for a run from source: git pull, then up with the new version
  version  print the version`;

async function dispatch(command: string | undefined, args: string[]): Promise<number> {
    if (command === "up") {
        await checkForUpdate(currentHost());
        await runUp(currentHost());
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
    if (command === "mcp") {
        if (args.length > 0 && !(args.length === 1 && args[0] === "--search-only")) {
            process.stderr.write(`${USAGE}\n`);
            return 2;
        }
        return runMcp(currentHost(), { searchOnly: args[0] === "--search-only" });
    }
    if (command === "verify") {
        if (args.length > 0 && !(args.length === 1 && args[0] === "--no-agent")) {
            process.stderr.write(`${USAGE}\n`);
            return 2;
        }
        await checkForUpdate(currentHost());
        return runVerify(currentHost(), { agentChecks: args[0] !== "--no-agent" });
    }
    if (command === "config") {
        const config = loadConfig(currentHost());
        process.stdout.write(`${JSON.stringify(config, null, 4)}\n`);
        return 0;
    }
    if (command === "setup") {
        if (args.length > 0 && !(args.length === 1 && args[0] === "--yes")) {
            process.stderr.write(`${USAGE}\n`);
            return 2;
        }
        await checkForUpdate(currentHost());
        return runSetup(currentHost(), { acceptDefaults: args[0] === "--yes" });
    }
    if (command === "new-project") {
        if (args.length > 1) {
            process.stderr.write(`${USAGE}
`);
            return 2;
        }
        return runNewProject(currentHost(), args[0] ?? null);
    }
    if (command === "update") {
        if (args.length > 0) {
            process.stderr.write(`${USAGE}\n`);
            return 2;
        }
        return runUpdate();
    }
    if (command === "version") {
        process.stdout.write(`${TOOL_VERSION}\n`);
        return 0;
    }
    process.stderr.write(`${USAGE}\n`);
    return 2;
}

export async function main(argv: string[]): Promise<number> {
    try {
        return await dispatch(argv[0], argv.slice(1));
    } catch (error) {
        if (error instanceof HarnessError) {
            process.stderr.write(`${formatError(error)}\n`);
            return 1;
        }
        throw error;
    }
}

if (import.meta.main) {
    process.exit(await main(process.argv.slice(2)));
}
