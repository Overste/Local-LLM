import { expect, test } from "bun:test";
import { passageAround, splitIndentedLines } from "../../opencode/config/search/explore-passages.ts";

// The text of the passage around the only line that holds wanted, with "..." between its parts.
function passageText(code: string, wanted: string, maximumLines: number): string {
    const lines = splitIndentedLines(code);
    const index = lines.texts.findIndex((text) => text.includes(wanted));
    const parts = passageAround(lines, index, maximumLines).map((range) => lines.texts.slice(range.first, range.last + 1).join("\n"));
    return parts.join("\n...\n");
}

const PYTHON_CODE = `import os


class Pump:
    size = 3

    # Starts slowly.
    @logged
    def start(self):
        if self.empty:
            return

        self.speed = 40

    def stop(self):
        self.speed = 0
`;

test("passageAround gives a short file whole", () => {
    expect(passageText("a = 1\nb = 2\n", "b = 2", 5)).toBe("a = 1\nb = 2");
});

test("passageAround gives the whole function with its comment and annotation, after the header of its class", () => {
    expect(passageText(PYTHON_CODE, "self.speed = 40", 8)).toBe(
        "class Pump:\n...\n" +
            "    # Starts slowly.\n    @logged\n    def start(self):\n        if self.empty:\n            return\n\n        self.speed = 40",
    );
});

test("passageAround gives the function for a line of its annotation", () => {
    expect(passageText(PYTHON_CODE, "@logged", 8)).toBe(passageText(PYTHON_CODE, "self.speed = 40", 8));
});

test("passageAround gives the largest block that fits, not the smallest", () => {
    expect(passageText(PYTHON_CODE, "self.speed = 40", 13)).toBe(PYTHON_CODE.slice(PYTHON_CODE.indexOf("class Pump")).trimEnd());
});

const PHP_CODE = `<?php

#[Route('/tanks')]
class TankController
{
    #[Route('/{id}/drain')]
    public function drain(
        Tank $tank,
    ): Response {
        if ($tank->isEmpty()) {
            return $this->nothing();
        } else {
            $tank->open();
        }
    }

    public function fill(Tank $tank): Response
    {
        $tank->pump();
    }
}
`;

test("passageAround follows brackets on their own line, a header over several lines and an else", () => {
    const drain = PHP_CODE.slice(PHP_CODE.indexOf("    #[Route('/{id}/drain')]"), PHP_CODE.indexOf("\n\n    public function fill"));
    expect(passageText(PHP_CODE, "$tank->open()", 12)).toBe(`#[Route('/tanks')]\nclass TankController\n...\n${drain}`);
    expect(passageText(PHP_CODE, "$tank->pump()", 12)).toBe(
        "#[Route('/tanks')]\nclass TankController\n...\n" +
            "    public function fill(Tank $tank): Response\n    {\n        $tank->pump();\n    }",
    );
});

test("passageAround gives the lines around one in a block that is too long, after the header of that block", () => {
    const body = Array.from({ length: 100 }, (_, index) => `    step_${index}()`);
    const code = `def run():\n${body.join("\n")}\n`;
    const passage = passageText(code, "step_50()", 30).split("\n");
    expect(passage.slice(0, 3)).toEqual(["def run():", "...", "    step_40()"]);
    expect(passage[passage.length - 1]).toBe("    step_60()");
});

test("passageAround gives the section of a config file", () => {
    const code = "tank:\n    size: 3\npump:\n    speed: 40\n    count: 2\nvalve:\n    open: no\n";
    expect(passageText(code, "speed: 40", 4)).toBe("pump:\n    speed: 40\n    count: 2");
});
