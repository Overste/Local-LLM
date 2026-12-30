import { expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { readHelp } from "../src/ui/help.ts";
import { linuxHost, windowsHost } from "./hosts.ts";

test("each editor starts Local-LLM itself, also from source, where Bun runs it", () => {
    const help = readHelp(linuxHost);
    expect(help.editors.map((entry) => entry.editor)).toEqual(["Zed", "JetBrains", "Neovim"]);

    const jetbrains = JSON.parse(help.editors[1].snippet);
    const [agent] = Object.values(jetbrains.agent_servers) as { command: string; args: string[] }[];
    expect(path.basename(agent.command)).toBe("local-llm");
    expect(fs.existsSync(agent.command)).toBe(true);
    expect(agent.args).toEqual(["acp"]);
});

test("the page knows when Local-LLM runs in WSL", () => {
    const wslHost = { ...linuxHost, env: { WSL_DISTRO_NAME: "Ubuntu" } };
    expect(readHelp(wslHost).runsInWsl).toBe(true);
    expect(readHelp(linuxHost).runsInWsl).toBe(false);
    expect(readHelp(windowsHost).runsInWsl).toBe(false);
});

test("the names of buttons and pages in the help are those of the page", () => {
    const uiFolder = path.resolve(import.meta.dir, "..", "ui");
    const page = fs.readFileSync(path.join(uiFolder, "index.html"), "utf8");
    const situationTexts = fs.readFileSync(path.join(uiFolder, "situation.js"), "utf8");
    expect(situationTexts).toContain('"Starten"');
    expect(page.match(/Alles controleren/g)?.length).toBeGreaterThan(1);
});
