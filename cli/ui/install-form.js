import { element, makeElement, setText } from "./elements.js";
import { modelChoices } from "./install-text.js";
import { translate } from "./language.js";
import { makeBrowseButton } from "./path-chooser.js";
import { callServer } from "./server.js";

const ERROR_FIELDS = { projectsDir: "install-folder-error", model: "install-model-error" };

let isShown = false;
let afterStart = async () => {};

export function makeModelChoice(choice, isChosen, groupName) {
    const label = makeElement("label", "model-choice", "");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = groupName;
    radio.value = choice.name;
    radio.checked = isChosen;
    const text = makeElement("span", "model-text", "");
    text.append(makeElement("strong", "mono", choice.name), makeElement("span", "small", choice.text));
    label.append(radio, text);
    return label;
}

function chosenModel() {
    const radio = element("install-models").querySelector("input:checked");
    return radio === null ? null : radio.value;
}

function clearErrors() {
    setText("install-problem", "");
    for (const id of Object.values(ERROR_FIELDS)) {
        setText(id, "");
    }
}

function showFailure(error) {
    console.error(error);
    setText("install-problem", translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message }));
}

async function fillForm() {
    clearErrors();
    try {
        const install = await callServer("/api/install");
        element("install-no-server").hidden = install.server !== null;
        element("install-form").hidden = install.server === null;
        element("install-folder").value ||= install.projectsDir;
        const modelBefore = chosenModel() ?? install.preferredModel;
        const rows = modelChoices(install).map((choice) => makeModelChoice(choice, choice.name === modelBefore, "install-model"));
        element("install-models").replaceChildren(...rows);
    } catch (error) {
        showFailure(error);
    }
}

// Fills the form once each time it appears, so it keeps what the user typed.
export async function showInstall(whenStarted) {
    afterStart = whenStarted;
    element("install").hidden = false;
    if (isShown) {
        return;
    }
    isShown = true;
    const folderInput = element("install-folder");
    element("install-folder-row").replaceChildren(folderInput, makeBrowseButton("folder", folderInput, translate("Projectenmap")));
    await fillForm();
}

export function hideInstall() {
    isShown = false;
    element("install").hidden = true;
}

async function startInstall() {
    clearErrors();
    const modelName = chosenModel();
    if (modelName === null) {
        setText("install-model-error", translate("Kies een model."));
        return;
    }
    element("install-start").disabled = true;
    try {
        const answers = { projectsDir: element("install-folder").value, modelName };
        const answer = await callServer("/api/install", { answers });
        if (!answer.started) {
            for (const error of answer.errors) {
                setText(ERROR_FIELDS[error.field], error.what);
            }
            return;
        }
        await afterStart();
    } catch (error) {
        showFailure(error);
    } finally {
        element("install-start").disabled = false;
    }
}

element("install-look-again").addEventListener("click", () => fillForm());
element("install-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void startInstall();
});
