import type { Job } from "./job.ts";
import type { Download } from "./models.ts";
import type { UiStatus } from "./status.ts";

// What another device on the network may see. It has the shape of what the page on this computer gets,
// so both pages describe it with the same code, but every private part is empty.
export interface UiView {
    status: UiStatus;
    job: Job | null;
    lastCheck: Job | null;
    // Null when nothing downloads now.
    download: Download | null;
}

// Each function below names every field, instead of removing the private ones. A new field then has no
// value here until someone decides whether another device may see it.

// Without the paths, the address of the model server and the messages of the config and Docker.
function shareStatus(status: UiStatus): UiStatus {
    const model = status.model;
    return {
        toolVersion: status.toolVersion,
        config: { state: status.config.state, filePath: "", problem: null },
        projectsDir: null,
        docker: {
            state: status.docker.state,
            detail: null,
            servicesRunning: status.docker.servicesRunning,
            anyServiceRunning: status.docker.anyServiceRunning,
            sessions: status.docker.sessions,
        },
        model: model === null ? null : {
            name: model.name,
            serverKind: model.serverKind,
            url: "",
            answers: model.answers,
            present: model.present,
        },
        changedSinceLastUp: status.changedSinceLastUp,
    };
}

// Without the messages, and without the names of the checks, which can hold a path or an address.
function shareJob(job: Job | null): Job | null {
    if (job === null) {
        return null;
    }
    return {
        name: job.name,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        succeeded: job.succeeded,
        steps: [],
        downloadPercent: job.downloadPercent,
        checks: job.checks.map((check) => ({ name: "", result: check.result, detail: "" })),
        problem: null,
    };
}

function shareDownload(download: Download | null): Download | null {
    if (download === null || download.state !== "running") {
        return null;
    }
    return {
        name: download.name,
        state: download.state,
        completedBytes: download.completedBytes,
        totalBytes: download.totalBytes,
        problem: null,
    };
}

export function makeView(status: UiStatus, job: Job | null, lastCheck: Job | null, download: Download | null): UiView {
    return {
        status: shareStatus(status),
        job: shareJob(job),
        lastCheck: shareJob(lastCheck),
        download: shareDownload(download),
    };
}
