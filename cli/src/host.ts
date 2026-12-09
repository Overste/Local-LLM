import os from "node:os";
import path from "node:path";
import { TOOL_NAME } from "./constants.ts";
import { HarnessError } from "./output.ts";

export type OperatingSystem = "linux" | "darwin" | "win32";

export interface HostInfo {
    os: OperatingSystem;
    homeDir: string;
    env: Record<string, string | undefined>;
}

export function currentHost(): HostInfo {
    const platform = process.platform;
    if (platform !== "linux" && platform !== "darwin" && platform !== "win32") {
        throw new HarnessError(
            `Unsupported operating system "${platform}"`,
            "run this tool on Linux, macOS or Windows",
        );
    }
    return { os: platform, homeDir: os.homedir(), env: process.env };
}

export function pathFor(host: HostInfo): typeof path.posix {
    if (host.os === "win32") {
        return path.win32;
    }
    return path.posix;
}

export function ignoresCase(host: HostInfo): boolean {
    return host.os === "win32" || host.os === "darwin";
}

export function configDir(host: HostInfo): string {
    const hostPath = pathFor(host);
    if (host.os === "win32") {
        const roamingDir = host.env.APPDATA ?? hostPath.join(host.homeDir, "AppData", "Roaming");
        return hostPath.join(roamingDir, TOOL_NAME);
    }
    if (host.os === "darwin") {
        return hostPath.join(host.homeDir, "Library", "Application Support", TOOL_NAME);
    }
    const configHome = host.env.XDG_CONFIG_HOME ?? hostPath.join(host.homeDir, ".config");
    return hostPath.join(configHome, TOOL_NAME);
}

export function dataDir(host: HostInfo): string {
    const hostPath = pathFor(host);
    if (host.os === "win32") {
        const localDir = host.env.LOCALAPPDATA ?? hostPath.join(host.homeDir, "AppData", "Local");
        return hostPath.join(localDir, TOOL_NAME);
    }
    if (host.os === "darwin") {
        return hostPath.join(configDir(host), "data");
    }
    const dataHome = host.env.XDG_DATA_HOME ?? hostPath.join(host.homeDir, ".local", "share");
    return hostPath.join(dataHome, TOOL_NAME);
}
