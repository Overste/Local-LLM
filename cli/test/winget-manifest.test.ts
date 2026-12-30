import { expect, test } from "bun:test";
import { checksumOfFile, wingetManifests } from "../scripts/winget-manifest.ts";

const checksum = "ab".repeat(32);

test("the installer file points at the Windows executable of the release", () => {
    const files = wingetManifests("0.5.0", checksum);
    const installer = files.find((file) => file.name === "Overste.LocalLLM.installer.yaml")?.content ?? "";
    expect(installer).toContain("InstallerUrl: https://github.com/Overste/Local-LLM/releases/download/v0.5.0/local-llm-windows-x64.exe\n");
    expect(installer).toContain(`InstallerSha256: ${checksum.toUpperCase()}\n`);
    expect(installer).toContain("InstallerType: portable\n");
    expect(installer).toContain("Commands:\n- local-llm\n");
});

test("the three files name the same package and version", () => {
    const files = wingetManifests("0.5.0", checksum);
    expect(files.map((file) => file.name)).toEqual([
        "Overste.LocalLLM.yaml",
        "Overste.LocalLLM.installer.yaml",
        "Overste.LocalLLM.locale.en-US.yaml",
    ]);
    for (const file of files) {
        expect(file.content).toContain("PackageIdentifier: Overste.LocalLLM\nPackageVersion: 0.5.0\n");
    }
});

test("the checksum is the first word of the .sha256 file", () => {
    expect(checksumOfFile(`${checksum}  local-llm-windows-x64.exe\n`)).toBe(checksum);
    expect(() => checksumOfFile("Not Found")).toThrow(/not a SHA-256 checksum/);
});
