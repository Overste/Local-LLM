// The texts and commands of the page for a model on another computer. It touches no element of the
// page, so the tests can call it.

import { translate } from "./language.js";
import { formatSize } from "./models-text.js";

const KEYS_FILE = "~/.ssh/authorized_keys";

// Prints the address of the other computer in its network.
const ADDRESS_COMMANDS = {
    linux: "hostname -I | cut -d' ' -f1",
    mac: "ipconfig getifaddr en0",
};

// The command for a terminal on the other computer. The line goes above the lines that are there: SSH
// uses the first line of a key, and an older one can name another port.
export function accessCommand(line, system) {
    return [
        "mkdir -p -m 700 ~/.ssh",
        `touch ${KEYS_FILE}`,
        `{ echo '${line}'; cat ${KEYS_FILE}; } > ${KEYS_FILE}.new`,
        `cp ${KEYS_FILE}.new ${KEYS_FILE}`,
        `rm ${KEYS_FILE}.new`,
        `chmod 600 ${KEYS_FILE}`,
        `echo "${translate("Adres:")} $(whoami)@$(${ADDRESS_COMMANDS[system]})"`,
        "ssh-keygen -l -f /etc/ssh/ssh_host_ed25519_key.pub",
    ].join(" && \\\n");
}

export function portError(text) {
    const isPort = /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;
    return isPort ? "" : translate("Vul een heel getal in van 1 tot en met 65535.");
}

export function addressError(text) {
    if (/^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9._-]*$/.test(text)) {
        return "";
    }
    return translate("Schrijf de gebruikersnaam, een @ en het adres, zoals ann@192.168.1.20.");
}

function problemExplanation(problem, address, port) {
    if (problem === "key-refused") {
        return translate("De andere pc antwoordt, maar laat deze pc nog niet toe. Voer het commando van stap 2 daar uit, als de gebruiker die in het adres staat.");
    }
    if (problem === "changed-machine") {
        return translate(
            "De andere pc heeft een andere vingerafdruk dan eerst. Dat klopt alleen als je hem opnieuw hebt geïnstalleerd, of als dit adres nu van een andere pc is. Weet je dat zeker, typ dan op deze pc ssh-keygen -R {name} en probeer het opnieuw.",
            { name: address.split("@").at(-1) },
        );
    }
    if (problem === "forwarding-refused") {
        return translate("De andere pc laat de verbinding met poort {port} niet toe. Voer het commando van stap 2 daar opnieuw uit. Helpt dat niet, zet dan AllowTcpForwarding aan in de instellingen van SSH.", { port });
    }
    if (problem === "no-model-server") {
        return translate("De verbinding werkt, maar op poort {port} van de andere pc antwoordt geen modelserver. Start hem daar en probeer het opnieuw.", { port });
    }
    return translate("De andere pc is niet te bereiken. Kijk of hij aanstaat, of SSH daar draait en of het adres klopt.");
}

// Why the connection did not work. The output of ssh itself is in English.
export function describeProblem(answer, address, port) {
    const explanation = problemExplanation(answer.problem, address, port);
    return answer.detail === "" ? explanation : `${explanation}\n\n${answer.detail}`;
}

export function otherModelChoices(models) {
    return models.map((model) => ({ name: model.name, text: model.gigabytes === null ? "" : formatSize(model.gigabytes) }));
}
