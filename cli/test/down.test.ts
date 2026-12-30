import { expect, test } from "bun:test";
import { runDown } from "../src/commands/down.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError } from "./hosts.ts";

// Answers docker ps with these containers and remembers every docker stop.
function dockerWith(containers: string, stopped: string[][]): CommandRunner {
    return (_command, args) => {
        if (args[0] === "ps") {
            return { status: 0, stdout: containers, stderr: "" };
        }
        stopped.push(args);
        return { status: 0, stdout: "", stderr: "" };
    };
}

test("down stops the containers of up and leaves an OpenCode session alone", () => {
    const stopped: string[][] = [];
    runDown(dockerWith("aaa relay\nbbb opencode\nccc ollama-proxy\nddd test-runner\neee tunnel\n", stopped));
    expect(stopped).toEqual([["stop", "aaa", "ccc", "ddd", "eee"]]);
});

test("down stops nothing when nothing of up runs", () => {
    const stopped: string[][] = [];
    runDown(dockerWith("", stopped));
    runDown(dockerWith("bbb opencode\n", stopped));
    expect(stopped).toEqual([]);
});

test("down says why it cannot stop the containers", () => {
    const dockerIsOff: CommandRunner = () => ({ status: 1, stdout: "", stderr: "Cannot connect to the Docker daemon\n" });
    const error = catchHarnessError(() => runDown(dockerIsOff));
    expect(error.what).toBe("`docker ps` failed with status 1: Cannot connect to the Docker daemon");
    expect(error.fix).toBe("start Docker");
});
