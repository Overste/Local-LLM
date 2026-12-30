import { expect, test } from "bun:test";
import { extraPackages, isPackageName, LANGUAGE_NAMES } from "../src/language-packs.ts";

test("extraPackages is empty without languages", () => {
    expect(extraPackages([], [])).toBe("");
});

test("extraPackages lists each Debian package once, sorted", () => {
    expect(extraPackages(["rust", "go", "rust"], [])).toBe("cargo golang-go rustc");
});

test("extraPackages refuses a language that is not in the list", () => {
    expect(() => extraPackages(["cobol"], [])).toThrow(/unknown language cobol/);
});

test("each package name is a plain Debian name, safe on the apt-get command line", () => {
    expect(LANGUAGE_NAMES).toEqual(["cpp", "elixir", "go", "java", "ruby", "rust"]);
    for (const language of LANGUAGE_NAMES) {
        for (const packageName of extraPackages([language], []).split(" ")) {
            expect(packageName).toMatch(/^[a-z0-9][a-z0-9.+-]*$/);
        }
    }
});

test("extraPackages adds the packages of the config", () => {
    expect(extraPackages(["go"], ["lua5.4", "golang-go"])).toBe("golang-go lua5.4");
});

// apt-get reads a name that ends in "-" as a package to remove, and one that starts with "-" as an option.
test("isPackageName accepts only a name that apt-get installs", () => {
    for (const name of ["ghc", "g++", "lua5.4", "libstdc++6", "r-base-core"]) {
        expect(isPackageName(name)).toBe(true);
    }
    for (const name of ["", "a", "-y", "bash-", "Ghc", "ghc=9.6", "ghc/sid", "a b", "a;b", "$(id)", "./x.deb", "a*", "a\nb", "ghc\n"]) {
        expect(isPackageName(name)).toBe(false);
    }
});
