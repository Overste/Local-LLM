// Decides what the page says and which buttons it shows, from what the server knows. It touches no
// element of the page, so the tests can call it.

const LOOK_AGAIN = { name: "look-again", label: "Opnieuw kijken", main: true };
const START = { name: "start", label: "Starten", main: true };
const START_AGAIN = { name: "start", label: "Opnieuw starten", main: true };
const STOP = { name: "stop", label: "Stoppen", main: false };

const BUSY_HEADLINES = {
    start: "Bezig met starten",
    stop: "Bezig met stoppen",
    "quick-check": "Bezig met controleren",
    "full-check": "Bezig met controleren",
};

const FAILED_HEADLINES = {
    start: "Starten is niet gelukt",
    stop: "Stoppen is niet gelukt",
    "quick-check": "De controle kon niet afmaken",
    "full-check": "De controle kon niet afmaken",
};

function problemText(problem) {
    if (problem === null) {
        return "";
    }
    if (problem.fix === null) {
        return problem.what;
    }
    return `${problem.what}\nfix: ${problem.fix}`;
}

function isBusy(job) {
    return job !== null && job.finishedAt === null;
}

// A command that stopped halfway. A check that ran to its end and found a fault is not one.
function hasFailed(job) {
    return job !== null && job.finishedAt !== null && !job.succeeded && !job.checks.some((check) => check.result === "fail");
}

function configSituation(config) {
    if (config.state === "missing") {
        return {
            headline: "Local-LLM is nog niet ingesteld",
            explanation: "Er is nog geen bestand met instellingen.",
            actions: [LOOK_AGAIN],
            steps: ["Typ local-llm setup in de terminal en beantwoord de vragen.", "Klik daarna hier op Opnieuw kijken."],
            detail: "",
        };
    }
    return {
        headline: "Er staat een fout in je instellingen",
        explanation: `Local-LLM kan het bestand ${config.filePath} niet gebruiken.`,
        actions: [LOOK_AGAIN],
        steps: [
            "Verbeter wat hieronder staat. Met local-llm config check zie je alle fouten in één keer.",
            "Klik daarna hier op Opnieuw kijken.",
        ],
        detail: problemText(config.problem),
    };
}

function dockerSituation(docker) {
    if (docker.state === "missing") {
        return {
            headline: "Docker is niet geïnstalleerd",
            explanation: "De agent draait in Docker en kan niet zonder.",
            actions: [LOOK_AGAIN],
            steps: ["Installeer Docker Desktop, of op Linux Docker Engine.", "Klik daarna hier op Opnieuw kijken."],
            detail: docker.detail,
        };
    }
    return {
        headline: "Docker staat uit",
        explanation: "De agent draait in Docker en kan nu niet starten.",
        actions: [LOOK_AGAIN],
        steps: ["Start Docker en wacht tot het draait.", "Klik hier op Opnieuw kijken."],
        detail: docker.detail,
    };
}

function checkSituation(lastCheck) {
    const failedChecks = lastCheck.checks.filter((check) => check.result === "fail");
    let headline = "De controle vond een probleem";
    if (failedChecks.length > 1) {
        headline = `De controle vond ${failedChecks.length} problemen`;
    }
    return {
        headline,
        explanation: "Werk pas verder met de agent als dit is opgelost.",
        actions: [START_AGAIN, STOP],
        steps: [
            "Lees hieronder bij de controle wat er mis is.",
            "Klik op Opnieuw starten, of los het op zoals daar staat.",
            "Controleer daarna opnieuw.",
        ],
        detail: "",
    };
}

// steps is empty when there is nothing to solve.
export function describeSituation(status, job, lastCheck) {
    if (isBusy(job)) {
        return {
            headline: BUSY_HEADLINES[job.name],
            explanation: "Je kunt deze pagina open laten staan.",
            actions: [],
            steps: [],
            detail: "",
        };
    }
    if (status.docker.state !== "running") {
        return dockerSituation(status.docker);
    }
    if (status.config.state !== "right") {
        const situation = configSituation(status.config);
        if (status.docker.anyServiceRunning) {
            situation.actions = [LOOK_AGAIN, STOP];
        }
        return situation;
    }

    const actionsNow = status.docker.anyServiceRunning ? [START_AGAIN, STOP] : [START];
    if (hasFailed(job)) {
        let firstStep = "Lees de melding hieronder.";
        if (job.problem !== null && job.problem.fix !== null) {
            firstStep = "Doe wat er in de melding achter fix staat.";
        }
        return {
            headline: FAILED_HEADLINES[job.name],
            explanation: "Local-LLM stopte met de melding hieronder.",
            actions: actionsNow,
            steps: [firstStep, "Probeer het daarna opnieuw."],
            detail: problemText(job.problem),
        };
    }
    if (!status.docker.servicesRunning) {
        return {
            headline: "Local-LLM staat uit",
            explanation: "Klik op Starten. Daarna kun je de agent openen in je editor of terminal.",
            actions: actionsNow,
            steps: [],
            detail: "",
        };
    }
    if (!status.model.answers) {
        return {
            headline: "Je model geeft geen antwoord",
            explanation: "De agent kan pas werken als je modelserver draait.",
            actions: actionsNow,
            steps: [
                "Klik op Opnieuw starten. Een gestopte Ollama-container start dan vanzelf mee.",
                "Helpt dat niet? Start je modelserver, of kijk of model.port in je instellingen klopt.",
            ],
            detail: `Niets antwoordt op ${status.model.url}`,
        };
    }
    if (!status.model.present) {
        return {
            headline: "Je model staat nog niet klaar",
            explanation: "Ollama draait, maar heeft het model van de agent niet. Opnieuw starten maakt het.",
            actions: actionsNow,
            steps: [],
            detail: "",
        };
    }
    if (lastCheck !== null && lastCheck.checks.some((check) => check.result === "fail")) {
        return checkSituation(lastCheck);
    }
    if (status.changedSinceLastUp) {
        return {
            headline: "Je nieuwe instellingen wachten op een herstart",
            explanation: "Tot die tijd werkt de agent met de vorige instellingen.",
            actions: actionsNow,
            steps: [],
            detail: "",
        };
    }
    return {
        headline: "Alles draait",
        explanation: "Open de agent in je editor, of typ local-llm opencode in de terminal.",
        actions: [STOP],
        steps: [],
        detail: "",
    };
}

export function describeAgent(status) {
    if (status.docker.state !== "running") {
        return { ready: false, status: "Kan niet starten", detail: "Wacht op Docker." };
    }
    if (!status.docker.servicesRunning) {
        return { ready: false, status: "Staat uit", detail: "Klik op Starten." };
    }
    if (status.model === null || !status.model.answers || !status.model.present) {
        return { ready: false, status: "Kan niet werken", detail: "Wacht op het model." };
    }
    if (status.docker.sessions === 1) {
        return { ready: true, status: "In gebruik", detail: "Er is 1 sessie open." };
    }
    if (status.docker.sessions > 1) {
        return { ready: true, status: "In gebruik", detail: `Er zijn ${status.docker.sessions} sessies open.` };
    }
    return { ready: true, status: "Klaar voor gebruik", detail: "Start hem vanuit je editor of terminal." };
}

export function describeStopQuestion(sessions) {
    if (sessions === 0) {
        return "Er is nu geen agent open. Ollama of je andere modelserver blijft draaien.";
    }
    return "Er is nog een agent open. Die verliest de verbinding met het model. De modelserver zelf blijft draaien.";
}

// time is a text such as "14:05".
export function describeCheck(lastCheck, time) {
    if (lastCheck === null) {
        return { text: "Nog niet gecontroleerd sinds de laatste start of sinds deze pagina open is.", kind: "" };
    }
    const faultCount = lastCheck.checks.filter((check) => check.result === "fail").length;
    if (faultCount === 1) {
        return { text: `Om ${time}: 1 probleem gevonden.`, kind: "bad" };
    }
    if (faultCount > 1) {
        return { text: `Om ${time}: ${faultCount} problemen gevonden.`, kind: "bad" };
    }
    if (!lastCheck.succeeded) {
        return { text: `Om ${time}: de controle is niet afgemaakt.`, kind: "bad" };
    }
    if (lastCheck.name === "quick-check") {
        return { text: `Om ${time}: alles in orde, zonder de proeven met de agent.`, kind: "good" };
    }
    return { text: `Om ${time}: alles in orde.`, kind: "good" };
}
