import { TOOL_NAME } from "./constants.ts";
import { pathFor, type HostInfo } from "./host.ts";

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
            editor: "Terminal",
            settingsFile: "",
            snippet: `${executablePath} opencode`,
            note: `It starts in your projects folder, whatever the current folder. ${TOOL_NAME} opencode <name> opens the project <name>.`,
        },
    ];
}
