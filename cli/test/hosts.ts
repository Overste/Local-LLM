import type { HostInfo } from "../src/host.ts";
import { HarnessError } from "../src/output.ts";

export const linuxHost: HostInfo = { os: "linux", homeDir: "/home/ann", env: { XDG_RUNTIME_DIR: "/run/user/1000" } };
export const macHost: HostInfo = { os: "darwin", homeDir: "/Users/ann", env: {} };
export const windowsHost: HostInfo = {
    os: "win32",
    homeDir: "C:\\Users\\ann",
    env: {
        APPDATA: "C:\\Users\\ann\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\ann\\AppData\\Local",
        USERPROFILE: "C:\\Users\\ann",
        SystemRoot: "C:\\Windows",
        ProgramData: "C:\\ProgramData",
        ProgramFiles: "C:\\Program Files",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
    },
};

// Runs action and returns the HarnessError it throws, so a test can check what and fix.
export function catchHarnessError(action: () => unknown): HarnessError {
    try {
        action();
    } catch (error) {
        if (error instanceof HarnessError) {
            return error;
        }
        throw error;
    }
    throw new Error("expected a HarnessError, but nothing was thrown");
}
