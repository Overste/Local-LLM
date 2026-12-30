import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { readHelp } from "../src/ui/help.ts";
import { linuxHost, windowsHost } from "./hosts.ts";

test("each editor starts Local-LLM itself, also from source, where Bun runs it", () => {
    const help = readHelp(linuxHost);
    expect(help.editors.map((entry) => entry.editor)).toEqual(["Zed", "JetBrains", "Neovim", "VS Code"]);

    const jetbrains = JSON.parse(help.editors[1].snippet);
    const [agent] = Object.values(jetbrains.agent_servers) as { command: string; args: string[] }[];
    expect(path.basename(agent.command)).toBe("local-llm");
    expect(fs.existsSync(agent.command)).toBe(true);
    expect(agent.args).toEqual(["acp"]);
});

test("in WSL the help also has the settings for an editor on Windows", () => {
    const wslHost = { ...linuxHost, env: { WSL_DISTRO_NAME: "Ubuntu" } };
    const [zed, jetbrains] = readHelp(wslHost).windowsEditors;

    const [zedAgent] = Object.values(JSON.parse(zed.snippet).agent_servers) as { command: string; args: string[] }[];
    expect(zedAgent.command).toBe("wsl.exe");
    expect(zedAgent.args.slice(0, 3)).toEqual(["-d", "Ubuntu", "--exec"]);
    expect(path.basename(zedAgent.args[3])).toBe("local-llm");
    expect(zedAgent.args[4]).toBe("acp");

    const [jetbrainsAgent] = Object.values(JSON.parse(jetbrains.snippet).agent_servers) as Record<string, unknown>[];
    expect(jetbrainsAgent.execution_environment).toEqual({ type: "wsl" });
});

test("outside WSL there are no other settings for an editor on Windows", () => {
    expect(readHelp(linuxHost).windowsEditors).toEqual([]);
    expect(readHelp(windowsHost).windowsEditors).toEqual([]);
});

test("the names of buttons and pages in the help are those of the page", () => {
    const uiFolder = path.resolve(import.meta.dir, "..", "ui");
    const page = fs.readFileSync(path.join(uiFolder, "index.html"), "utf8");
    const situationTexts = fs.readFileSync(path.join(uiFolder, "situation.js"), "utf8");
    expect(situationTexts).toContain('"Starten"');
    expect(page.match(/Alles controleren/g)?.length).toBeGreaterThan(1);
});
