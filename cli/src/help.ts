import { TOOL_NAME } from "./constants.ts";

const HELP_OPTIONS = ["--help", "-h"];

// These commands pass their arguments on, so only a help option in the first place is for this tool:
// "exec go --help" asks go for its help.
const COMMANDS_THAT_PASS_ARGUMENTS_ON = ["opencode", "exec"];

export const GENERAL_HELP = `usage: ${TOOL_NAME} <command>

commands:
  up           start the relay and the proxy, and build the Ollama model
               (starts a stopped Ollama container first)
  down         stop the containers that up started
  rebuild      build the images from the start, then run up
  ui           open a page in your browser with the status and the settings
  opencode     start OpenCode in this terminal
  acp          start OpenCode for an editor, over ACP
  exec         run a command in the OpenCode container
  verify       check the safety guarantees
  config       print the loaded config as JSON, look for errors in it, or change it
  setup        ask the questions, save the config, then run up and verify
  new-project  make a new project folder with a git repository
  update       for a run from source: git pull, then up with the new version
  version      print the version

option for each command:
  --profile <name>  use the settings of this profile in the config, or "none"

options and examples of a command: ${TOOL_NAME} <command> --help
`;

const UP_HELP = `usage: ${TOOL_NAME} up

Starts the containers that connect OpenCode to the model server, and waits until the
model server answers. Run it again after each change of the config.

- Starts the tunnel first, when the model runs on another machine.
- Starts a stopped Ollama container.
- For Ollama, builds the model that the agents use from model.ollamaBase in the config.
- Starts the test runner, when the config has testCommands.

example:
  ${TOOL_NAME} up
`;

const DOWN_HELP = `usage: ${TOOL_NAME} down

Stops the containers that "${TOOL_NAME} up" started. An agent that still works loses its
connection with the model. The model server itself keeps running. They stay stopped, also
after a restart of the computer, until you run "${TOOL_NAME} up".

example:
  ${TOOL_NAME} down
`;

const REBUILD_HELP = `usage: ${TOOL_NAME} rebuild

Builds the images of the containers from the start, then runs up. Use it when an image is
broken: up itself reuses what did not change. It needs internet and takes a few minutes.
An agent that is open keeps the earlier image until you start it again.

example:
  ${TOOL_NAME} rebuild
`;

const UI_HELP = `usage: ${TOOL_NAME} ui [--no-browser] [--network]

Opens a page in your browser that shows whether everything runs, with buttons to start,
stop and check, and with the settings. Only this computer can open the page, with the
address that the command prints. It runs until you press Ctrl-C, or until nobody used the page for 30 minutes.
The containers keep running after that.

options:
  --no-browser  only print the address
  --network     also open a second page for the other devices on your network, such as
                your phone. It asks for a password, which the command prints, and only
                shows what runs: it cannot change, start or stop anything. With this
                option the command runs until you press Ctrl-C

examples:
  ${TOOL_NAME} ui
  ${TOOL_NAME} ui --no-browser
  ${TOOL_NAME} ui --network
`;

const OPENCODE_HELP = `usage: ${TOOL_NAME} opencode [arguments]

Starts OpenCode in this terminal, in the project whose folder you are in. Outside a
project it opens the whole projects folder. The arguments go to OpenCode.
Run "${TOOL_NAME} up" first.

examples:
  ${TOOL_NAME} opencode                          open the project you are in
  ${TOOL_NAME} opencode my-app                   from the projects folder: open the project my-app
  ${TOOL_NAME} opencode run "Explain my-app"     ask one question and stop

OpenCode has a help of its own: ${TOOL_NAME} exec opencode --help
`;

const ACP_HELP = `usage: ${TOOL_NAME} acp

Starts OpenCode for an editor, over ACP (Agent Client Protocol). The editor runs this
command itself; you only put it in the editor's config, which setup shows at its end.
Run "${TOOL_NAME} up" first.

example:
  ${TOOL_NAME} acp
`;

const EXEC_HELP = `usage: ${TOOL_NAME} exec [--workdir <folder>] <command> [arguments]

Runs a command in the OpenCode container, for the eval and tests.

options:
  --workdir <folder>  run it in this folder of your computer, which must be inside the
                      projects folder. Without it: the projects folder

examples:
  ${TOOL_NAME} exec git --version
  ${TOOL_NAME} exec --workdir ~/Projects/my-app git status
`;

const VERIFY_HELP = `usage: ${TOOL_NAME} verify [--no-agent]

Checks the safety guarantees on this machine, with the real containers and your model.
Prints a line for each check, and ends with status 1 when a check fails.
Run "${TOOL_NAME} up" first.

options:
  --no-agent  skip the tool-call check and the checks of the build and plan agents.
              The chat-reply check still needs the model

examples:
  ${TOOL_NAME} verify
  ${TOOL_NAME} verify --no-agent
`;

const CONFIG_HELP = `usage: ${TOOL_NAME} config [check | set <field> <value> ...]

Prints the loaded config as JSON.

  check  look for errors in the config instead, and say how to fix each one.
         It starts no container and ends with status 1 when there is an error
  set    change one or more fields. It checks the whole config first, and saves nothing
         when there is an error. It says when you have to run up afterwards

examples:
  ${TOOL_NAME} config
  ${TOOL_NAME} config check
  ${TOOL_NAME} config set model.contextTokens 65536
  ${TOOL_NAME} config set testCommands.my-app "npm test"
  ${TOOL_NAME} config set profiles.big '{"model": {"ollamaBase": "qwen3.8:27b"}}'
  ${TOOL_NAME} config set profile big
`;

const SETUP_HELP = `usage: ${TOOL_NAME} setup [--yes] [--projects-dir <folder>] [--model <name>]

Asks the questions, saves the config, checks Docker and the model, builds the images,
runs up and verify, and shows the config for your editor.

options:
  --yes                    ask nothing: take the answers that setup finds on this machine
  --projects-dir <folder>  the projects folder to suggest, or with --yes to use
  --model <name>           the model to suggest, or with --yes to use; downloaded when Ollama does not have it

examples:
  ${TOOL_NAME} setup
  ${TOOL_NAME} setup --yes
  ${TOOL_NAME} setup --yes --projects-dir ~/Projects --model gemma4:e4b
`;

const NEW_PROJECT_HELP = `usage: ${TOOL_NAME} new-project [name]

Makes a new folder in the projects folder, with a git repository and an empty first
commit. Without a name it asks for one. A name has letters, digits, dots, dashes and
underscores.

example:
  ${TOOL_NAME} new-project my-app
`;

const UPDATE_HELP = `usage: ${TOOL_NAME} update

For a run from source: runs git pull --ff-only, then up with the new version. It changes
nothing when local work is in the way. The executable cannot update itself: download the
new one instead.

example:
  ${TOOL_NAME} update
`;

const VERSION_HELP = `usage: ${TOOL_NAME} version

Prints the version.

example:
  ${TOOL_NAME} version
`;

const COMMAND_HELP = new Map<string, string>([
    ["up", UP_HELP],
    ["down", DOWN_HELP],
    ["rebuild", REBUILD_HELP],
    ["ui", UI_HELP],
    ["opencode", OPENCODE_HELP],
    ["acp", ACP_HELP],
    ["exec", EXEC_HELP],
    ["verify", VERIFY_HELP],
    ["config", CONFIG_HELP],
    ["setup", SETUP_HELP],
    ["new-project", NEW_PROJECT_HELP],
    ["update", UPDATE_HELP],
    ["version", VERSION_HELP],
]);

function isHelpOption(argument: string | undefined): boolean {
    return argument !== undefined && HELP_OPTIONS.includes(argument);
}

// The help that the user asks for, or null when they ask for none or for that of an unknown command.
export function requestedHelp(command: string | undefined, args: string[]): string | null {
    if (command === undefined) {
        return null;
    }
    if (isHelpOption(command)) {
        return GENERAL_HELP;
    }
    if (command === "help") {
        const topic = args[0];
        if (topic === undefined) {
            return GENERAL_HELP;
        }
        return COMMAND_HELP.get(topic) ?? null;
    }

    let asksForHelp = args.some(isHelpOption);
    if (COMMANDS_THAT_PASS_ARGUMENTS_ON.includes(command)) {
        asksForHelp = isHelpOption(args[0]);
    }
    if (!asksForHelp) {
        return null;
    }
    return COMMAND_HELP.get(command) ?? null;
}

// Shown as an error when a command gets arguments that it does not know.
export function commandHelp(command: string): string {
    return COMMAND_HELP.get(command) ?? GENERAL_HELP;
}
