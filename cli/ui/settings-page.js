import { element, makeButton, makeElement, setText } from "./elements.js";
import { makeInfo } from "./info.js";
import { translate } from "./language.js";
import { describeOllama } from "./ollama-text.js";
import { makeBrowseButton } from "./path-chooser.js";
import { callServer } from "./server.js";
import {
    describeFoundLanguages,
    fieldOfServerError,
    findChanges,
    findErrors,
    GROUPS,
    hasChanges,
    isSectionShown,
    isShown,
    makeDraft,
    profileChoices,
    SECTIONS,
} from "./settings-form.js";

const DEFAULT_PORTS = { ollama: "11434", "openai-compatible": "1234" };

const MAXIMUM_RULES_FILE_BYTES = 100_000;

const WIDE_KINDS = ["path", "projects", "lines", "long-text", "paragraph"];

let settings = null;
// What Ollama itself is set to, or null until the server told.
let ollama = null;
let saved = null;
let draft = null;
// The errors that the server found at the last save, by the name of the field.
let serverErrors = {};
let generalError = "";
let isSaving = false;
let savedText = "";

export function hasUnsavedSettings() {
    return draft !== null && hasChanges(saved, draft);
}

function errorId(field) {
    return `error-${field.name}`;
}

function helpId(field) {
    return `help-${field.name}`;
}

function inputId(field) {
    return `field-${field.name}`;
}

function changeDraft(name, value) {
    draft[name] = value;
    delete serverErrors[name];
    generalError = "";
    savedText = "";
    showState();
}

function makeInput(field) {
    const input = document.createElement("input");
    input.type = "text";
    input.className = field.kind === "number" ? "field" : "field mono";
    input.spellcheck = false;
    if (field.kind === "number") {
        input.inputMode = "decimal";
    }
    input.value = draft[field.name];
    input.addEventListener("input", () => changeDraft(field.name, input.value));
    return input;
}

function makeSelect(field, choices) {
    const select = document.createElement("select");
    select.className = "field";
    for (const choice of choices) {
        const option = new Option(translate(choice.label), choice.value);
        select.add(option);
    }
    select.value = draft[field.name];
    select.addEventListener("change", () => {
        changeDraft(field.name, select.value);
        if (field.name === "model.serverKind") {
            const isSavedServer = select.value === saved["model.serverKind"];
            draft["model.port"] = isSavedServer ? saved["model.port"] : DEFAULT_PORTS[select.value];
            // The other server has other models.
            draft.model = isSavedServer ? saved.model : "";
            showForm();
            element(inputId(field)).focus();
        }
    });
    return select;
}

function makeLongText(field) {
    const input = document.createElement("textarea");
    input.className = "field";
    input.rows = 7;
    input.placeholder = translate(field.example);
    input.value = draft[field.name];
    // Without a readable file there is nothing to change.
    input.disabled = settings.rules.text === null;
    input.addEventListener("input", () => changeDraft(field.name, input.value));
    return input;
}

// A browser gives the text of a chosen file, but not its path. So the rules become a copy.
async function copyRulesFrom(file, input, note) {
    if (file.size > MAXIMUM_RULES_FILE_BYTES) {
        note.textContent = translate("{fileName} is te groot voor codeerregels.", { fileName: file.name });
        return;
    }
    let text;
    try {
        text = await file.text();
    } catch (error) {
        console.error(error);
        note.textContent = translate("{fileName} is niet te lezen.", { fileName: file.name });
        return;
    }
    if (text.includes("\0")) {
        note.textContent = translate("{fileName} is geen tekstbestand.", { fileName: file.name });
        return;
    }
    const question = translate("Er staan al regels in het tekstvak. Wil je die vervangen door de regels uit {fileName}?", { fileName: file.name });
    if (input.value.trim() !== "" && !window.confirm(question)) {
        return;
    }
    input.value = text;
    changeDraft("rulesText", input.value);
    note.textContent = translate("De regels uit {fileName} staan in het tekstvak. Klik op Opslaan om ze te bewaren.", { fileName: file.name });
}

function makeRulesFilePicker(input) {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".md,.markdown,.txt,text/plain,text/markdown";
    fileInput.hidden = true;
    const note = makeElement("p", "field-help", "");
    note.setAttribute("aria-live", "polite");
    fileInput.addEventListener("change", async () => {
        const [file] = fileInput.files;
        if (file !== undefined) {
            await copyRulesFrom(file, input, note);
        }
        // Without this, choosing the same file again changes nothing.
        fileInput.value = "";
    });
    const button = makeButton("button", translate("Regels uit een bestand kopiëren"), () => fileInput.click());
    button.disabled = input.disabled;
    const picker = makeElement("div", "file-picker", "");
    picker.append(button, fileInput, note);
    return picker;
}

// A list when the server gave the names of its models, or else a field to type the name in.
function makeModelInput(field) {
    const isSavedServer = draft["model.serverKind"] === saved["model.serverKind"];
    if (!isSavedServer || settings.models.length === 0) {
        return makeInput(field);
    }
    const names = settings.models.includes(draft.model) ? settings.models : [draft.model, ...settings.models];
    return makeSelect(field, names.map((name) => ({ value: name, label: name })));
}

// Like the model of the agent, but it may stay the same one.
function makeOtherModelInput(field) {
    const isSavedServer = draft["model.serverKind"] === saved["model.serverKind"];
    if (!isSavedServer || settings.models.length === 0) {
        const input = makeInput(field);
        input.placeholder = translate("Hetzelfde model");
        return input;
    }
    const chosenName = draft[field.name];
    const isMissing = chosenName !== "" && !settings.models.includes(chosenName);
    const names = isMissing ? [chosenName, ...settings.models] : settings.models;
    const choices = names.map((name) => ({ value: name, label: name }));
    return makeSelect(field, [{ value: "", label: "Hetzelfde model" }, ...choices]);
}

function makeCheckbox(label, isChecked, onChange) {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = isChecked;
    checkbox.addEventListener("change", () => onChange(checkbox.checked));
    const wrapper = makeElement("label", "checkbox", "");
    wrapper.append(checkbox, label);
    return wrapper;
}

function makeChoices(field) {
    const group = makeElement("div", "checkboxes", "");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", translate(field.label));
    for (const choice of field.choices) {
        const checkbox = makeCheckbox(translate(choice.label), draft[field.name].includes(choice.value), (isChecked) => {
            const others = draft[field.name].filter((value) => value !== choice.value);
            changeDraft(field.name, isChecked ? [...others, choice.value].sort() : others);
        });
        group.append(checkbox);
    }
    return group;
}

// One name per line.
function makeLines(field) {
    const textArea = document.createElement("textarea");
    textArea.className = "field mono";
    textArea.rows = 4;
    textArea.spellcheck = false;
    textArea.placeholder = translate(field.example);
    textArea.value = draft[field.name];
    textArea.addEventListener("input", () => changeDraft(field.name, textArea.value));
    return textArea;
}

function makeParagraph(field) {
    const textArea = document.createElement("textarea");
    textArea.className = "field";
    textArea.rows = 4;
    textArea.placeholder = translate(field.example);
    textArea.value = draft[field.name];
    textArea.addEventListener("input", () => changeDraft(field.name, textArea.value));
    return textArea;
}

function makeProjectRow(field, row, index) {
    const rowElement = makeElement("div", "project-row", "");
    const inputs = [
        { name: "project", label: "Projectmap", example: "Zoals mijn-app" },
        { name: "value", label: field.valueLabel, example: field.valueExample },
    ];
    for (const { name, label, example } of inputs) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "field mono";
        input.spellcheck = false;
        input.placeholder = translate(example);
        input.value = row[name];
        input.addEventListener("input", () => {
            row[name] = input.value;
            changeDraft(field.name, draft[field.name]);
        });
        const wrapper = makeElement("label", "field-label", translate(label));
        wrapper.append(input);
        rowElement.append(wrapper);
        if (name === "value" && field.valueIsPath) {
            rowElement.classList.add("with-browse");
            rowElement.append(makeBrowseButton("file", input, translate(label)));
        }
    }
    const removeButton = makeButton("button", translate("Verwijderen"), () => {
        changeDraft(field.name, draft[field.name].filter((_row, rowIndex) => rowIndex !== index));
        showForm();
    });
    removeButton.setAttribute("aria-label", translate("{project} verwijderen bij {field}", {
        project: row.project || translate("Dit project"),
        field: translate(field.label),
    }));
    rowElement.append(removeButton);
    return rowElement;
}

function makeProjects(field) {
    const list = makeElement("div", "project-rows", "");
    draft[field.name].forEach((row, index) => list.append(makeProjectRow(field, row, index)));
    const addButton = makeButton("button", translate("Project toevoegen"), () => {
        changeDraft(field.name, [...draft[field.name], { project: "", value: "" }]);
        showForm();
        element(inputId(field)).querySelector(".project-row:last-of-type input").focus();
    });
    list.append(addButton);
    list.id = inputId(field);
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", translate(field.label));
    return list;
}

function makeFieldInput(field) {
    if (field.kind === "choice") {
        return makeSelect(field, field.choices);
    }
    if (field.kind === "profile") {
        return makeSelect(field, profileChoices(settings.config.profiles));
    }
    if (field.kind === "model") {
        return makeModelInput(field);
    }
    if (field.kind === "other-model") {
        return makeOtherModelInput(field);
    }
    if (field.kind === "lines") {
        return makeLines(field);
    }
    if (field.kind === "long-text") {
        return makeLongText(field);
    }
    if (field.kind === "paragraph") {
        return makeParagraph(field);
    }
    return makeInput(field);
}

// The label of the field, with its explanation behind an icon.
function makeLabelRow(field, label) {
    const row = makeElement("div", "label-row", "");
    row.append(label);
    if (field.help !== undefined) {
        const help = translate(field.help, { rulesFile: settings.rules.filePath, agent: field.agent });
        row.append(makeInfo(translate(field.label), help, helpId(field)));
    }
    return row;
}

function makePathRow(field, input) {
    const row = makeElement("div", "path-row", "");
    row.append(input, makeBrowseButton(field.chooses, input, translate(field.label)));
    return row;
}

function makeError(field) {
    const error = makeElement("p", "field-error", "");
    error.id = errorId(field);
    error.setAttribute("aria-live", "polite");
    return error;
}

function makeField(field) {
    const fieldElement = makeElement("div", WIDE_KINDS.includes(field.kind) ? "form-field wide" : "form-field", "");
    if (field.kind === "projects") {
        const projects = makeProjects(field);
        projects.setAttribute("aria-describedby", helpId(field));
        fieldElement.append(makeLabelRow(field, makeElement("span", "field-label", translate(field.label))), projects);
    } else if (field.kind === "choices") {
        const choices = makeChoices(field);
        choices.setAttribute("aria-describedby", helpId(field));
        fieldElement.append(makeLabelRow(field, makeElement("span", "field-label", translate(field.label))), choices);
    } else if (field.kind === "switch") {
        const label = makeCheckbox(translate(field.label), draft[field.name], (isChecked) => changeDraft(field.name, isChecked));
        label.querySelector("input").setAttribute("aria-describedby", helpId(field));
        fieldElement.append(makeLabelRow(field, label));
    } else {
        const label = makeElement("label", "field-label", translate(field.label));
        label.htmlFor = inputId(field);
        const input = makeFieldInput(field);
        input.id = inputId(field);
        input.setAttribute("aria-describedby", `${errorId(field)} ${helpId(field)}`);
        fieldElement.append(makeLabelRow(field, label), field.kind === "path" ? makePathRow(field, input) : input);
    }
    fieldElement.append(makeError(field));
    if (field.kind === "long-text") {
        fieldElement.append(makeRulesFilePicker(fieldElement.querySelector("textarea")));
    }
    return fieldElement;
}

function makeOllamaRow(row) {
    const rowElement = document.createElement("li");
    const text = makeElement("div", "", "");
    const nameRow = makeElement("div", "label-row", "");
    nameRow.append(makeElement("span", "field-label", row.label), makeInfo(row.label, row.help, `help-${row.name}`));
    text.append(nameRow);
    if (row.advice !== "") {
        text.append(makeElement("p", "field-help", row.advice));
    }
    rowElement.append(text, makeElement("span", row.isGood ? "" : "bad", row.value));
    return rowElement;
}

function ollamaElements() {
    if (ollama === null) {
        return [makeElement("p", "field-help", translate("Local-LLM kijkt hoe Ollama is ingesteld."))];
    }
    const description = describeOllama(ollama);
    const elements = [];
    if (description.rows.length > 0) {
        const list = makeElement("ul", "rows", "");
        list.append(...description.rows.map(makeOllamaRow));
        elements.push(list);
    }
    elements.push(makeElement("p", "field-help", description.note));
    if (description.command !== "") {
        elements.push(makeElement("pre", "mono", description.command));
    }
    return elements;
}

function makeSection(section) {
    const sectionElement = makeElement("section", "form-section", "");
    const intro = makeElement("div", "form-intro", "");
    intro.append(makeElement("h3", "", translate(section.title)), makeElement("p", "field-help", translate(section.explanation)));
    if (section.showsOllama) {
        const box = makeElement("div", "form-ollama", "");
        box.id = "settings-ollama";
        box.append(...ollamaElements());
        sectionElement.append(intro, box);
        return sectionElement;
    }
    if (section.showsFoundLanguages) {
        intro.append(makeElement("p", "field-help", describeFoundLanguages(settings.foundLanguages)));
    }
    const fields = makeElement("div", "form-fields", "");
    for (const field of section.fields) {
        if (isShown(field, draft)) {
            fields.append(makeField(field));
        }
    }
    sectionElement.append(intro, fields);
    return sectionElement;
}

function groupTitle(group) {
    const isOtherServer = draft["model.serverKind"] !== "ollama";
    return translate(isOtherServer && group.titleForOtherServer !== undefined ? group.titleForOtherServer : group.title);
}

function groupId(group) {
    return `settings-${group.id}`;
}

function moreId(group) {
    return `settings-more-${group.id}`;
}

function makeGroup(group) {
    const card = makeElement("section", "card form-card", "");
    card.id = groupId(group);
    card.append(makeElement("h2", "", groupTitle(group)), makeElement("p", "", translate(group.explanation)));
    card.append(...group.sections.filter((section) => isSectionShown(section, draft)).map(makeSection));

    const moreSections = group.moreSections.filter((section) => isSectionShown(section, draft));
    if (moreSections.length > 0) {
        const more = makeElement("details", "form-more", "");
        more.id = moreId(group);
        // The form is made again after some changes, and then stays open.
        more.open = document.getElementById(more.id)?.open ?? false;
        more.append(
            makeElement("summary", "", translate("Meer instellingen voor {group}", { group: groupTitle(group) })),
            makeElement("p", "field-help", translate("Alles hier heeft al een goede waarde. Verander alleen iets als je daar een reden voor hebt.")),
            ...moreSections.map(makeSection),
        );
        card.append(more);
    }
    return card;
}

function makeGroupButton(group) {
    return makeButton("button", groupTitle(group), () => element(groupId(group)).scrollIntoView());
}

function showForm() {
    element("settings-jump").replaceChildren(...GROUPS.map(makeGroupButton));
    element("settings-groups").replaceChildren(...GROUPS.map(makeGroup));
    showState();
}

// Separate from the settings, because Docker or Windows may take a moment to answer.
async function showOllama() {
    let answer;
    try {
        answer = await callServer("/api/ollama");
    } catch (error) {
        console.error(error);
        answer = { ollama: null };
    }
    ollama = answer.ollama ?? { place: "unknown", containerName: null, values: {} };
    document.getElementById("settings-ollama")?.replaceChildren(...ollamaElements());
}

function saveMessage(errorCount) {
    if (isSaving) {
        return translate("Bezig met opslaan…");
    }
    if (generalError !== "") {
        return generalError;
    }
    if (errorCount === 1) {
        return translate("Er is 1 fout. Verbeter die om op te slaan.");
    }
    if (errorCount > 1) {
        return translate("Er zijn {count} fouten. Verbeter die om op te slaan.", { count: errorCount });
    }
    if (hasUnsavedSettings()) {
        return translate("Je hebt wijzigingen die nog niet zijn opgeslagen.");
    }
    return savedText === "" ? translate("Alles is opgeslagen.") : savedText;
}

// Shows the errors and the bar with the buttons. The fields themselves stay, so the cursor does too.
function showState() {
    const errors = { ...serverErrors, ...findErrors(saved, draft, settings.os) };
    for (const field of SECTIONS.flatMap((section) => section.fields)) {
        if (!isShown(field, draft)) {
            continue;
        }
        const error = errors[field.name] ?? "";
        setText(errorId(field), error);
        element(inputId(field))?.setAttribute("aria-invalid", String(error !== ""));
    }
    for (const group of GROUPS) {
        const hasError = group.moreSections.some((section) => section.fields.some((field) => errors[field.name] !== undefined));
        if (hasError) {
            element(moreId(group)).open = true;
        }
    }

    const errorCount = Object.keys(errors).length;
    setText("save-message", saveMessage(errorCount));
    element("save").disabled = isSaving || errorCount > 0 || !hasUnsavedSettings();
    element("discard").hidden = !hasUnsavedSettings();
}

function takeSettings(newSettings) {
    settings = newSettings;
    saved = makeDraft(settings.config, settings.rules.text);
    draft = structuredClone(saved);
    serverErrors = {};
    if (settings.rules.text === null) {
        serverErrors.rulesFile = translate("Het bestand {rulesFile} is niet te lezen. Vul een ander bestand in, of maak dit veld leeg.", {
            rulesFile: settings.rules.filePath,
        });
    }
    generalError = "";
    setText("settings-file", settings.filePath);
    element("settings-form").hidden = false;
    element("settings-problem").hidden = true;
    showForm();
}

function serverErrorText(error) {
    const reason = error.fix === null ? error.what : `${error.what}\nfix: ${error.fix}`;
    if (error.field === "projectsDir") {
        return translate("Deze map mag niet. De reden, in het Engels:\n{reason}", { reason });
    }
    return translate("Local-LLM kan dit niet gebruiken. De reden, in het Engels:\n{reason}", { reason });
}

function takeServerErrors(errors) {
    for (const error of errors) {
        const fieldName = fieldOfServerError(error.field);
        if (fieldName === null) {
            generalError = translate("Niet opgeslagen. {reason}", { reason: serverErrorText(error) });
        } else {
            serverErrors[fieldName] = serverErrorText(error);
        }
    }
}

async function save() {
    isSaving = true;
    showState();
    try {
        if (saved.rulesText !== draft.rulesText) {
            await callServer("/api/rules", { rules: { text: draft.rulesText, previousText: saved.rulesText } });
            // Saved from here on, also when the other settings turn out to have an error.
            saved.rulesText = draft.rulesText;
        }
        const answer = await callServer("/api/settings", { changes: findChanges(saved, draft) });
        if (answer.saved) {
            takeSettings(await callServer("/api/settings"));
            savedText = answer.needsUp
                ? translate("Opgeslagen. Start opnieuw om de wijzigingen te gebruiken.")
                : translate("Opgeslagen. Dit geldt vanaf de volgende start van de agent.");
        } else {
            takeServerErrors(answer.errors);
        }
    } catch (error) {
        console.error(error);
        generalError = translate("Niet opgeslagen. {reason}", { reason: error.message });
    } finally {
        isSaving = false;
        showState();
    }
}

// Reads the settings again each time the page opens, unless that would throw away what the user typed.
export async function openSettings() {
    if (hasUnsavedSettings()) {
        return;
    }
    try {
        takeSettings(await callServer("/api/settings"));
        await showOllama();
    } catch (error) {
        console.error(error);
        element("settings-form").hidden = true;
        element("settings-problem").hidden = false;
        setText("settings-problem-detail", error.message);
    }
}

element("save").addEventListener("click", save);
element("discard").addEventListener("click", () => {
    draft = structuredClone(saved);
    serverErrors = {};
    generalError = "";
    showForm();
});
window.addEventListener("beforeunload", (event) => {
    if (hasUnsavedSettings()) {
        event.preventDefault();
    }
});
