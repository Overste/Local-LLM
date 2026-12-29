// Runs one TypeScript file of a project without its dependencies, which are not installed. A name
// that the file imports is taken from stubs, and is a function that gives undefined when stubs does
// not hold it. Gives the values of the names in exportedNames.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const IMPORT_STATEMENT = /^import\s[\s\S]*?["'][^"']+["'];?$/gm;

export function loadTypeScript(file, exportedNames, stubs) {
    const source = readFileSync(file, "utf8").replace(IMPORT_STATEMENT, "").replace(/^export (?=const|let|function|async|class|type|interface|enum)/gm, "");
    const code = stripTypeScriptTypes(source);
    const names = new Proxy(stubs, {
        has: (target, name) => typeof name === "string" && (name in target || !(name in globalThis)),
        get: (target, name) => {
            if (name in target) {
                return target[name];
            }
            return () => undefined;
        },
    });
    // "with" makes each name that the file does not declare itself come from names.
    return new Function("names", `with (names) { return (() => { ${code}\nreturn { ${exportedNames.join(", ")} }; })(); }`)(names);
}
