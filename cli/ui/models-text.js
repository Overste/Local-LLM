// The Dutch texts of the models page. It touches no element of the page, so the tests can call it.

import { formatNumber, translate } from "./language.js";

const BYTES_PER_GIGABYTE = 1_000_000_000;

// A guess at the memory that the context needs next to the model itself.
const CONTEXT_GIGABYTES = 2;

export function formatSize(gigabytes) {
    const digits = gigabytes < 10 ? 1 : 0;
    return `${formatNumber(gigabytes, digits)} GB`;
}

// Whether a model fits in the memory of the GPU. suggested holds the models whose need is measured.
export function describeFit(name, gigabytes, suggested, gpuGigabytes) {
    const knownModel = suggested.find((model) => model.name === name);
    if (gpuGigabytes === null) {
        if (knownModel === undefined) {
            return "";
        }
        return translate("Bedoeld voor een GPU met {gigabytes} GB of meer.", { gigabytes: knownModel.gpuGigabytes });
    }
    const neededGigabytes = knownModel === undefined ? gigabytes + CONTEXT_GIGABYTES : knownModel.gpuGigabytes;
    if (neededGigabytes <= gpuGigabytes) {
        return translate("Past waarschijnlijk in je GPU.");
    }
    return translate("Past waarschijnlijk niet helemaal in je GPU en is dan traag.");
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
    if (text === "") {
        return translate("Vul een zoekwoord in, zoals qwen.");
    }
    if (isCloudName(text)) {
        return translate("Dit model draait op ollama.com, niet op je pc. Je code zou dan naar buiten gaan, dus dit kan niet.");
    }
    return "";
}

// Where the page asks for suggestions for a text that is not finished yet: the versions of a model
// after "gemma4:", or else the models that fit the text. Null when it asks for none.
export function suggestionAddress(text) {
    if (text.length < 2 || isCloudName(text)) {
        return null;
    }
    const [name, version] = text.split(":");
    if (version === undefined) {
        return `/api/models/search?text=${encodeURIComponent(text)}`;
    }
    if (name === "" || name.includes("/")) {
        return null;
    }
    return `/api/models/versions?name=${encodeURIComponent(name)}`;
}

// A name with a tag, such as gemma4:e4b, can be downloaded without a search.
export function isFullModelName(text) {
    return /^[a-z0-9][a-z0-9._/-]*:[a-z0-9._-]+$/i.test(text);
}
