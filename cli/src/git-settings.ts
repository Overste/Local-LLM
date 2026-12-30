import type { CommandRunner } from "./process-runner.ts";

// A folder in a project can look like a bare repository, and git then runs the programs that its config
// names. With this setting git uses a bare repository only when you name it. See Security in the README.
const BARE_REPOSITORY_SETTING = "safe.bareRepository";
const SAFE_VALUE = "explicit";

// The first git that knows the setting.
const MINIMUM_MAJOR = 2;
const MINIMUM_MINOR = 38;

function knowsBareRepositorySetting(versionOutput: string): boolean {
    const match = /^git version (\d+)\.(\d+)/.exec(versionOutput);
    if (match === null) {
        return false;
    }
    const major = Number(match[1]);
    const minor = Number(match[2]);
    return major > MINIMUM_MAJOR || (major === MINIMUM_MAJOR && minor >= MINIMUM_MINOR);
}

// True when git knows the setting and the user has not chosen a value.
export function bareRepositorySettingIsMissing(runner: CommandRunner): boolean {
    const version = runner("git", ["--version"]);
    if (version.status !== 0 || !knowsBareRepositorySetting(version.stdout)) {
        return false;
    }
    // git config ends with status 1 when the setting has no value.
    const current = runner("git", ["config", "--global", "--get", BARE_REPOSITORY_SETTING]);
    return current.status === 1;
}

// Returns the problem, or null when it worked.
export function setBareRepositorySetting(runner: CommandRunner): string | null {
    const result = runner("git", ["config", "--global", BARE_REPOSITORY_SETTING, SAFE_VALUE]);
    if (result.status === 0) {
        return null;
    }
    return result.stderr.trim();
}
