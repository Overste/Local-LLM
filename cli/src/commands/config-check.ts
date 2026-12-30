import { configFilePath, readConfigFile, readOverrideFile, type ConfigSource, type HarnessConfig } from "../config.ts";
import { findConfigProblems, findOverrideProblems, findTimeZoneProblem, findUnknownFields } from "../config-problems.ts";
import type { HostInfo } from "../host.ts";
import { validateProjectsDir } from "../network-drive.ts";
import { HarnessError } from "../output.ts";
import { checkTunnelFiles, readProjectRules, readRulesFile, toolPaths } from "../prepare.ts";
import { runCommand, type CommandRunner } from "../process-runner.ts";

export interface ConfigReport {
    // Errors stop the other commands. Warnings do not, but the config does not do what it says.
    errors: HarnessError[];
    warnings: HarnessError[];
    // True when the files and folders that the config names were not looked at, because of the errors.
    pathsSkipped: boolean;
}

export function findWarnings(source: ConfigSource, host: HostInfo): HarnessError[] {
    const warnings = findUnknownFields(source, host);
    const timeZoneProblem = findTimeZoneProblem(source);
    if (timeZoneProblem !== null) {
        warnings.push(timeZoneProblem);
    }
    return warnings;
}

// A file or folder in the config that cannot be used, with the field that names it.
export class PathFieldError extends HarnessError {
    readonly field: string;

    constructor(field: string, error: HarnessError) {
        super(error.what, error.fix ?? undefined);
        this.field = field;
    }
}

function collectError(errors: HarnessError[], field: string, check: () => void): void {
    try {
        check();
    } catch (error) {
        if (!(error instanceof HarnessError)) {
            throw error;
        }
        errors.push(new PathFieldError(field, error));
    }
}

// The same checks that up does before it starts a container.
export function findPathErrors(config: HarnessConfig, host: HostInfo, runCommand: CommandRunner): HarnessError[] {
    const errors: HarnessError[] = [];
    collectError(errors, "projectsDir", () => {
        validateProjectsDir(config.projectsDir, { host, toolPaths: toolPaths(host, config) }, runCommand);
    });
    collectError(errors, "rulesFile", () => {
        readRulesFile(host, config);
    });
    collectError(errors, "projectRules", () => {
        readProjectRules(host, config);
    });
    const tunnel = config.tunnel;
    if (tunnel !== null) {
        collectError(errors, "tunnel", () => {
            checkTunnelFiles(host, tunnel);
        });
    }
    return errors;
}

export function checkConfig(host: HostInfo, runCommand: CommandRunner): ConfigReport {
    const configFile = readConfigFile(host);
    const configProblems = findConfigProblems(configFile, host);
    const errors = configProblems.errors;
    const warnings = findWarnings(configFile, host);
    let config = configProblems.config;

    const overrideFile = readOverrideFile(host);
    if (overrideFile !== null) {
        const overrideProblems = findOverrideProblems(overrideFile, config, host);
        errors.push(...overrideProblems.errors);
        warnings.push(...findWarnings(overrideFile, host));
        config = overrideProblems.config;
    }

    if (errors.length > 0) {
        return { errors, warnings, pathsSkipped: true };
    }
    return { errors: findPathErrors(config, host, runCommand), warnings, pathsSkipped: false };
}

function formatProblem(label: string, problem: HarnessError): string {
    const firstLine = `${label.padEnd(7)}${problem.what}\n`;
    if (problem.fix === null) {
        return firstLine;
    }
    return `${firstLine}       fix: ${problem.fix}\n`;
}

export function formatProblems(label: string, problems: HarnessError[]): string {
    let text = "";
    for (const problem of problems) {
        text += formatProblem(label, problem);
    }
    return text;
}

function formatCount(count: number, word: string): string {
    if (count === 1) {
        return `1 ${word}`;
    }
    return `${count} ${word}s`;
}

export function formatConfigReport(host: HostInfo, report: ConfigReport): string {
    let text = formatProblems("ERROR", report.errors) + formatProblems("WARN", report.warnings);

    if (report.errors.length === 0) {
        text += `OK     ${configFilePath(host)}: no errors`;
        if (report.warnings.length > 0) {
            text += `, ${formatCount(report.warnings.length, "warning")}`;
        }
        return `${text}\n`;
    }

    text += `\n${formatCount(report.errors.length, "error")}, ${formatCount(report.warnings.length, "warning")}\n`;
    if (report.pathsSkipped) {
        text += "The files and folders in the config are not checked yet: fix the errors and run this again.\n";
    }
    return text;
}

// Reads files only: it starts no container and does not contact the model server.
export function runConfigCheck(host: HostInfo): number {
    const report = checkConfig(host, runCommand);
    process.stderr.write(formatConfigReport(host, report));
    if (report.errors.length > 0) {
        return 1;
    }
    return 0;
}
