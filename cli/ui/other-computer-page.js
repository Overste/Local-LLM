import { element, setText } from "./elements.js";
import { makeCopyBox } from "./help-page.js";
import { makeModelChoice } from "./install-form.js";
import { translate } from "./language.js";
import { accessCommand, describeProblem, otherModelChoices, parseConnectionLine, portError } from "./other-computer-text.js";
import { callServer } from "./server.js";
import { makeBrowseButton } from "./settings-page.js";

const DEFAULT_PORTS = { ollama: "11434", "openai-compatible": "1234" };

// Whether this is the first installation, which also needs a projects folder.
let needsFolder = false;
let afterStart = async () => {};
// The place that answered, so a field that changes later does not change what is saved.
let connectedPlace = null;

function showFailure(error) {
    console.error(error);
    setText("other-problem", translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message }));
}

function forgetConnection() {
    connectedPlace = null;
    setText("other-result", "");
    element("other-model-form").hidden = true;
}

async function showAccessCommand() {
    const system = element("other-system").value;
    element("other-ssh-linux").hidden = system !== "linux";
    element("other-ssh-mac").hidden = system !== "mac";

    const portText = element("other-port").value.trim();
    setText("other-port-error", portError(portText));
    if (portError(portText) !== "") {
        element("other-access").replaceChildren();
        return;
    }
    try {
        const { line } = await callServer("/api/other-computer/access", { port: Number(portText) });
        element("other-access").replaceChildren(makeCopyBox(accessCommand(line, system), translate("Commando voor de andere pc kopiëren")));
    } catch (error) {
        showFailure(error);
    }
}

function showModels(models) {
    const rows = otherModelChoices(models).map((choice) => makeModelChoice(choice, models.length === 1, "other-model"));
    element("other-models").replaceChildren(...rows);
    element("other-model-form").hidden = models.length === 0;
    element("other-folder-box").hidden = !needsFolder;
    if (models.length === 0) {
        setText("other-result", translate("De verbinding werkt, maar de andere pc heeft nog geen model. Download er daar een, bijvoorbeeld met ollama pull gemma4:e4b, en klik opnieuw op Verbinden."));
        return;
    }
    setText("other-result", translate("De verbinding werkt."));
}

// The first time, this computer does not know the other one yet. It keeps the key of the other one only
// when that belongs to the fingerprint in the line that the user pasted.
async function connectAndTrust(place, fingerprint) {
    const answer = await callServer("/api/other-computer/connect", { place });
    if (answer.connected || answer.fingerprint !== fingerprint) {
        return answer;
    }
    await callServer("/api/other-computer/trust", { hostKey: { place, fingerprint } });
    return callServer("/api/other-computer/connect", { place });
}

async function connect() {
    setText("other-problem", "");
    forgetConnection();
    const line = parseConnectionLine(element("other-address").value);
    setText("other-address-error", line === null ? translate("Plak de hele regel, met het adres en de code die met SHA256 begint.") : "");
    if (line === null) {
        element("other-address").focus();
        return;
    }
    const portText = element("other-port").value.trim();
    if (portError(portText) !== "") {
        element("other-port").focus();
        return;
    }

    const place = { address: line.address, serverKind: element("other-server").value, port: Number(portText) };
    element("other-connect").disabled = true;
    setText("other-result", translate("Bezig met verbinden…"));
    try {
        const answer = await connectAndTrust(place, line.fingerprint);
        if (answer.connected) {
            connectedPlace = place;
            showModels(answer.models);
        } else {
            setText("other-result", describeProblem(answer, place.address, place.port));
        }
    } catch (error) {
        setText("other-result", "");
        showFailure(error);
    } finally {
        element("other-connect").disabled = false;
    }
}

async function useModel() {
    setText("other-problem", "");
    setText("other-model-error", "");
    setText("other-folder-error", "");
    const chosen = element("other-models").querySelector("input:checked");
    if (chosen === null) {
        setText("other-model-error", translate("Kies een model."));
        return;
    }
    element("other-use").disabled = true;
    try {
        const projectsDir = needsFolder ? element("other-folder").value.trim() : null;
        const choice = { place: connectedPlace, modelName: chosen.value, projectsDir };
        const answer = await callServer("/api/other-computer/use", { choice });
        if (answer.saved) {
            await afterStart();
            return;
        }
        for (const error of answer.errors) {
            const reason = error.fix === null ? error.what : `${error.what}\nfix: ${error.fix}`;
            if (error.field === "projectsDir") {
                setText("other-folder-error", reason);
            } else {
                setText("other-model-error", reason);
            }
        }
    } catch (error) {
        showFailure(error);
    } finally {
        element("other-use").disabled = false;
    }
}

async function leave() {
    try {
        await callServer("/api/other-computer/leave", {});
        // There the user chooses a model of this computer and starts again.
        location.hash = "#instellingen";
    } catch (error) {
        showFailure(error);
    }
}

export async function openOtherComputer(whenStarted) {
    afterStart = whenStarted;
    setText("other-problem", "");
    try {
        const answer = await callServer("/api/other-computer");
        needsFolder = answer.projectsDir !== null;
        element("other-folder").value ||= answer.projectsDir ?? "";
        element("other-current").hidden = answer.current === null;
        if (answer.current !== null) {
            setText("other-current-text", translate("Je gebruikt nu het model op {address}.", { address: answer.current.address }));
        }
        await showAccessCommand();
    } catch (error) {
        showFailure(error);
    }
}

element("other-folder-row").append(makeBrowseButton("folder", element("other-folder"), translate("Projectenmap")));
element("other-system").addEventListener("change", showAccessCommand);
element("other-server").addEventListener("change", () => {
    element("other-port").value = DEFAULT_PORTS[element("other-server").value];
    forgetConnection();
    void showAccessCommand();
});
element("other-port").addEventListener("change", () => {
    forgetConnection();
    void showAccessCommand();
});
element("other-address").addEventListener("input", (event) => {
    forgetConnection();
    // Someone who types the line uses the button.
    if (event.inputType === "insertFromPaste" && parseConnectionLine(element("other-address").value) !== null) {
        void connect();
    }
});
element("other-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void connect();
});
element("other-model-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void useModel();
});
element("other-leave").addEventListener("click", leave);
