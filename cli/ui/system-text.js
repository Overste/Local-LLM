// The Dutch texts of the system page. It touches no element of the page, so the tests can call it.

import { formatDateAndTime, formatNumber, translate } from "./language.js";

const BYTES_PER_GIGABYTE = 1024 ** 3;

const BYTES_PER_MEGABYTE = 1024 ** 2;

const SERVICE_NAMES = {
    relay: "Doorgeefluik naar het model",
    "ollama-proxy": "Filter voor het model",
    "test-runner": "Testomgeving",
    tunnel: "Verbinding met de andere pc",
    opencode: "Agent",
    ollama: "Modelserver Ollama",
};

const STATE_NAMES = {
    running: "Draait",
    exited: "Gestopt",
    created: "Nog niet gestart",
    paused: "Gepauzeerd",
    restarting: "Start steeds opnieuw",
    removing: "Wordt verwijderd",
    dead: "Vastgelopen",
};

export function formatGigabytes(bytes) {
    const gigabytes = bytes / BYTES_PER_GIGABYTE;
    // Below 10 GB a tenth matters, such as for the memory of a GPU.
    const digits = gigabytes < 10 ? 1 : 0;
    return `${formatNumber(gigabytes, digits)} GB`;
}

// For what can be small, such as a build of a relay.
export function formatSize(bytes) {
    if (bytes >= BYTES_PER_GIGABYTE) {
        return formatGigabytes(bytes);
    }
    return `${formatNumber(bytes / BYTES_PER_MEGABYTE, 0)} MB`;
}

export function describeUse(use) {
    return translate("{used} van {total} in gebruik, {free} vrij", {
        used: formatGigabytes(use.usedBytes),
        total: formatGigabytes(use.totalBytes),
        free: formatGigabytes(use.totalBytes - use.usedBytes),
    });
}

export function describeLoadedModel(model) {
    const name = model.baseName === null ? model.name : translate("{name}, voor de agent", { name: model.baseName });
    const size = formatGigabytes(model.sizeBytes);
    if (model.cpuPercent === 0) {
        return { name, text: translate("{size}, past helemaal op de GPU.", { size }), isGood: true };
    }
    if (model.cpuPercent === 100) {
        return { name, text: translate("{size}, draait helemaal op de processor. Dat is veel trager dan op een GPU.", { size }), isGood: false };
    }
    return {
        name,
        text: translate("{size}, waarvan {percent}% op de processor draait. Dat maakt het trager. Kies een kleiner model of een kleinere context.", {
            size,
            percent: model.cpuPercent,
        }),
        isGood: false,
    };
}

export function describeContainer(container) {
    return {
        name: translate(SERVICE_NAMES[container.service] ?? container.service),
        state: translate(STATE_NAMES[container.state] ?? container.state),
        isGood: container.state === "running",
    };
}

export function describeBuild(build) {
    const name = translate(SERVICE_NAMES[build.service] ?? build.service);
    const time = formatDateAndTime(new Date(build.createdAt));
    if (build.isInUse) {
        return { name, detail: translate("Van {time}. Een container gebruikt deze build nog.", { time }) };
    }
    if (build.uniqueBytes === null) {
        return { name, detail: translate("Van {time}. De grootte is niet bekend.", { time }) };
    }
    return { name, detail: translate("Van {time}, {size}", { time, size: formatSize(build.uniqueBytes) }) };
}

// What goes away, with one line for each kind of build: a line for each build could be a long list.
export function describeBuildGroups(builds) {
    if (builds.length === 1) {
        const description = describeBuild(builds[0]);
        return [`${description.name}. ${description.detail}`];
    }
    const services = [...new Set(builds.map((build) => build.service))];
    return services.map((service) => {
        const count = builds.filter((build) => build.service === service).length;
        const name = translate(SERVICE_NAMES[service] ?? service);
        if (count === 1) {
            return translate("{name}: 1 oude build", { name });
        }
        return translate("{name}: {count} oude builds", { name, count });
    });
}

// Two old builds can share a part that no other image has. Docker counts it for neither of them, so
// more can come free than the sum.
export function describeRemoval(builds) {
    const knownBytes = builds.map((build) => build.uniqueBytes ?? 0).reduce((sum, bytes) => sum + bytes, 0);
    return translate("Dit gaat weg en maakt minstens {size} vrij. Je projecten, gesprekken en modellen blijven staan.", { size: formatSize(knownBytes) });
}

export function describeCache(bytes) {
    if (bytes < BYTES_PER_MEGABYTE) {
        return "";
    }
    return translate(
        "Docker bewaart daarnaast nog {size} aan losse bouwstappen, van al je projecten samen. Local-LLM blijft daarvan af, omdat het niet kan zien welke van een ander project zijn. Zelf alles opruimen kan in de terminal, met docker builder prune.",
        { size: formatSize(bytes) },
    );
}

// The lines of the log that hold the words. An empty search gives the whole log.
export function searchLog(logText, search) {
    const wantedText = search.trim().toLowerCase();
    if (wantedText === "") {
        return { text: logText, summary: "" };
    }
    const lines = logText.split("\n");
    const foundLines = lines.filter((line) => line.toLowerCase().includes(wantedText));
    if (foundLines.length === 0) {
        return { text: "", summary: translate("Niets gevonden") };
    }
    const summary = translate("{found} van {total} regels", { found: formatNumber(foundLines.length, 0), total: formatNumber(lines.length, 0) });
    return { text: foundLines.join("\n"), summary };
}
