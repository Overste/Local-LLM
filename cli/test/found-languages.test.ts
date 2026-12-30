import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_HARNESS_SETTINGS } from "../src/config.ts";
import type { ComposeContext } from "../src/docker.ts";
import { buildImage, findLanguages, readFoundLanguages, updateFoundLanguages } from "../src/found-languages.ts";
import { currentHost } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { catchHarnessError } from "./hosts.ts";

const host = currentHost();
let tempDir = "";
let projectsDir = "";
let runDir = "";

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "found-languages-test-"));
    projectsDir = path.join(tempDir, "projects");
    runDir = path.join(tempDir, "run");
    fs.mkdirSync(projectsDir);
    fs.mkdirSync(runDir);
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

function addFile(...parts: string[]): string {
    const filePath = path.join(projectsDir, ...parts);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, "");
    return filePath;
}

function contextWith(languages: string[], foundLanguages: string[]): ComposeContext {
    return {
        host,
        config: {
            projectsDir,
            model: { serverKind: "ollama", port: 11434, name: "agent", contextTokens: 32768, ollamaBase: null, sampling: {}, keepAliveMinutes: null, reasoningEffort: null, draftTokens: null },
            tunnel: null,
            rulesFile: null,
            timeZone: "UTC",
            languages,
            testCommands: {},
            projectRules: {},
            protectedFiles: [],
            packages: [],
            profile: null,
            profiles: {},
            harness: DEFAULT_HARNESS_SETTINGS,
        },
        projectsDir,
        windowsProjectsDir: projectsDir,
        runtime: { kind: "other", operatingSystem: "Test OS", rootless: false },
        filesDir: path.join(tempDir, "files"),
        runDir,
        userIds: null,
        foundLanguages,
    };
}

// Records the packages of each build.
function buildRunner(builds: string[], status: number): CommandRunner {
    return (_command, args, options) => {
        expect(args.slice(-2)).toEqual(["build", "opencode"]);
        builds.push(options?.env?.EXTRA_PACKAGES ?? "");
        return { status, stdout: "", stderr: "no internet" };
    };
}

test("findLanguages finds a project, one in a group and one with its code in a folder", () => {
    const goFile = addFile("go-app", "go.mod");
    const rubyFile = addFile("group", "ruby-app", "Gemfile");
    addFile("web-app", "package.json");
    expect(findLanguages(projectsDir, host)).toEqual(new Map([["go", goFile], ["ruby", rubyFile]]));
});

test("findLanguages skips packages, hidden folders and deeper folders", () => {
    addFile("app", "vendor", "go.mod");
    addFile("node_modules", "package", "Gemfile");
    addFile(".cache", "Cargo.toml");
    addFile("app", "src", "deep", "pom.xml");
    fs.mkdirSync(path.join(projectsDir, "folder", "go.mod"), { recursive: true });
    expect(findLanguages(projectsDir, host).size).toBe(0);
});

test("a new language builds the image once and is remembered", () => {
    addFile("go-app", "go.mod");
    const builds: string[] = [];
    const context = updateFoundLanguages(contextWith(["ruby"], []), false, buildRunner(builds, 0));
    expect(context.foundLanguages).toEqual(["go"]);
    expect(builds).toEqual(["golang-go ruby"]);
    expect(readFoundLanguages(host, runDir)).toEqual(["go"]);

    updateFoundLanguages(context, false, buildRunner(builds, 0));
    expect(builds).toHaveLength(1);
});

test("a language that the config holds already needs no build", () => {
    addFile("go-app", "go.mod");
    const builds: string[] = [];
    updateFoundLanguages(contextWith(["go"], []), false, buildRunner(builds, 0));
    expect(builds).toEqual([]);
    expect(readFoundLanguages(host, runDir)).toEqual(["go"]);
});

test("a language that no project uses anymore leaves the image", () => {
    const builds: string[] = [];
    const context = updateFoundLanguages(contextWith([], ["go"]), false, buildRunner(builds, 0));
    expect(context.foundLanguages).toEqual([]);
    expect(builds).toEqual([""]);
});

test("a failed build keeps the image of before", () => {
    addFile("go-app", "go.mod");
    const context = updateFoundLanguages(contextWith([], []), false, buildRunner([], 1));
    expect(context.foundLanguages).toEqual([]);
    expect(readFoundLanguages(host, runDir)).toEqual([]);
});

test("readFoundLanguages leaves out what this version does not know", () => {
    fs.writeFileSync(path.join(runDir, "found-languages.json"), '["cobol", "go"]');
    expect(readFoundLanguages(host, runDir)).toEqual(["go"]);
    fs.writeFileSync(path.join(runDir, "found-languages.json"), "not json");
    expect(readFoundLanguages(host, runDir)).toEqual([]);
});

test("a CMake project gets C++, and a Mix project Elixir", () => {
    addFile("engine", "CMakeLists.txt");
    addFile("chat", "mix.exs");
    expect([...findLanguages(projectsDir, host).keys()].sort()).toEqual(["cpp", "elixir"]);
});

test("buildImage builds with the packages of the config", () => {
    const builds: string[] = [];
    const context = contextWith([], []);
    context.config.packages = ["ghc"];
    buildImage(context, false, buildRunner(builds, 0));
    expect(builds).toEqual(["ghc"]);
});

test("buildImage names a package that Debian does not have", () => {
    const messages = ["E: Unable to locate package cobolt", "E: Package 'cobolt' has no installation candidate"];
    for (const message of messages) {
        const runner: CommandRunner = () => ({ status: 1, stdout: `#9 0.5 ${message}`, stderr: "failed to solve" });
        const error = catchHarnessError(() => buildImage(contextWith([], []), false, runner));
        expect(error.what).toBe("Debian has no package cobolt");
        expect(error.fix).toContain("packages");
    }
    expect(catchHarnessError(() => buildImage(contextWith([], []), false, buildRunner([], 1))).what).toContain("no internet");
});

test("buildImage lets Docker print what apt-get says, and shows only the end of it", () => {
    let buildArgs: string[] = [];
    const lines = Array.from({ length: 200 }, (_value, index) => `line ${index}`).join("\n");
    const runner: CommandRunner = (_command, args) => {
        buildArgs = args;
        return { status: 1, stdout: "", stderr: lines };
    };
    const error = catchHarnessError(() => buildImage(contextWith([], []), false, runner));
    // With --quiet, Docker leaves out the output of the commands in the Dockerfile.
    expect(buildArgs).not.toContain("--quiet");
    expect(error.what).toContain("line 199");
    expect(error.what).not.toContain("line 100\n");
});
