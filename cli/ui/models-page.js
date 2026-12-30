import { element, makeButton, makeElement, setText } from "./elements.js";
import { makeInfo } from "./info.js";
import { translate } from "./language.js";
import {
    ANY_SIZE,
    describeDownload,
    describeFoundModel,
    describeModel,
    isFullModelName,
    searchAddress,
    searchError,
    sizeChoices,
    suggestionAddress,
    versionsAddress,
    versionsOfSize,
} from "./models-text.js";
import { callServer } from "./server.js";
import { draftWithModel, findChanges, makeDraft } from "./settings-form.js";

// Asking after each letter would send many requests to ollama.com.
const SUGGESTION_DELAY_MS = 400;

// Some models have more than a hundred versions.
const FIRST_VERSIONS = 8;

let models = null;
// What the lower list shows: the suggested models, or what a search found.
let foundModels = null;
let typedName = null;
// The versions of a model on ollama.com, by its name. Kept, so the next search does not ask for them again.
const knownVersions = new Map();
// The found models whose versions the user opened, and those of which the user wants to see each version.
let openNames = [];
let completeNames = [];
let isReadingVersions = false;
// Counts the searches, so a slow answer to an older one changes nothing.
let searchCount = 0;
let removeName = null;
let suggestionTimer = null;
// The suggested names by the address that gave them, so a corrected letter asks nothing again.
const knownSuggestions = new Map();

function showProblem(text) {
    setText("models-problem", text);
}

// Runs an action of a button and then looks again. A failure is shown above the lists.
async function run(action) {
    showProblem("");
    try {
        await action();
    } catch (error) {
        console.error(error);
        showProblem(translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message }));
    }
    await refreshModels();
}

async function chooseModel(name) {
    const settings = await callServer("/api/settings");
    const saved = makeDraft(settings.config);
    const answer = await callServer("/api/settings", { changes: findChanges(saved, draftWithModel(settings.config, name)) });
    if (!answer.saved) {
        throw new Error(answer.errors.map((error) => error.what).join("\n"));
    }
}

function makeModelRow(name, text) {
    const row = makeElement("li", "model-row", "");
    const description = makeElement("div", "model-text", "");
    description.append(makeElement("h3", "mono", name), makeElement("p", "small", text));
    row.append(description);
    return row;
}

function makeNamedButton(className, text, name, onClick) {
    const label = translate(text);
    const button = makeButton(className, label, onClick);
    button.setAttribute("aria-label", translate("{name} {action}", { name, action: label.toLowerCase() }));
    return button;
}

function makeInstalledRow(model) {
    const row = makeModelRow(model.name, describeModel(model.name, model.gigabytes, models));
    const buttons = makeElement("div", "buttons", "");
    if (model.isChosen) {
        buttons.append(makeElement("strong", "good", translate("Gekozen model")));
    } else if (removeName === model.name) {
        buttons.append(
            makeNamedButton("button main", "Nu verwijderen", model.name, () => {
                removeName = null;
                void run(() => callServer("/api/models/remove", { name: model.name }));
            }),
            makeNamedButton("button", "Bewaren", model.name, () => {
                removeName = null;
                show();
            }),
        );
    } else {
        buttons.append(
            makeNamedButton("button", "Gebruiken", model.name, () => run(() => chooseModel(model.name))),
            makeNamedButton("button", "Verwijderen", model.name, () => {
                removeName = model.name;
                show();
                element("models-installed").querySelector(".button.main").focus();
            }),
        );
    }
    row.append(buttons);
    return row;
}

function makeDownloadRow(name, gigabytes) {
    const row = makeModelRow(name, describeModel(name, gigabytes, models));
    if (models.installed.some((model) => model.name === name)) {
        row.append(makeElement("strong", "good", translate("Staat er al")));
        return row;
    }
    const button = makeNamedButton("button", "Downloaden", name, () => run(() => callServer("/api/models/download", { name })));
    button.disabled = models.download?.state === "running";
    row.append(button);
    return row;
}

async function readVersions(name) {
    if (!knownVersions.has(name)) {
        knownVersions.set(name, (await callServer(versionsAddress(name))).versions);
    }
}

function chosenSize() {
    return element("models-size").value;
}

function toggleVersions(name) {
    if (openNames.includes(name)) {
        openNames = openNames.filter((openName) => openName !== name);
        completeNames = completeNames.filter((completeName) => completeName !== name);
    } else {
        openNames.push(name);
    }
    showAvailable();
    // The button is a new one now.
    document.getElementById(versionsButtonId(name))?.focus();
}

function versionsButtonId(name) {
    return `versions-of-${name}`;
}

function makeVersionRows(name, versions) {
    const isComplete = completeNames.includes(name) || versions.length <= FIRST_VERSIONS;
    const shownVersions = isComplete ? versions : versions.slice(0, FIRST_VERSIONS);
    const rows = shownVersions.map((version) => makeDownloadRow(version.name, version.downloadGigabytes));
    if (!isComplete) {
        const row = makeElement("li", "model-row", "");
        row.append(makeButton("button", translate("Alle {count} versies tonen", { count: versions.length }), () => {
            completeNames.push(name);
            showAvailable();
            document.getElementById(versionsButtonId(name))?.focus();
        }));
        rows.push(row);
    }
    for (const row of rows) {
        row.classList.add("version-row");
    }
    return rows;
}

// The model with a button for its versions, and below it those versions once the user opened them.
function makeFoundRows(model) {
    const { name, abilities } = model;
    const allVersions = knownVersions.get(name);
    if (allVersions === undefined) {
        const row = makeModelRow(name, describeFoundModel(abilities, undefined));
        if (!isReadingVersions) {
            row.append(makeNamedButton("button", "Versies bekijken", name, () => run(async () => {
                await readVersions(name);
                openNames.push(name);
            })));
        }
        return [row];
    }
    const versions = versionsOfSize(allVersions, chosenSize(), models);
    const row = makeModelRow(name, describeFoundModel(abilities, versions));
    const isOpen = openNames.includes(name);
    const button = makeNamedButton("button", isOpen ? "Versies verbergen" : "Versies bekijken", name, () => toggleVersions(name));
    button.id = versionsButtonId(name);
    button.setAttribute("aria-expanded", String(isOpen));
    row.append(button);
    return isOpen ? [row, ...makeVersionRows(name, versions)] : [row];
}

// A model without a version for this computer runs only on ollama.com. While the sizes are not known,
// a model stays only when the user asked for no size.
function isShownModel(model) {
    const versions = knownVersions.get(model.name);
    if (versions === undefined) {
        return !isReadingVersions || chosenSize() === ANY_SIZE;
    }
    return versionsOfSize(versions, chosenSize(), models).length > 0;
}

function showSizeChoices() {
    const choices = sizeChoices(models.gpuGigabytes);
    const select = element("models-size");
    if (select.options.length !== choices.length) {
        select.replaceChildren(...choices.map((choice) => new Option(choice.label, choice.value)));
    }
}

function showAvailable() {
    element("models-back").hidden = foundModels === null;
    setText("models-search-progress", isReadingVersions ? translate("De groottes ophalen van ollama.com…") : "");
    if (foundModels === null) {
        setText("models-list-title", translate("Aanbevolen"));
        const rows = models.suggested.map((model) => makeDownloadRow(model.name, model.downloadGigabytes));
        element("models-available").replaceChildren(...rows);
        return;
    }
    const rows = foundModels.filter(isShownModel).flatMap(makeFoundRows);
    if (typedName !== null) {
        rows.unshift(makeDownloadRow(typedName, null));
    }
    const isNothingFound = rows.length === 0 && !isReadingVersions;
    setText("models-list-title", isNothingFound ? translate("Niets gevonden met deze filters") : translate("Gevonden"));
    element("models-available").replaceChildren(...rows);
}

function showDownload() {
    const download = models.download;
    element("models-download").hidden = download === null;
    if (download === null) {
        return;
    }
    setText("models-download-text", describeDownload(download));
    const bar = element("models-download-bar");
    bar.hidden = download.state !== "running" && download.state !== "paused";
    // A bar without a value shows that something happens, but not how far it is.
    if (download.totalBytes > 0) {
        bar.max = download.totalBytes;
        bar.value = download.completedBytes;
    } else {
        bar.removeAttribute("value");
    }
    element("models-pause").hidden = download.state !== "running";
    element("models-resume").hidden = download.state !== "paused" && download.state !== "failed";
}

function show() {
    const canManage = models.usesOllama && models.installed !== null;
    element("models-content").hidden = !canManage;
    if (!models.usesOllama) {
        setText("models-intro", translate("Je gebruikt een andere server dan Ollama. Download en kies een model in die server zelf, en vul de naam in bij Instellingen."));
        return;
    }
    if (!canManage) {
        setText("models-intro", translate("Ollama geeft geen antwoord. Kijk bij Status wat je kunt doen."));
        return;
    }
    setText("models-intro", translate("Kies het model waarmee de agent werkt, of download een ander."));
    element("models-installed").replaceChildren(...models.installed.map(makeInstalledRow));
    element("models-none").hidden = models.installed.length > 0;
    showDownload();
    showSizeChoices();
    showAvailable();
}

// Everything that the lists show. The progress of a download is not part of it.
function listState() {
    return JSON.stringify([models.usesOllama, models.installed, models.download?.name, models.download?.state]);
}

export async function refreshModels() {
    const stateBefore = models === null ? "" : listState();
    try {
        models = await callServer("/api/models");
    } catch (error) {
        console.error(error);
        showProblem(error.message);
        return;
    }
    // New rows would take the keyboard focus away from a button in the old ones.
    if (listState() === stateBefore && document.activeElement?.closest("#models-content") !== null) {
        showDownload();
    } else {
        show();
    }
}

export function isDownloading() {
    return models !== null && models.download !== null && models.download.state === "running";
}

async function readSuggestions(address) {
    if (!knownSuggestions.has(address)) {
        const answer = await callServer(address);
        knownSuggestions.set(address, (answer.models ?? answer.versions).map(({ name }) => name));
    }
    return knownSuggestions.get(address);
}

function typedText() {
    return element("models-search").value.trim();
}

async function suggest() {
    const address = suggestionAddress(typedText());
    if (address === null) {
        element("models-suggestions").replaceChildren();
        return;
    }
    try {
        const names = await readSuggestions(address);
        // The user can have typed on in the meantime.
        if (suggestionAddress(typedText()) === address) {
            element("models-suggestions").replaceChildren(...names.map((name) => new Option(name, name)));
        }
    } catch (error) {
        // Searching itself still works or says what is wrong.
        console.error(error);
    }
}

function chosenAbilities() {
    const checkboxes = [...document.querySelectorAll("#models-abilities input:enabled")];
    return checkboxes.filter((checkbox) => checkbox.checked).map((checkbox) => checkbox.value);
}

// The search page of ollama.com shows no sizes, so this reads the page with versions of each found model.
async function readSizes(searchNumber) {
    isReadingVersions = true;
    showAvailable();
    const readings = await Promise.allSettled(foundModels.map((model) => readVersions(model.name)));
    for (const reading of readings) {
        if (reading.status === "rejected") {
            // The row of that model keeps a button to try it again.
            console.error(reading.reason);
        }
    }
    if (searchNumber === searchCount) {
        isReadingVersions = false;
        showAvailable();
    }
}

async function search() {
    clearTimeout(suggestionTimer);
    const text = typedText();
    const problem = searchError(text);
    setText("models-search-error", problem);
    if (problem !== "") {
        return;
    }
    searchCount += 1;
    const searchNumber = searchCount;
    element("models-search-button").disabled = true;
    try {
        const isFullName = isFullModelName(text);
        const newModels = isFullName ? [] : (await callServer(searchAddress(text, chosenAbilities()))).models;
        if (searchNumber !== searchCount) {
            return;
        }
        typedName = isFullName ? text : null;
        foundModels = newModels;
        openNames = [];
        completeNames = [];
        await readSizes(searchNumber);
    } catch (error) {
        console.error(error);
        setText("models-search-error", translate(
            "Zoeken is niet gelukt. Typ de volledige naam, zoals gemma4:e4b, om zonder zoeken te downloaden. De reden, in het Engels:\n{reason}",
            { reason: error.message },
        ));
    } finally {
        element("models-search-button").disabled = false;
    }
}

element("models-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void search();
});
element("models-search").addEventListener("input", (event) => {
    clearTimeout(suggestionTimer);
    // The user picked a suggestion from the list. Chrome sends no inputType then.
    const isTyped = event.inputType !== undefined && event.inputType !== "insertReplacementText";
    const isSuggested = [...element("models-suggestions").options].some((option) => option.value === typedText());
    if (!isTyped && isSuggested) {
        void search();
        return;
    }
    suggestionTimer = setTimeout(suggest, SUGGESTION_DELAY_MS);
});
element("models-back").addEventListener("click", () => {
    // An answer that is still on its way must not open the list again.
    searchCount += 1;
    isReadingVersions = false;
    foundModels = null;
    typedName = null;
    show();
});
element("models-abilities").addEventListener("change", () => void search());
element("models-size").addEventListener("change", () => {
    if (foundModels === null) {
        void search();
    } else {
        showAvailable();
    }
});
element("models-filters-label").after(makeInfo(
    translate("Filters"),
    translate("Tools gebruiken staat altijd aan, zoals een bestand lezen, want anders kan de agent niet met het model werken. Nadenken geeft vaak betere antwoorden, maar duurt langer. Of een model goed is in programmeren, vermeldt ollama.com niet. Zoek dan bijvoorbeeld op coder."),
    "models-filters-help",
));
element("models-search-label").after(makeInfo(
    translate("Zoek een model op ollama.com"),
    translate("Zoek bijvoorbeeld op qwen, of typ een volledige naam zoals gemma4:e4b. Met een leeg zoekveld zie je de populairste modellen. Tijdens het typen komen er suggesties van ollama.com. Die site ziet dus wat je hier typt en je internetadres, maar niets van je code."),
    "models-search-help",
));
element("models-pause").addEventListener("click", () => run(() => callServer("/api/models/pause", {})));
element("models-resume").addEventListener("click", () => run(() => callServer("/api/models/download", { name: models.download.name })));
