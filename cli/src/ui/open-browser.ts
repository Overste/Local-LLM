import { spawn } from "node:child_process";
import type { HostInfo } from "../host.ts";
import { wslDistro } from "../wsl.ts";

export function runsInWsl(host: HostInfo): boolean {
    return wslDistro(host) !== null;
}

export function browserCommand(host: HostInfo, url: string): string[] {
    if (host.os === "win32") {
        return ["rundll32.exe", "url.dll,FileProtocolHandler", url];
    }
    if (host.os === "darwin") {
        return ["open", url];
    }
    if (runsInWsl(host)) {
        // The browser is on Windows. The full path, because Windows folders may be missing from PATH.
        return ["/mnt/c/Windows/System32/rundll32.exe", "url.dll,FileProtocolHandler", url];
    }
    return ["xdg-open", url];
}

// Without a browser nothing happens: the command also prints the address.
export function openBrowser(host: HostInfo, url: string): void {
    const [command, ...args] = browserCommand(host, url);
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
}
