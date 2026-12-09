// Compiles one executable per OS into cli/dist, with a .sha256 file next to each.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { TOOL_NAME } from "../src/constants.ts";

interface BuildTarget {
    bunTarget: string;
    outputName: string;
}

const targets: BuildTarget[] = [
    { bunTarget: "bun-linux-x64", outputName: `${TOOL_NAME}-linux-x64` },
    { bunTarget: "bun-darwin-arm64", outputName: `${TOOL_NAME}-darwin-arm64` },
    { bunTarget: "bun-windows-x64", outputName: `${TOOL_NAME}-windows-x64.exe` },
];

const cliDir = path.resolve(import.meta.dir, "..");
const distDir = path.join(cliDir, "dist");

// Start clean, so an old file cannot end up in a release.
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

for (const target of targets) {
    const outputPath = path.join(distDir, target.outputName);
    console.log(`Building ${target.outputName} (${target.bunTarget})`);

    const result = Bun.spawnSync(
        [process.execPath, "build", "src/main.ts", "--compile", `--target=${target.bunTarget}`, "--outfile", outputPath],
        { cwd: cliDir, stdout: "inherit", stderr: "inherit" },
    );
    if (result.exitCode !== 0) {
        console.error(`Build of ${target.outputName} failed with exit code ${result.exitCode}`);
        process.exit(1);
    }

    // Same format as `sha256sum`, so users can check it with `sha256sum -c`.
    const hash = crypto.createHash("sha256").update(fs.readFileSync(outputPath)).digest("hex");
    fs.writeFileSync(`${outputPath}.sha256`, `${hash}  ${target.outputName}\n`);
}

console.log(`Done: ${targets.length} executables in ${distDir}`);
