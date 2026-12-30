import { expect, test } from "bun:test";
import { isPackageName, LANGUAGE_NAMES } from "../src/language-packs.ts";
import { PROGRAMS } from "../ui/program-list.js";
import { listPrograms, searchPrograms } from "../ui/programs.js";

const emptyDraft = { languages: [] as string[], packages: [] as string[] };
const foundGo = [{ language: "go", file: "shop/go.mod" }];

function resultsFor(text: string, draft = emptyDraft) {
    return searchPrograms(text, draft, foundGo).map(({ program, canAdd }) => ({ name: program.name, canAdd }));
}

test("the list of programs has each language of the config, and further only package names", () => {
    const languages = PROGRAMS.flatMap((program) => program.language ?? []);
    expect(languages.toSorted()).toEqual(LANGUAGE_NAMES);
    for (const program of PROGRAMS.filter(({ language }) => language === undefined)) {
        expect(isPackageName(program.packageName ?? ""), program.name).toBe(true);
    }
});

test("one list shows what the user added, what was found and what is always there", () => {
    const rows = listPrograms({ languages: ["go", "rust"], packages: ["ghc", "htop"] }, [...foundGo, { language: "ruby", file: "Gemfile" }]);
    expect(rows.map(({ program, text, isRemovable }) => [program.name, text, isRemovable])).toEqual([
        ["Go", "Zelf toegevoegd. Ook gevonden in je projecten: shop/go.mod.", true],
        ["Rust", "Zelf toegevoegd.", true],
        ["Haskell", "Zelf toegevoegd. Pakket van Debian: ghc.", true],
        ["htop", "Zelf toegevoegd.", true],
        ["Ruby", "Gevonden in je projecten: Gemfile.", false],
        ["Node", "Zit er altijd in.", false],
        ["PHP", "Zit er altijd in.", false],
        ["Python", "Zit er altijd in.", false],
    ]);
});

test("a language is found by its ordinary name, another name or its package", () => {
    for (const text of ["Haskell", " hask", "ghc"]) {
        expect(resultsFor(text)).toEqual([{ name: "Haskell", canAdd: true }]);
    }
    expect(resultsFor("g++")).toEqual([{ name: "C/C++", canAdd: true }]);
    // The exact name comes first.
    expect(resultsFor("r")[0]).toEqual({ name: "R", canAdd: true });
    expect(resultsFor("")).toEqual([]);
});

test("what is in the container already, or not in Debian, cannot be added", () => {
    expect(resultsFor("typescript")).toEqual([{ name: "Node", canAdd: false }]);
    expect(resultsFor("golang")).toEqual([{ name: "Go", canAdd: false }]);
    expect(resultsFor("haskell", { languages: [], packages: ["ghc"] })).toEqual([{ name: "Haskell", canAdd: false }]);
    expect(resultsFor("c#")).toEqual([{ name: "C#", canAdd: false }]);
});

test("an unknown name can only be added when it can be a package of Debian", () => {
    expect(resultsFor("htop")).toEqual([{ name: "htop", canAdd: true }]);
    expect(resultsFor("htop", { languages: [], packages: ["htop"] })).toEqual([{ name: "htop", canAdd: false }]);
    expect(resultsFor("no such thing")).toEqual([]);
});
