// The Dutch texts of the models page. It touches no element of the page, so the tests can call it.

import { formatNumber, translate } from "./language.js";

const BYTES_PER_GIGABYTE = 1_000_000_000;

// A guess at the memory that the context needs next to the model itself.
const CONTEXT_GIGABYTES = 2;

export const ANY_SIZE = "any";
export const FITS_GPU = "gpu";
const MAXIMUM_DOWNLOADS = [8, 16, 32, 64];

export function formatSize(gigabytes) {
    const digits = gigabytes < 10 ? 1 : 0;
    return `${formatNumber(gigabytes, digits)} GB`;
}

// Whether a model probably fits in the memory of the GPU. suggested holds the models whose need is measured.
export function fitsGpu(name, gigabytes, suggested, gpuGigabytes) {
    const knownModel = suggested.find((model) => model.name === name);
    const neededGigabytes = knownModel === undefined ? gigabytes + CONTEXT_GIGABYTES : knownModel.gpuGigabytes;
    return neededGigabytes <= gpuGigabytes;
}

export function describeFit(name, gigabytes, suggested, gpuGigabytes) {
    if (gpuGigabytes === null) {
        const knownModel = suggested.find((model) => model.name === name);
        if (knownModel === undefined) {
            return "";
        }
        return translate("Bedoeld voor een GPU met {gigabytes} GB of meer.", { gigabytes: knownModel.gpuGigabytes });
    }
    if (fitsGpu(name, gigabytes, suggested, gpuGigabytes)) {
        return translate("Past waarschijnlijk in je GPU.");
    }
    return translate("Past waarschijnlijk niet helemaal in je GPU en is dan traag.");
}

// The choices for the size of a download. Without a known GPU there is no choice for what fits in it.
export function sizeChoices(gpuGigabytes) {
    const choices = [{ value: ANY_SIZE, label: translate("Alle groottes") }];
    if (gpuGigabytes !== null) {
        choices.push({ value: FITS_GPU, label: translate("Past in je GPU ({gigabytes} GB)", { gigabytes: formatNumber(gpuGigabytes, 0) }) });
    }
    for (const gigabytes of MAXIMUM_DOWNLOADS) {
        choices.push({ value: String(gigabytes), label: translate("Tot {gigabytes} GB", { gigabytes }) });
    }
    return choices;
}

// The versions of a model that have the chosen size.
export function versionsOfSize(versions, chosenSize, models) {
    if (chosenSize === ANY_SIZE) {
        return versions;
    }
    return versions.filter(({ name, downloadGigabytes }) => {
        if (downloadGigabytes === null) {
            return false;
        }
        if (chosenSize === FITS_GPU) {
            return fitsGpu(name, downloadGigabytes, models.suggested, models.gpuGigabytes);
        }
        return downloadGigabytes <= Number(chosenSize);
    });
}

function describeAbilities(abilities) {
    if (abilities === null) {
        return translate("Wat dit model kan, is niet bekend.");
    }
    const canThink = abilities.includes("thinking");
    const canSee = abilities.includes("vision");
    if (canThink && canSee) {
        return translate("Kan nadenken en afbeeldingen bekijken.");
    }
    if (canThink) {
        return translate("Kan nadenken.");
    }
    return canSee ? translate("Kan afbeeldingen bekijken.") : "";
}

function describeVersions(versions) {
    if (versions.length === 1) {
        const size = versions[0].downloadGigabytes;
        return size === null ? translate("1 versie.") : translate("1 versie van {size}.", { size: formatSize(size) });
    }
    const sizes = versions.map((version) => version.downloadGigabytes).filter((size) => size !== null);
    if (sizes.length === 0) {
        return translate("{count} versies.", { count: versions.length });
    }
    const smallest = formatSize(Math.min(...sizes));
    const largest = formatSize(Math.max(...sizes));
    if (smallest === largest) {
        return translate("{count} versies van {size}.", { count: versions.length, size: smallest });
    }
    return translate("{count} versies, van {smallest} tot {largest}.", { count: versions.length, smallest, largest });
}

// versions is undefined while their sizes are not known yet.
export function describeFoundModel(abilities, versions) {
    const versionsText = versions === undefined ? "" : describeVersions(versions);
    return `${describeAbilities(abilities)} ${versionsText}`.trim();
}

export function describeModel(name, gigabytes, models) {
    if (gigabytes === null) {
        return translate("De grootte is niet bekend.");
    }
    return `${formatSize(gigabytes)}. ${describeFit(name, gigabytes, models.suggested, models.gpuGigabytes)}`.trim();
}

export function describeDownload(download) {
    const name = download.name;
    if (download.state === "finished") {
        return translate("{name} is gedownload. Je vindt het hierboven bij je modellen.", { name });
    }
    if (download.state === "failed") {
        return translate("{name} is niet gedownload. De reden, in het Engels:\n{reason}", { name, reason: download.problem });
    }
    const completed = formatSize(download.completedBytes / BYTES_PER_GIGABYTE);
    const total = formatSize(download.totalBytes / BYTES_PER_GIGABYTE);
    if (download.state === "paused") {
        return translate("{name} is gepauzeerd bij {completed}. Verder downloaden begint waar je was gebleven.", { name, completed });
    }
    if (download.totalBytes === 0) {
        return translate("{name} downloaden begint…", { name });
    }
    if (download.completedBytes === download.totalBytes) {
        return translate("{name} is binnen. Ollama controleert het nog.", { name });
    }
    return translate("{name} downloaden: {completed} van {total}.", { name, completed, total });
}

function isCloudName(text) {
    return /:(.*-)?cloud$/i.test(text);
}

export function searchError(text) {
    if (isCloudName(text)) {
        return translate("Dit model draait op ollama.com, niet op je pc. Je code zou dan naar buiten gaan, dus dit kan niet.");
    }
    return "";
}

/** @param {string[]} [abilities] */
export function searchAddress(text, abilities = []) {
    const query = new URLSearchParams({ text });
    for (const ability of abilities) {
        query.append("ability", ability);
    }
    return `/api/models/search?${query}`;
}

export function versionsAddress(name) {
    return `/api/models/versions?name=${encodeURIComponent(name)}`;
}

// Where the page asks for suggestions for a text that is not finished yet: the versions of a model
// after "gemma4:", or else the models that fit the text. Null when it asks for none.
export function suggestionAddress(text) {
    if (text.length < 2 || isCloudName(text)) {
        return null;
    }
    const [name, version] = text.split(":");
    if (version === undefined) {
        return searchAddress(text);
    }
    if (name === "" || name.includes("/")) {
        return null;
    }
    return versionsAddress(name);
}

// A name with a tag, such as gemma4:e4b, can be downloaded without a search.
export function isFullModelName(text) {
    return /^[a-z0-9][a-z0-9._/-]*:[a-z0-9._-]+$/i.test(text);
}
