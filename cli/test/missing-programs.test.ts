import { expect, test } from "bun:test";
import { bareRepositorySettingIsMissing, setBareRepositorySetting } from "../src/git-settings.ts";
import { missingPrograms } from "../src/missing-programs.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { linuxHost, windowsHost } from "./hosts.ts";

const nothingInstalled: CommandRunner = () => ({ status: 127, stdout: "", stderr: "not found" });
const everythingInstalled: CommandRunner = () => ({ status: 0, stdout: "", stderr: "" });

test("on Windows each missing program comes with its winget command", () => {
    const commands = missingPrograms(windowsHost, false, nothingInstalled).map((program) => program.install);
    expect(commands).toEqual([
        "winget install --id Docker.DockerDesktop --exact",
        "winget install --id Git.Git --exact",
        "winget install --id Ollama.Ollama --exact",
    ]);
});

test("elsewhere each missing program comes with its page", () => {
    const pages = missingPrograms(linuxHost, false, nothingInstalled).map((program) => program.install);
    expect(pages.every((page) => page.startsWith("https://"))).toBe(true);
});

test("nothing is missing when the programs and the model server are there", () => {
    expect(missingPrograms(linuxHost, true, everythingInstalled)).toEqual([]);
});

function gitWith(version: string, settingStatus: number): CommandRunner {
    return (_command, args) => {
        if (args[0] === "--version") {
            return { status: 0, stdout: `git version ${version}\n`, stderr: "" };
        }
        return { status: settingStatus, stdout: "", stderr: "" };
    };
}

test("the git setting is missing only when git knows it and it has no value", () => {
    expect(bareRepositorySettingIsMissing(gitWith("2.43.0", 1))).toBe(true);
    expect(bareRepositorySettingIsMissing(gitWith("3.0.1.windows.1", 1))).toBe(true);
    expect(bareRepositorySettingIsMissing(gitWith("2.43.0", 0))).toBe(false);
    expect(bareRepositorySettingIsMissing(gitWith("2.37.9", 1))).toBe(false);
    expect(bareRepositorySettingIsMissing(nothingInstalled)).toBe(false);
});

test("a failure to set the git setting gives what git says", () => {
    const failing: CommandRunner = () => ({ status: 255, stdout: "", stderr: "could not lock config file\n" });
    expect(setBareRepositorySetting(failing)).toBe("could not lock config file");
    expect(setBareRepositorySetting(everythingInstalled)).toBeNull();
});
