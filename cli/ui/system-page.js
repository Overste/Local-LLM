import { showContainers } from "./docker-page.js";
import { element, setText } from "./elements.js";
import { translate } from "./language.js";
import { callServer } from "./server.js";
import { computerElements, graphicsElements, loadedModelElements, versionRows } from "./system-elements.js";

function show(system) {
    element("system-elsewhere").hidden = !system.modelIsElsewhere;
    element("system-graphics").replaceChildren(...graphicsElements(system));
    element("system-models").replaceChildren(...loadedModelElements(system));
    element("system-computer").replaceChildren(...computerElements(system));
    showContainers(system.containers);
    element("system-versions").replaceChildren(...versionRows(system));
    element("system-content").hidden = false;
}

export async function refreshSystem() {
    try {
        show(await callServer("/api/system"));
        setText("system-message", "");
    } catch (error) {
        console.error(error);
        setText("system-message", translate("Dit is niet bijgewerkt: {reason}", { reason: error.message }));
    }
}
