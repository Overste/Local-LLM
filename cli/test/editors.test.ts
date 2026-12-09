import { expect, test } from "bun:test";
import { agentDisplayName, editorSnippets } from "../src/editors.ts";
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
    expect(snippets.map((entry) => entry.editor)).toEqual(["Zed", "JetBrains", "Neovim", "Terminal"]);
    expect(snippets[2].snippet).toContain('"/usr/local/bin/local-llm"');
    expect(snippets[3].settingsFile).toBe("");
    expect(snippets[3].snippet).toBe("/usr/local/bin/local-llm opencode");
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
    const terminal = editorSnippets("/usr/local/bin/local-llm", linuxHost)[3];
    expect(terminal.note).toContain("projects folder");
    expect(terminal.note).toContain("local-llm opencode <name>");
});
