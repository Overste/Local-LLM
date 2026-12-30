// Writes the three files that describe a release for winget, the package manager of Windows:
//   bun scripts/winget-manifest.ts 0.5.0
// They go to out/winget/<version>/. The release must be on GitHub already: the checksum comes from it.
// Sending them to microsoft/winget-pkgs is a step by hand: see the README.
import fs from "node:fs";
import path from "node:path";
import { RELEASES_REPOSITORY, TOOL_NAME } from "../src/constants.ts";

const PACKAGE_IDENTIFIER = "Overste.LocalLLM";
const PUBLISHER = "Overste";
const LOCALE = "en-US";
const MANIFEST_VERSION = "1.12.0";
const WINDOWS_EXECUTABLE = `${TOOL_NAME}-windows-x64.exe`;
const REPOSITORY_URL = `https://github.com/${RELEASES_REPOSITORY}`;

export interface ManifestFile {
    name: string;
    content: string;
}

function schemaLine(manifestType: string): string {
    return `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${manifestType}.${MANIFEST_VERSION}.schema.json`;
}

function versionManifest(version: string): string {
    return `${schemaLine("version")}

PackageIdentifier: ${PACKAGE_IDENTIFIER}
PackageVersion: ${version}
DefaultLocale: ${LOCALE}
ManifestType: version
ManifestVersion: ${MANIFEST_VERSION}
`;
}

// "portable" is a program without an installer: winget puts it in a folder of its own and makes the
// command available in the terminal.
function installerManifest(version: string, sha256: string): string {
    return `${schemaLine("installer")}

PackageIdentifier: ${PACKAGE_IDENTIFIER}
PackageVersion: ${version}
InstallerType: portable
Commands:
- ${TOOL_NAME}
Installers:
- Architecture: x64
  InstallerUrl: ${releaseFileUrl(version, WINDOWS_EXECUTABLE)}
  InstallerSha256: ${sha256.toUpperCase()}
ManifestType: installer
ManifestVersion: ${MANIFEST_VERSION}
`;
}

function localeManifest(version: string): string {
    return `${schemaLine("defaultLocale")}

PackageIdentifier: ${PACKAGE_IDENTIFIER}
PackageVersion: ${version}
PackageLocale: ${LOCALE}
Publisher: ${PUBLISHER}
PublisherUrl: https://github.com/${PUBLISHER}
PackageName: ${TOOL_NAME}
PackageUrl: ${REPOSITORY_URL}
License: MIT
LicenseUrl: ${REPOSITORY_URL}/blob/v${version}/LICENSE
ShortDescription: A safe harness for a coding agent that runs on your own local model
Description: Runs OpenCode in a Docker container that sees one projects folder and has no route to the internet. Needs Docker and a model server such as Ollama.
Tags:
- ai
- coding-agent
- docker
- ollama
- opencode
ReleaseNotesUrl: ${REPOSITORY_URL}/releases/tag/v${version}
ManifestType: defaultLocale
ManifestVersion: ${MANIFEST_VERSION}
`;
}

function releaseFileUrl(version: string, fileName: string): string {
    return `${REPOSITORY_URL}/releases/download/v${version}/${fileName}`;
}

// A .sha256 file holds the checksum and the name of the file, as sha256sum writes them.
export function checksumOfFile(sha256File: string): string {
    const checksum = sha256File.trim().split(/\s+/)[0] ?? "";
    if (!/^[0-9a-fA-F]{64}$/.test(checksum)) {
        throw new Error(`not a SHA-256 checksum: "${sha256File.trim().slice(0, 100)}"`);
    }
    return checksum;
}

export function wingetManifests(version: string, sha256: string): ManifestFile[] {
    return [
        { name: `${PACKAGE_IDENTIFIER}.yaml`, content: versionManifest(version) },
        { name: `${PACKAGE_IDENTIFIER}.installer.yaml`, content: installerManifest(version, sha256) },
        { name: `${PACKAGE_IDENTIFIER}.locale.${LOCALE}.yaml`, content: localeManifest(version) },
    ];
}

async function main(): Promise<void> {
    const version = process.argv[2];
    if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
        process.stderr.write("usage: bun scripts/winget-manifest.ts <version>, for example 0.5.0\n");
        process.exit(2);
    }

    const checksumUrl = releaseFileUrl(version, `${WINDOWS_EXECUTABLE}.sha256`);
    const response = await fetch(checksumUrl);
    if (!response.ok) {
        throw new Error(`GET ${checksumUrl} answered ${response.status}: is v${version} released?`);
    }
    const sha256 = checksumOfFile(await response.text());

    const outputFolder = path.join(import.meta.dir, "..", "..", "out", "winget", version);
    fs.mkdirSync(outputFolder, { recursive: true });
    for (const file of wingetManifests(version, sha256)) {
        fs.writeFileSync(path.join(outputFolder, file.name), file.content);
    }
    process.stderr.write(`wrote the winget files of v${version} to ${outputFolder}\n`);
}

if (import.meta.main) {
    await main();
}
