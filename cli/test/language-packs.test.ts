import { expect, test } from "bun:test";
import { extraPackages, LANGUAGE_NAMES } from "../src/language-packs.ts";

test("extraPackages is empty without languages", () => {
    expect(extraPackages([])).toBe("");
});

test("extraPackages lists each Debian package once, sorted", () => {
    expect(extraPackages(["rust", "go", "rust"])).toBe("cargo golang-go rustc");
});

test("extraPackages refuses a language that is not in the list", () => {
    expect(() => extraPackages(["cobol"])).toThrow(/unknown language cobol/);
});

test("each package name is a plain Debian name, safe on the apt-get command line", () => {
    expect(LANGUAGE_NAMES).toEqual(["go", "java", "ruby", "rust"]);
    for (const language of LANGUAGE_NAMES) {
        for (const packageName of extraPackages([language]).split(" ")) {
            expect(packageName).toMatch(/^[a-z0-9][a-z0-9.+-]*$/);
        }
    }
});
