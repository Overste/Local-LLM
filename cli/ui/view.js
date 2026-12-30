// The page for another device on the network, which can only look. It asks for the password and then
// shows what runs.

// First: it chooses the language before the other files make anything.
import "./language-page.js";
import "./theme.js";
import { element, setText } from "./elements.js";
import { formatTime, translate } from "./language.js";
import { describeDownload } from "./models-text.js";
import { callServer, hasToken, removeToken, saveToken, ServerError } from "./server.js";
import { describeAgent, describeCheck, describeSituation } from "./situation.js";
import { computerElements, containerRows, graphicsElements, loadedModelElements, versionRows } from "./system-elements.js";

const POLL_MS = 5000;

function showModel(model, download) {
    element("model-card").hidden = model === null;
    if (model === null) {
        return;
    }
    setText("model-name", model.name);
    setText("model-status", model.answers ? translate("Geeft antwoord") : translate("Niet bereikbaar"));
    element("model-status").className = model.answers ? "good" : "bad";
    element("model-download").hidden = download === null;
    setText("model-download", download === null ? "" : describeDownload(download));
}

function show(view) {
    const { status, job, lastCheck, download } = view;
    setText("version", status.toolVersion);
    // Only the headline: the rest says which button to use, and those are not here.
    setText("headline", describeSituation(status, job, lastCheck).headline);
    setText("agent-status", describeAgent(status).status);
    showModel(status.model, download);
    const checkTime = lastCheck === null ? "" : formatTime(new Date(lastCheck.finishedAt));
    const check = describeCheck(lastCheck, checkTime);
    setText("check-summary", check.text);
    element("check-summary").className = check.kind;
    setText("view-connection", translate("Bijgewerkt om {time}.", { time: formatTime(new Date()) }));
}

function showSystem(system) {
    element("system-elsewhere").hidden = !system.modelIsElsewhere;
    element("system-graphics").replaceChildren(...graphicsElements(system));
    element("system-models").replaceChildren(...loadedModelElements(system));
    element("system-computer").replaceChildren(...computerElements(system));
    element("system-containers").replaceChildren(...containerRows(system));
    element("system-versions").replaceChildren(...versionRows(system));
    element("system-content").hidden = false;
}

function showError(error) {
    if (error instanceof ServerError && error.status === 401) {
        // The command was started again, with another password.
        removeToken();
        location.reload();
        return;
    }
    if (error instanceof TypeError) {
        // fetch throws a TypeError when nothing answers.
        setText("view-connection", translate("Geen verbinding. De pagina blijft het proberen. Draait local-llm ui --network nog?"));
        return;
    }
    setText("view-connection", translate("Dit is niet bijgewerkt: {reason}", { reason: error.message }));
}

async function keepLooking() {
    if (!document.hidden) {
        try {
            show(await callServer("/api/view"));
            showSystem(await callServer("/api/system"));
        } catch (error) {
            console.error(error);
            showError(error);
        }
    }
    setTimeout(keepLooking, POLL_MS);
}

function loginProblem(error) {
    if (error instanceof ServerError && error.status === 401) {
        return translate("Dit wachtwoord klopt niet.");
    }
    if (error instanceof ServerError && error.status === 429) {
        return translate("Er is te vaak een fout wachtwoord ingevuld. Wacht een minuut en probeer het opnieuw.");
    }
    return translate("Dat is niet gelukt. De reden, in het Engels:\n{reason}", { reason: error.message });
}

async function logIn(event) {
    event.preventDefault();
    element("login-button").disabled = true;
    setText("login-error", "");
    try {
        const answer = await callServer("/api/login", { password: element("password").value });
        saveToken(answer.token);
        location.reload();
    } catch (error) {
        console.error(error);
        setText("login-error", loginProblem(error));
        element("login-button").disabled = false;
        element("password").focus();
    }
}

if (hasToken()) {
    element("view-page").hidden = false;
    void keepLooking();
} else {
    element("login-page").hidden = false;
    element("login-form").addEventListener("submit", logIn);
    element("password").focus();
}
