import { expect, test } from "bun:test";
import { foundCodeText } from "../src/commands/mcp.ts";

test("foundCodeText gives the code of each file with line numbers, after a note that says where it comes from", () => {
    const hits = [
        { path: "src/pump.py", lines: [{ number: 3, text: "PUMP_SPEED = 40" }, { number: 9, text: "    return PUMP_SPEED" }] },
        { path: "src/valve.py", lines: [{ number: 1, text: "import pump" }] },
    ];
    const text = foundCodeText("/projects/plant", hits);
    expect(text).toContain("is not chosen by the local model");
    expect(text).toContain("found it in /projects/plant,");
    expect(text).toEndWith(")\nsrc/pump.py\n  3: PUMP_SPEED = 40\n  ...\n  9:     return PUMP_SPEED\nsrc/valve.py\n  1: import pump");
});

test("foundCodeText leaves out a file without code to show", () => {
    const hits = [
        { path: "src/pump.py", lines: [{ number: 3, text: "PUMP_SPEED = 40" }] },
        { path: "src/long.py", lines: [] },
    ];
    expect(foundCodeText("/projects/plant", hits)).not.toContain("src/long.py");
});

test("foundCodeText gives nothing when the search found no code", () => {
    expect(foundCodeText("/projects/plant", [])).toBeNull();
    expect(foundCodeText("/projects/plant", [{ path: "src/long.py", lines: [] }])).toBeNull();
});
