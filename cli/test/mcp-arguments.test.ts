import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import { argumentProblem, hintsOf } from "../src/commands/mcp.ts";
import { linuxHost } from "./hosts.ts";

const projectsDir = mkdtempSync(path.join(os.tmpdir(), "mcp-arguments-"));

test("hints are optional, and must be a text of at most 500 characters", () => {
    const question = "Which command purges API tokens?";
    expect(argumentProblem({ project: projectsDir, question }, linuxHost, projectsDir)).toBeNull();
    expect(argumentProblem({ project: projectsDir, question, hints: "PurgeApiTokensCommand" }, linuxHost, projectsDir)).toBeNull();
    expect(argumentProblem({ project: projectsDir, question, hints: 42 }, linuxHost, projectsDir)).toBe("hints must be a text");
    expect(argumentProblem({ project: projectsDir, question, hints: "x".repeat(501) }, linuxHost, projectsDir)).toBe(
        "hints must be at most 500 characters",
    );
});

test("hintsOf trims the hints and gives null for none or only spaces", () => {
    expect(hintsOf({ hints: "  ApiToken  " })).toBe("ApiToken");
    expect(hintsOf({ hints: "   " })).toBeNull();
    expect(hintsOf({})).toBeNull();
});
