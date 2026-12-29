import { loadTypeScript } from "./load-typescript.mjs";

const { getNameInitial } = loadTypeScript("packages/excalidraw/clients.ts", ["getNameInitial"], {});

const expected = [
    ["John Alan Doe", "JD"],
    ["john doe", "JD"],
    ["  Ada   Lovelace ", "AL"],
    ["Alan", "A"],
    ["z", "Z"],
    ["", "?"],
    [undefined, "?"],
    [null, "?"],
];

for (const [name, initials] of expected) {
    const result = getNameInitial(name);
    if (result !== initials) {
        console.log(`the name ${JSON.stringify(name)} gives ${JSON.stringify(result)}, expected ${JSON.stringify(initials)}`);
        process.exit(1);
    }
}
