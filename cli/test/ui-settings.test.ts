import { afterEach, beforeEach, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configFilePath, parseConfig, saveConfig, type HarnessConfig } from "../src/config.ts";
import { currentHost, type HostInfo } from "../src/host.ts";
import type { CommandRunner } from "../src/process-runner.ts";
import { readRules, saveRules } from "../src/ui/rules.ts";
import { foundLanguages, readSettings, saveSettings } from "../src/ui/settings.ts";
import { draftWithModel, fieldOfServerError, findChanges, findErrors, findField, GROUPS, hasChanges, isSectionShown, isShown, makeDraft, SECTIONS } from "../ui/settings-form.js";
import { PROGRAMS } from "../ui/program-list.js";
import { addProgram, removeProgram } from "../ui/programs.js";
import { linuxHost } from "./hosts.ts";

// findmnt answers nothing, so no folder counts as a network drive.
const noCommands: CommandRunner = () => ({ status: 1, stdout: "", stderr: "" });

let tempDir = "";
let host: HostInfo;
let config: HarnessConfig;

beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-settings-test-"));
    host = { os: "linux", homeDir: linuxHost.homeDir, env: { XDG_CONFIG_HOME: tempDir, XDG_DATA_HOME: tempDir } };
    const value = {
        projectsDir: "/srv/projects",
        // Port 1 answers nothing.
        model: { serverKind: "ollama", port: 1, name: "my-agent", contextTokens: 32768, ollamaBase: "gemma4:e4b", sampling: { top_k: 40 } },
        tunnel: null,
        rulesFile: null,
        timeZone: "UTC",
    };
    config = parseConfig(value, "config.json", host);
    saveConfig(host, config);
});

afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

// Changes these fields on the page and saves them, as the button does. Gives the config afterwards.
function saveOnPage(values: Record<string, unknown>): HarnessConfig {
    const saved = makeDraft(config);
    const draft = { ...makeDraft(config), ...values };
    expect(findErrors(saved, draft, "linux")).toEqual({});
    const answer = saveSettings(host, findChanges(saved, draft), noCommands);
    expect(answer).toMatchObject({ saved: true });
    return parseConfig(JSON.parse(fs.readFileSync(configFilePath(host), "utf8")), "config.json", host);
}

function errorOf(name: string, value: unknown, hostOs = "linux"): string | undefined {
    const draft = { ...makeDraft(config), [name]: value };
    return (findErrors(makeDraft(config), draft, hostOs) as Record<string, string>)[name];
}

// The page chooses a profile, and "config set" makes one.
test("the page has a field for each setting, except the tunnel, the profiles and the name of the built model", () => {
    const names = SECTIONS.flatMap((section) => section.fields.map((field) => field.name));
    const { tunnel: _tunnel, profiles: _profiles, model, harness, ...others } = config;
    const { name: _name, ollamaBase: _ollamaBase, sampling: _sampling, ...modelFields } = model;
    const { steps, reasoningEffort, review, ...harnessFields } = harness;
    const expected = [
        ...Object.keys(others),
        "model",
        // The text of the file that rulesFile names.
        "rulesText",
        ...Object.keys(modelFields).map((name) => `model.${name}`),
        ...["temperature", "top_p", "top_k", "min_p"].map((name) => `model.sampling.${name}`),
        ...Object.keys(harnessFields).map((name) => `harness.${name}`),
        ...Object.keys(steps).map((name) => `harness.steps.${name}`),
        ...Object.keys(reasoningEffort).map((name) => `harness.reasoningEffort.${name}`),
        ...Object.keys(review).map((name) => `harness.review.${name}`),
    ];
    expect(names.toSorted()).toEqual(expected.toSorted());
});

test("each large text field shows an example while it is empty", () => {
    const fields: { name: string; kind: string; example?: string }[] = SECTIONS.flatMap((section) => section.fields);
    const textFields = fields.filter((field) => field.kind === "lines" || field.kind === "long-text");
    expect(textFields.map((field) => field.name)).toContain("protectedFiles");
    for (const field of textFields) {
        expect(field.example, field.name).toBeString();
    }
});

test("nothing changes when the user changed nothing", () => {
    expect(hasChanges(makeDraft(config), makeDraft(config))).toBe(false);
    expect(findChanges(makeDraft(config), makeDraft(config))).toEqual([]);
});

test("the numbers of the page become the numbers of the config", () => {
    const after = saveOnPage({
        "model.port": " 11435 ",
        "model.keepAliveMinutes": "45",
        "harness.toolOutputBytes": "32",
        "harness.contextShare": "55",
        "model.sampling.temperature": "0,6",
    });
    expect(after.model.port).toBe(11435);
    expect(after.model.keepAliveMinutes).toBe(45);
    expect(after.harness.toolOutputBytes).toBe(32768);
    expect(after.harness.contextShare).toBe(0.55);
    expect(after.model.sampling).toEqual({ temperature: 0.6, top_k: 40 });
    expect(makeDraft(after)["harness.contextShare"]).toBe("55");
    expect(makeDraft(after)["model.sampling.temperature"]).toBe("0,6");
});

test("an optional field that is made empty leaves the config", () => {
    config = saveOnPage({ rulesFile: "", "model.sampling.top_k": "", "model.reasoningEffort": "low" });
    expect(config.model.sampling).toEqual({});
    expect(config.model.reasoningEffort).toBe("low");
    expect(saveOnPage({ "model.reasoningEffort": "" }).model.reasoningEffort).toBeNull();
});

test("the settings of the review are saved, and empty instructions become null", () => {
    const instructions = "- Check the units.\n- Check the tests.";
    config = saveOnPage({ "harness.review.when": "always", "harness.review.rounds": "3", "harness.review.instructions": instructions });
    expect(config.harness.review).toEqual({ when: "always", minimumLines: 1, rounds: 3, instructions, model: null });
    expect(saveOnPage({ "harness.review.instructions": " " }).harness.review.instructions).toBeNull();
    expect(errorOf("harness.review.instructions", "x".repeat(4001))).toContain("4000");
});

test("another base model keeps the name of the model that up builds", () => {
    expect(saveOnPage({ model: "qwen3.8:27b" }).model).toMatchObject({ name: "my-agent", ollamaBase: "qwen3.8:27b" });
});

test("a model that Ollama uses as it is, is not replaced by the build of another one", () => {
    config = { ...config, model: { ...config.model, name: "gpt-oss:20b", ollamaBase: null } };
    saveConfig(host, config);
    expect(makeDraft(config).model).toBe("gpt-oss:20b");
    expect(saveOnPage({ model: "qwen3.8:27b" }).model).toMatchObject({ name: "agent", ollamaBase: "qwen3.8:27b" });
});

test("another server uses the model itself, and back again", () => {
    config = saveOnPage({ "model.serverKind": "openai-compatible", "model.port": "1234", model: "local-model" });
    expect(config.model).toMatchObject({ serverKind: "openai-compatible", port: 1234, name: "local-model", ollamaBase: null });
    const after = saveOnPage({ "model.serverKind": "ollama", "model.port": "11434", model: "gemma4:e4b" });
    expect(after.model).toMatchObject({ serverKind: "ollama", name: "agent", ollamaBase: "gemma4:e4b" });
});

test("the tests of the projects are saved together", () => {
    const rows = [{ project: "my.app ", value: " npm test" }, { project: "group/api", value: "go test ./..." }];
    config = saveOnPage({ testCommands: rows, languages: ["go"] });
    expect(config.testCommands).toEqual({ "my.app": "npm test", "group/api": "go test ./..." });
    expect(config.languages).toEqual(["go"]);
    expect(saveOnPage({ testCommands: [] }).testCommands).toEqual({});
});

// The host of these tests is a Linux one, and a real file on Windows has no Linux path.
test.skipIf(process.platform === "win32")("the rules of the projects are saved", () => {
    const rulesFile = path.join(tempDir, "shop-rules.md");
    fs.writeFileSync(rulesFile, "Use tabs.");
    config = saveOnPage({ projectRules: [{ project: "shop", value: rulesFile }] });
    expect(config.projectRules).toEqual({ shop: rulesFile });
});

test("the protected files are saved, one on each line", () => {
    config = saveOnPage({ protectedFiles: "LICENSE\n\n *.sql \n" });
    expect(config.protectedFiles).toEqual(["LICENSE", "*.sql"]);
    expect(makeDraft(config).protectedFiles).toBe("LICENSE\n*.sql");
});

test("the rules of a project need the full path of a file", () => {
    expect(errorOf("projectRules", [{ project: "shop", value: "rules.md" }])).toContain("volledige pad");
    expect(errorOf("projectRules", [{ project: "shop", value: "" }])).toContain("regels van shop");
});

test("a wrong value gets a Dutch error before it is sent", () => {
    expect(errorOf("model.port", "70000")).toBe("Vul een heel getal in van 1 tot en met 65535.");
    expect(errorOf("model.contextTokens", "")).toBe("Vul een heel getal in van minstens 2048.");
    expect(errorOf("model.keepAliveMinutes", "1.5")).toContain("of laat het leeg");
    expect(errorOf("model.sampling.top_p", "1,5")).toContain("van 0 tot en met 1");
    expect(errorOf("projectsDir", "E:\\projecten")).toContain("/mnt/e/projecten");
    expect(errorOf("projectsDir", "E:\\projecten", "win32")).toBeUndefined();
    expect(errorOf("projectsDir", "projecten")).toContain("volledige pad");
    expect(errorOf("timeZone", "Europe/Amsterdm")).toContain("bestaat niet");
    expect(errorOf("model", " ")).toContain("naam van het model");
    expect(errorOf("testCommands", [{ project: "../etc", value: "x" }])).toContain("../etc");
    expect(errorOf("testCommands", [{ project: "a", value: "" }])).toContain("testcommando in voor a");
    expect(errorOf("testCommands", [{ project: "a", value: "x" }, { project: "a", value: "y" }])).toContain("twee keer");
});

test("a value of before is not checked again, so it cannot block another change", () => {
    const saved = makeDraft({ ...config, timeZone: "Mars/Olympus" });
    expect(findErrors(saved, { ...saved, "model.port": "11435" }, "linux")).toEqual({});
});

test("the server refuses what the page cannot know, saves nothing, and names the field", () => {
    const before = fs.readFileSync(configFilePath(host), "utf8");
    const wrongChanges: [string, unknown][] = [["projectsDir", linuxHost.homeDir], ["rulesFile", "/no/such/file.md"], ["harness.outputTokens", 30000]];
    for (const [field, value] of wrongChanges) {
        const answer = saveSettings(host, [{ field, value }], noCommands);
        if (answer.saved) {
            throw new Error(`${field} was saved`);
        }
        expect(answer.errors.map((error) => fieldOfServerError(error.field))).toEqual([field]);
    }
    expect(fs.readFileSync(configFilePath(host), "utf8")).toBe(before);
    expect(fieldOfServerError("model.ollamaBase")).toBe("model");
    expect(fieldOfServerError("tunnel")).toBeNull();
    expect(fieldOfServerError(null)).toBeNull();
});

test("the models to choose leave out the one that up builds", async () => {
    const modelServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () => Response.json({ models: [{ name: "my-agent:latest" }, { name: "qwen3.5:9b" }, { name: "gemma4:e4b" }] }),
    });
    saveConfig(host, { ...config, model: { ...config.model, port: Number(modelServer.port) } });
    expect((await readSettings(host)).models).toEqual(["gemma4:e4b", "qwen3.5:9b"]);
    await modelServer.stop(true);
    expect((await readSettings(host)).models).toEqual([]);
});

test("each field but a choice explains itself", () => {
    for (const section of SECTIONS) {
        for (const field of section.fields as { name: string; kind: string; help?: string }[]) {
            const isExplainedBySection = ["choice", "programs", "model"].includes(field.kind);
            expect(isExplainedBySection || field.help !== undefined, field.name).toBe(true);
        }
    }
});

test("another server than Ollama shows no section about Ollama and no empty section", () => {
    const shownTitles = (serverKind: "ollama" | "openai-compatible") => {
        const draft = makeDraft({ ...config, model: { ...config.model, serverKind } });
        const modelGroup = GROUPS.find((group) => group.id === "model")!;
        return [...modelGroup.sections, ...modelGroup.moreSections].filter((section) => isSectionShown(section, draft)).map((section) => section.title);
    };
    expect(shownTitles("ollama")).toEqual(["Model", "Instellingen van Ollama zelf", "Gedrag van het model"]);
    expect(shownTitles("openai-compatible")).toEqual(["Model"]);
});

test("everything about the coding rules is in one section", () => {
    const sections = SECTIONS.filter((section) => section.fields.some((field) => /rules/i.test(field.name)));
    expect(sections.map((section) => section.fields.map((field) => field.name))).toEqual([["rulesText", "rulesFile", "projectRules"]]);
});

test("the page asks for the path of the rules only when it cannot read them", () => {
    const rulesFileField = findField("rulesFile");
    expect(isShown(rulesFileField, makeDraft(config, "- one"))).toBe(false);
    const saved = makeDraft({ ...config, rulesFile: "/no/such/file.md" }, null);
    expect(isShown(rulesFileField, saved)).toBe(true);
    expect(findChanges(saved, { ...saved, rulesFile: "" })).toEqual([{ field: "rulesFile", value: null }]);
});

test("changed rules are no change of the config", () => {
    const saved = makeDraft(config, "- old");
    const draft = { ...saved, rulesText: "- new" };
    expect(hasChanges(saved, draft)).toBe(true);
    expect(findChanges(saved, draft)).toEqual([]);
    expect(findErrors(saved, draft, "linux")).toEqual({});
    expect(findErrors(saved, { ...saved, rulesText: "x".repeat(20_001) }, "linux").rulesText).toContain("te lang");
});

function savedRulesFile(): string | null {
    return parseConfig(JSON.parse(fs.readFileSync(configFilePath(host), "utf8")), "config.json", host).rulesFile;
}

// On Windows these tests give a Linux host a Windows path, which the config refuses.
test.skipIf(process.platform === "win32")("the first rules get a file of their own, which replaces no other file", () => {
    const { filePath } = readRules(host, null);
    saveRules(host, "- Use clear names", "", noCommands);
    expect(savedRulesFile()).toBe(filePath);
    expect(readRules(host, filePath).text).toBe("- Use clear names");

    saveConfig(host, config);
    expect(() => saveRules(host, "- Other", "", noCommands)).toThrow("exists already");
    expect(fs.readFileSync(filePath, "utf8")).toBe("- Use clear names");
    expect(savedRulesFile()).toBeNull();
});

test.skipIf(process.platform === "win32")("rules that changed on disk are not replaced, and keep their Windows line ends", () => {
    const rulesFile = path.join(tempDir, "rules.md");
    fs.writeFileSync(rulesFile, "- one\r\n- two\r\n");
    saveConfig(host, { ...config, rulesFile });
    expect(() => saveRules(host, "- three", "- one", noCommands)).toThrow("changed since you opened this page");
    saveRules(host, "- one\n- three\n", "- one\r\n- two\r\n", noCommands);
    expect(fs.readFileSync(rulesFile, "utf8")).toBe("- one\r\n- three\r\n");

    fs.rmSync(rulesFile);
    expect(readRules(host, rulesFile).text).toBeNull();
    expect(() => saveRules(host, "- three", "", noCommands)).toThrow("could not read");
});

test("an added program is saved, and a removed one is gone", () => {
    const lua = PROGRAMS.find((program) => program.name === "Lua")!;
    const rust = PROGRAMS.find((program) => program.name === "Rust")!;
    const draft = makeDraft(config);
    for (const program of [lua, rust]) {
        const { field, value } = addProgram(program, draft);
        draft[field] = value;
    }
    config = saveOnPage({ languages: draft.languages, packages: draft.packages });
    expect(config.languages).toEqual(["rust"]);
    expect(config.packages).toEqual(["lua5.4"]);

    const removed = removeProgram(lua, makeDraft(config));
    config = saveOnPage({ [removed.field]: removed.value });
    expect(config.packages).toEqual([]);
});

test("the server gives the languages that it found, each with the file that shows it", () => {
    const projectsDir = path.join(tempDir, "projects");
    fs.mkdirSync(path.join(projectsDir, "shop", "backend"), { recursive: true });
    fs.writeFileSync(path.join(projectsDir, "shop", "backend", "go.mod"), "");
    fs.writeFileSync(path.join(projectsDir, "CMakeLists.txt"), "");
    const found = foundLanguages(projectsDir, currentHost());
    expect(found).toEqual([{ language: "cpp", file: "CMakeLists.txt" }, { language: "go", file: "shop/backend/go.mod" }]);
});

test("a profile is chosen, and turned off when the user picks another model", () => {
    config = { ...config, profiles: { big: { model: { ollamaBase: "qwen3.8:27b" } }, careful: { harness: { steps: { build: 100 } } } } };
    saveConfig(host, config);
    config = saveOnPage({ profile: "big" });
    expect(config.profile).toBe("big");
    expect(draftWithModel(config, "gpt-oss:20b")).toMatchObject({ model: "gpt-oss:20b", profile: "" });
    config = saveOnPage({ profile: "careful" });
    expect(draftWithModel(config, "gpt-oss:20b")).toMatchObject({ model: "gpt-oss:20b", profile: "careful" });
    expect(saveOnPage({ profile: "" }).profile).toBeNull();
});
