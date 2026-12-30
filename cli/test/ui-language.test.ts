import { afterEach, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { chooseLanguage, LANGUAGES, setLanguage, translate } from "../ui/language.js";
import { describeModel } from "../ui/models-text.js";
import { makeDraft } from "../ui/settings-form.js";
import { describeCheck } from "../ui/situation.js";
import { groupChecks, stepText } from "../ui/texts.js";

const UI_FOLDER = path.resolve(import.meta.dir, "..", "ui");

// These hold the names of verify, the names of programs and the translations themselves.
const FILES_WITH_OTHER_TEXTS = ["texts.js", "program-list.js", "language.js", "texts-en.js"];

// Texts that are the same in each language, and words that the page never shows.
const NOT_TRANSLATED = [
    "Local-LLM", "local-llm opencode", "OpenCode", "Ollama", "Docker", "Status", "Model", "GPU", "Containers", "Agent",
    "Filters", "Top P", "Top K", "Min P", "Tests", "Context, in tokens",
    "macOS", "sudo apt install openssh-server",
    "Content-Type", "Authorization", "POST", "Escape", "Zed", "JetBrains", "Neovim", "VS Code",
    "OLLAMA_FLASH_ATTENTION", "OLLAMA_KV_CACHE_TYPE", "OLLAMA_MAX_LOADED_MODELS", "OLLAMA_NUM_PARALLEL",
];

function readUiFile(fileName: string): string {
    return fs.readFileSync(path.join(UI_FOLDER, fileName), "utf8");
}

// The texts in the scripts: what goes to translate, and each other text that starts as a sentence does.
function textsInScripts(): string[] {
    const texts: string[] = [];
    const fileNames = fs.readdirSync(UI_FOLDER).filter((name) => name.endsWith(".js") && !FILES_WITH_OTHER_TEXTS.includes(name));
    for (const fileName of fileNames) {
        const code = readUiFile(fileName).replace(/^\s*\/\/.*$/gm, "");
        for (const match of code.matchAll(/translate\(\s*("(?:[^"\\\n]|\\.)*")/g)) {
            texts.push(JSON.parse(match[1]));
        }
        for (const match of code.matchAll(/"[A-Z](?:[^"\\\n]|\\.)*"/g)) {
            texts.push(JSON.parse(match[0]));
        }
    }
    return texts.filter((text) => text !== "");
}

// The same texts of a page that language-page.js translates: each element with a text of its own,
// with the elements in it, and each aria-label.
function textsInPage(fileName: string): string[] {
    const body = readUiFile(fileName).split("<body>")[1].split("</body>")[0];
    const texts = [...body.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]);
    const openElements: { start: number; hasOwnText: boolean }[] = [];
    let textEnd = -1;
    for (const match of body.matchAll(/<(\/?)([a-z0-9]+)[^>]*>([^<]*)/g)) {
        const [whole, slash, tagName, textAfter] = match;
        const contentStart = match.index + whole.length - textAfter.length;
        if (slash === "/") {
            const closed = openElements.pop();
            const isInsideOther = openElements.some((element) => element.hasOwnText);
            if (closed?.hasOwnText && !isInsideOther && closed.start > textEnd) {
                texts.push(body.slice(closed.start, match.index).trim());
                textEnd = match.index;
            }
        } else if (tagName !== "input") {
            openElements.push({ start: contentStart, hasOwnText: false });
        }
        const current = openElements.at(-1);
        if (textAfter.trim() !== "" && current !== undefined) {
            current.hasOwnText = true;
        }
    }
    return texts;
}

function namesInBraces(text: string): string[] {
    return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).toSorted();
}

afterEach(() => {
    setLanguage("nl");
});

test("each text of the page has a translation, and no translation is left over", () => {
    const texts = new Set([...textsInScripts(), ...textsInPage("index.html"), ...textsInPage("view.html"), "Afscherming", "Je projecten", "Model en agent"]);
    const translatable = [...texts].filter((text) => !NOT_TRANSLATED.includes(text)).toSorted();
    for (const language of LANGUAGES.filter((candidate) => candidate.code !== "nl")) {
        expect(Object.keys(language.texts).toSorted()).toEqual(translatable);
        for (const [text, translation] of Object.entries(language.texts)) {
            expect(namesInBraces(translation)).toEqual(namesInBraces(text));
        }
    }
});

test("no text of the page is put together without a translation", () => {
    const scripts = fs.readdirSync(UI_FOLDER).filter((name) => name.endsWith(".js") && !FILES_WITH_OTHER_TEXTS.includes(name));
    for (const fileName of scripts) {
        const sentences = [...readUiFile(fileName).matchAll(/`[A-Z][^`]* [^`]*`/g)].map((match) => match[0]);
        expect(sentences.filter((sentence) => !sentence.startsWith("`Bearer "))).toEqual([]);
    }
});

test("the page takes the language of the system, unless the user chose one", () => {
    expect(chooseLanguage("", ["nl-BE", "en"])).toBe("nl");
    expect(chooseLanguage("", ["de-DE", "nl", "en"])).toBe("nl");
    expect(chooseLanguage("", ["en-US", "nl"])).toBe("en");
    expect(chooseLanguage("", ["ja"])).toBe("en");
    expect(chooseLanguage("nl", ["en-US"])).toBe("nl");
    expect(chooseLanguage("xx", ["nl"])).toBe("nl");
});

test("a value in a text is taken as it is", () => {
    expect(translate("Niets antwoordt op {url}", { url: "$& {url}" })).toBe("Niets antwoordt op $& {url}");
});

test("the page in English has English texts and numbers", () => {
    setLanguage("en");
    expect(describeCheck(null, "")).toEqual({ text: "Not checked since the last start, or since you opened this page.", kind: "" });
    expect(describeModel("other:4b", 3.4, { suggested: [], gpuGigabytes: 8 })).toBe("3.4 GB. Probably fits in your GPU.");
    // verify itself is in English already.
    expect(stepText("starting the relay and the proxy")).toBe("starting the relay and the proxy");
    const groups = groupChecks([{ name: "model endpoint answers", result: "pass", detail: "" }]);
    expect(groups).toEqual([{ title: "Model and agent", checks: [{ text: "model endpoint answers", result: "pass", detail: "" }] }]);
});
