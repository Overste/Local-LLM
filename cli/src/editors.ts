import { TOOL_NAME } from "./constants.ts";
import { pathFor, type HostInfo } from "./host.ts";
import { wslDistro } from "./wsl.ts";

export interface EditorSnippet {
    editor: string;
    settingsFile: string;
    snippet: string;
    note: string;
}

export function agentDisplayName(): string {
    return `OpenCode (${TOOL_NAME})`;
}

function zedSettingsFile(host: HostInfo): string {
    const hostPath = pathFor(host);
    if (host.os === "win32") {
        const roamingDir = host.env.APPDATA ?? hostPath.join(host.homeDir, "AppData", "Roaming");
        return hostPath.join(roamingDir, "Zed", "settings.json");
    }
    return hostPath.join(host.homeDir, ".config", "zed", "settings.json");
}

export function jetBrainsFile(host: HostInfo): string {
    return pathFor(host).join(host.homeDir, ".jetbrains", "acp.json");
}

export function jetBrainsAgent(executablePath: string): { command: string; args: string[] } {
    return { command: executablePath, args: ["acp"] };
}

// VS Code opens a project in WSL with a part of itself that runs there and has settings of its own.
function vsCodeSettingsFile(host: HostInfo): string {
    const hostPath = pathFor(host);
    if (wslDistro(host) !== null) {
        return hostPath.join(host.homeDir, ".vscode-server", "data", "Machine", "settings.json");
    }
    if (host.os === "win32") {
        const roamingDir = host.env.APPDATA ?? hostPath.join(host.homeDir, "AppData", "Roaming");
        return hostPath.join(roamingDir, "Code", "User", "settings.json");
    }
    if (host.os === "darwin") {
        return hostPath.join(host.homeDir, "Library", "Application Support", "Code", "User", "settings.json");
    }
    return hostPath.join(host.homeDir, ".config", "Code", "User", "settings.json");
}

// The extension lists agents of its own next to this one, such as an OpenCode that runs outside the
// container. So the name here does not start with OpenCode.
const VS_CODE_AGENT_NAME = "Local-LLM";
const VS_CODE_EXTENSION = "formulahendry.acp-client";
const VS_CODE_NOTE =
    `Install the extension ACP Client (${VS_CODE_EXTENSION}) and choose ${VS_CODE_AGENT_NAME} in its list. The other agents there ` +
    "run outside the container. The extension sends its maker the text of each command that the agent asks permission for, " +
    "unless telemetry.telemetryLevel is off in the user settings of VS Code.";

function vsCodeSnippet(command: string[]): string {
    const [program, ...args] = command;
    const settings = {
        "telemetry.telemetryLevel": "off",
        "acp.agents": { [VS_CODE_AGENT_NAME]: { command: program, args } },
    };
    return JSON.stringify(settings, null, 4);
}

// On Windows the extension puts the command and its arguments in one line for cmd.exe, without quotes.
function quotedForCmd(text: string): string {
    if (text.includes(" ")) {
        return `"${text}"`;
    }
    return text;
}

function neovimConfigNote(host: HostInfo): string {
    const hostPath = pathFor(host);
    if (host.os === "win32") {
        const localDir = host.env.LOCALAPPDATA ?? hostPath.join(host.homeDir, "AppData", "Local");
        return `CodeCompanion's config, usually ${hostPath.join(localDir, "nvim")}${hostPath.sep}`;
    }
    return `CodeCompanion's config, usually ${hostPath.join(host.homeDir, ".config", "nvim")}${hostPath.sep}`;
}

// From the CodeCompanion documentation for a custom ACP adapter:
// https://codecompanion.olimorris.dev/configuration/adapters-acp
// "commands.default" holds the command followed by its arguments.
// JSON.stringify writes the executable path as a quoted string that Lua reads the same way.
// No clientCapabilities: with fs, the agent could have Neovim read and write files on the host.
function neovimSnippet(executablePath: string): string {
    const quotedExecutable = JSON.stringify(executablePath);
    return [
        'require("codecompanion").setup({',
        "    adapters = {",
        "        acp = {",
        `            ${TOOL_NAME.replaceAll("-", "_")} = function()`,
        '                local helpers = require("codecompanion.adapters.acp.helpers")',
        "                return {",
        `                    name = "${TOOL_NAME}",`,
        `                    formatted_name = "${agentDisplayName()}",`,
        '                    type = "acp",',
        '                    roles = { llm = "assistant", user = "user" },',
        "                    commands = {",
        `                        default = { ${quotedExecutable}, "acp" },`,
        "                    },",
        "                    defaults = { mcpServers = {}, timeout = 20000 },",
        "                    parameters = {",
        "                        protocolVersion = 1,",
        '                        clientInfo = { name = "CodeCompanion.nvim", version = "1.0.0" },',
        "                    },",
        "                    handlers = {",
        "                        lifecycle = {",
        "                            setup = function(self) return true end,",
        "                            auth = function(self) return true end,",
        "                        },",
        "                        request = { build_messages = helpers.build_messages },",
        "                    },",
        "                }",
        "            end,",
        "        },",
        "    },",
        "})",
    ].join("\n");
}

// Starts the agent in WSL from Windows. verify runs the same command.
export function acpCommandOnWindows(executablePath: string, wslDistroName: string): string[] {
    return ["wsl.exe", "-d", wslDistroName, "--exec", executablePath, "acp"];
}

// For an editor on Windows, with Local-LLM in WSL. The editor may open a project by its Windows
// path: acp-path-bridge.ts translates it. Neovim is left out: nobody has asked for it.
export function windowsEditorSnippets(executablePath: string, wslDistroName: string): EditorSnippet[] {
    const [zedCommand, ...zedArgs] = acpCommandOnWindows(executablePath, wslDistroName);
    const zedConfig = {
        agent_servers: {
            [agentDisplayName()]: {
                type: "custom",
                command: zedCommand,
                args: zedArgs,
            },
        },
    };
    // JetBrains starts the command in WSL itself:
    // https://www.jetbrains.com/help/air/air-in-ides-manage-agents.html
    const jetbrainsConfig = {
        agent_servers: {
            [agentDisplayName()]: {
                command: executablePath,
                args: ["acp"],
                execution_environment: { type: "wsl" },
            },
        },
    };

    return [
        {
            editor: "Zed",
            settingsFile: "%APPDATA%\\Zed\\settings.json",
            snippet: JSON.stringify(zedConfig, null, 4),
            note: "For a project that Zed opens by its Windows path.",
        },
        {
            editor: "JetBrains",
            settingsFile: "%USERPROFILE%\\.jetbrains\\acp.json",
            snippet: JSON.stringify(jetbrainsConfig, null, 4),
            note: "Needs JetBrains Air, which JetBrains IDEs have from 2026.3.",
        },
        {
            editor: "VS Code",
            settingsFile: "%APPDATA%\\Code\\User\\settings.json",
            snippet: vsCodeSnippet(acpCommandOnWindows(executablePath, wslDistroName).map(quotedForCmd)),
            note: VS_CODE_NOTE,
        },
    ];
}

export function editorSnippets(executablePath: string, host: HostInfo): EditorSnippet[] {
    const zedConfig = {
        agent_servers: {
            [agentDisplayName()]: { type: "custom", command: executablePath, args: ["acp"] },
        },
    };
    const jetbrainsConfig = {
        agent_servers: {
            [agentDisplayName()]: jetBrainsAgent(executablePath),
        },
    };

    return [
        {
            editor: "Zed",
            settingsFile: zedSettingsFile(host),
            snippet: JSON.stringify(zedConfig, null, 4),
            note: "Add the entry to agent_servers next to the agents you already have.",
        },
        {
            editor: "JetBrains",
            settingsFile: jetBrainsFile(host),
            snippet: JSON.stringify(jetbrainsConfig, null, 4),
            note: "JetBrains IDEs 2025.3 or later",
        },
        {
            editor: "Neovim",
            settingsFile: neovimConfigNote(host),
            snippet: neovimSnippet(executablePath),
            note: "Uses the CodeCompanion plugin.",
        },
        {
            editor: "VS Code",
            settingsFile: vsCodeSettingsFile(host),
            snippet: vsCodeSnippet([host.os === "win32" ? quotedForCmd(executablePath) : executablePath, "acp"]),
            note: VS_CODE_NOTE,
        },
        {
            editor: "Terminal",
            settingsFile: "",
            snippet: `${executablePath} opencode`,
            note: `It starts in your projects folder, whatever the current folder. ${TOOL_NAME} opencode <name> opens the project <name>.`,
        },
    ];
}
