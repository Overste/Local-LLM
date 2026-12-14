import fs from "node:fs";
import path from "node:path";
import { TOOL_VERSION } from "./constants.ts";
import { dataDir, pathFor, type HostInfo } from "./host.ts";

export interface EmbeddedFile {
    // Relative to the repo root, always with "/".
    path: string;
    content: string;
}

export function filesDir(host: HostInfo): string {
    return pathFor(host).join(dataDir(host), "files", TOOL_VERSION);
}

export function writeEmbeddedFiles(files: EmbeddedFile[], targetDir: string): void {
    for (const file of files) {
        const targetPath = path.join(targetDir, ...file.path.split("/"));
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, file.content);
        // A container may read a file as another user than its owner: nginx in ollama-proxy runs
        // as user 101. A strict umask, such as 077, would leave the file readable only by its owner.
        fs.chmodSync(targetPath, 0o644);
    }
}
