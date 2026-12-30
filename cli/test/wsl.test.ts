import { expect, test } from "bun:test";
import type { CommandRunner } from "../src/process-runner.ts";
import { windowsProjectsDir } from "../src/wsl.ts";
import { linuxHost, windowsHost } from "./hosts.ts";

const wslHost = { ...linuxHost, env: { ...linuxHost.env, WSL_DISTRO_NAME: "Ubuntu" } };

test("in WSL, wslpath gives the Windows name of the projects folder", () => {
    const calls: unknown[] = [];
    const wslpath: CommandRunner = (command, args, options) => {
        calls.push([command, args, options]);
        return { status: 0, stdout: "E:\\projects\n", stderr: "" };
    };
    expect(windowsProjectsDir("/mnt/e/projects", wslHost, wslpath)).toBe("E:\\projects");
    expect(calls).toEqual([["wslpath", ["-w", "/mnt/e/projects"], { cwd: "/" }]]);
});

test("without wslpath the start goes on with the Linux name", () => {
    const missing: CommandRunner = () => ({ status: 127, stdout: "", stderr: "not found" });
    expect(windowsProjectsDir("/mnt/e/projects", wslHost, missing)).toBe("/mnt/e/projects");
});

test("outside WSL no command runs", () => {
    const refuse: CommandRunner = () => {
        throw new Error("no command should run");
    };
    expect(windowsProjectsDir("/home/ann/projects", linuxHost, refuse)).toBe("/home/ann/projects");
    expect(windowsProjectsDir("E:\\projects", windowsHost, refuse)).toBe("E:\\projects");
});
