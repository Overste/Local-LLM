import { expect, test } from "bun:test";
import { agentDisplayName, editorSnippets, windowsEditorSnippets } from "../src/editors.ts";
import { linuxHost, macHost, windowsHost } from "./hosts.ts";

test("the Zed snippet starts the executable with acp", () => {
    const zed = editorSnippets("C:\\Tools\\local-llm.exe", windowsHost)[0];
    expect(zed.settingsFile).toBe("C:\\Users\\ann\\AppData\\Roaming\\Zed\\settings.json");
    const entry = JSON.parse(zed.snippet).agent_servers["OpenCode (local-llm)"];
    expect(entry).toEqual({ type: "custom", command: "C:\\Tools\\local-llm.exe", args: ["acp"] });
});

test("the Zed settings file is under .config on Linux and macOS", () => {
    expect(editorSnippets("/x/local-llm", linuxHost)[0].settingsFile).toBe("/home/ann/.config/zed/settings.json");
    expect(editorSnippets("/x/local-llm", macHost)[0].settingsFile).toBe("/Users/ann/.config/zed/settings.json");
});

test("the JetBrains snippet goes to acp.json", () => {
    const jetbrains = editorSnippets("/usr/local/bin/local-llm", linuxHost)[1];
    expect(jetbrains.settingsFile).toBe("/home/ann/.jetbrains/acp.json");
    expect(JSON.parse(jetbrains.snippet).agent_servers["OpenCode (local-llm)"].args).toEqual(["acp"]);
    expect(jetbrains.note).toContain("2025.3");
});

test("the editors come in a fixed order, and the terminal has no settings file", () => {
    const snippets = editorSnippets("/usr/local/bin/local-llm", linuxHost);
    expect(snippets.map((entry) => entry.editor)).toEqual(["Zed", "JetBrains", "Neovim", "VS Code", "Terminal"]);
    expect(snippets[2].snippet).toContain('"/usr/local/bin/local-llm"');
    expect(snippets[4].settingsFile).toBe("");
    expect(snippets[4].snippet).toBe("/usr/local/bin/local-llm opencode");
    expect(agentDisplayName()).toBe("OpenCode (local-llm)");
});

// With these, the agent could have Neovim read and write files on the host, outside the container.
test("the Neovim snippet offers no file capabilities", () => {
    const neovim = editorSnippets("/usr/local/bin/local-llm", linuxHost)[2];
    expect(neovim.snippet).not.toContain("readTextFile");
    expect(neovim.snippet).not.toContain("writeTextFile");
    expect(neovim.snippet).not.toContain("clientCapabilities");
});

test("the terminal note says that opencode starts in the projects folder and opens a project by name", () => {
    const terminal = editorSnippets("/usr/local/bin/local-llm", linuxHost)[4];
    expect(terminal.note).toContain("projects folder");
    expect(terminal.note).toContain("local-llm opencode <name>");
});

function vsCodeSettings(snippet: string): { telemetry: string; agents: Record<string, { command: string; args: string[] }> } {
    const settings = JSON.parse(snippet);
    return { telemetry: settings["telemetry.telemetryLevel"], agents: settings["acp.agents"] };
}

// The extension has an agent "OpenCode" of its own, outside the container, and sends the commands
// that the agent asks permission for to its maker.
test("the VS Code snippet has a name of its own and turns telemetry off", () => {
    const vsCode = editorSnippets("/usr/local/bin/local-llm", linuxHost)[3];
    expect(vsCode.settingsFile).toBe("/home/ann/.config/Code/User/settings.json");
    expect(vsCodeSettings(vsCode.snippet)).toEqual({
        telemetry: "off",
        agents: { "Local-LLM": { command: "/usr/local/bin/local-llm", args: ["acp"] } },
    });
});

test("the VS Code settings file differs per system", () => {
    const wslHost = { ...linuxHost, env: { WSL_DISTRO_NAME: "Ubuntu" } };
    expect(editorSnippets("/x", macHost)[3].settingsFile).toBe("/Users/ann/Library/Application Support/Code/User/settings.json");
    expect(editorSnippets("/x", windowsHost)[3].settingsFile).toBe("C:\\Users\\ann\\AppData\\Roaming\\Code\\User\\settings.json");
    expect(editorSnippets("/x", wslHost)[3].settingsFile).toBe("/home/ann/.vscode-server/data/Machine/settings.json");
});

// The extension starts the command through cmd.exe there, without quotes of its own.
test("on Windows a path with a space is in quotes for VS Code", () => {
    const onWindows = editorSnippets("C:\\Jan de Vries\\local-llm.exe", windowsHost)[3];
    expect(vsCodeSettings(onWindows.snippet).agents["Local-LLM"].command).toBe('"C:\\Jan de Vries\\local-llm.exe"');
    const onMac = editorSnippets("/Users/ann/my tools/local-llm", macHost)[3];
    expect(vsCodeSettings(onMac.snippet).agents["Local-LLM"].command).toBe("/Users/ann/my tools/local-llm");

    const vsCode = windowsEditorSnippets("/home/ann/my tools/local-llm", "Ubuntu").find((entry) => entry.editor === "VS Code");
    expect(vsCodeSettings(vsCode?.snippet ?? "").agents["Local-LLM"]).toEqual({
        command: "wsl.exe",
        args: ["-d", "Ubuntu", "--exec", '"/home/ann/my tools/local-llm"', "acp"],
    });
});
