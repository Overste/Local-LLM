// Decides what the page says and which buttons it shows, from what the server knows. It touches no
// element of the page, so the tests can call it.

import { translate } from "./language.js";

// The page translates the labels when it makes the buttons.
const LOOK_AGAIN = { name: "look-again", label: "Opnieuw kijken", main: true };
const START = { name: "start", label: "Starten", main: true };
const START_AGAIN = { name: "start", label: "Opnieuw starten", main: true };
const STOP = { name: "stop", label: "Stoppen", main: false };

const BUSY_HEADLINES = {
    setup: "Bezig met installeren",
    start: "Bezig met starten",
    stop: "Bezig met stoppen",
    rebuild: "Bezig met opnieuw bouwen",
    "quick-check": "Bezig met controleren",
    "full-check": "Bezig met controleren",
};

const FAILED_HEADLINES = {
    setup: "Installeren is niet gelukt",
    start: "Starten is niet gelukt",
    stop: "Stoppen is niet gelukt",
    rebuild: "Opnieuw bouwen is niet gelukt",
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

// Whether the page shows the form for the first installation.
export function canInstall(status, job) {
    return status.config.state === "missing" && status.docker.state === "running" && !isBusy(job);
}

function configSituation(config, job) {
    if (config.state === "missing" && hasFailed(job) && job.name === "setup") {
        return {
            headline: translate(FAILED_HEADLINES.setup),
            explanation: translate("Local-LLM stopte met de melding hieronder."),
            actions: [],
            steps: [
                translate("Los op wat er in de melding staat."),
                translate("Klik daarna onderaan opnieuw op Installeren. Een download gaat verder waar hij was."),
            ],
            detail: problemText(job.problem),
        };
    }
    if (config.state === "missing") {
        return {
            headline: translate("Local-LLM is nog niet ingesteld"),
            explanation: translate("Kies hieronder een map en een model. Local-LLM doet daarna de rest."),
            actions: [],
            steps: [],
            detail: "",
        };
    }
    return {
        headline: translate("Er staat een fout in je instellingen"),
        explanation: translate("Local-LLM kan het bestand {filePath} niet gebruiken.", { filePath: config.filePath }),
        actions: [LOOK_AGAIN],
        steps: [
            translate("Verbeter wat hieronder staat. Met local-llm config check zie je alle fouten in één keer."),
            translate("Klik daarna hier op Opnieuw kijken."),
        ],
        detail: problemText(config.problem),
    };
}

function dockerSituation(docker) {
    if (docker.state === "missing") {
        return {
            headline: translate("Docker is niet geïnstalleerd"),
            explanation: translate("De agent draait in Docker en kan niet zonder."),
            actions: [LOOK_AGAIN],
            steps: [translate("Installeer Docker Desktop, of op Linux Docker Engine."), translate("Klik daarna hier op Opnieuw kijken.")],
            detail: docker.detail,
        };
    }
    return {
        headline: translate("Docker staat uit"),
        explanation: translate("De agent draait in Docker en kan nu niet starten."),
        actions: [LOOK_AGAIN],
        steps: [translate("Start Docker en wacht tot het draait."), translate("Klik hier op Opnieuw kijken.")],
        detail: docker.detail,
    };
}

function checkSituation(lastCheck) {
    const failedChecks = lastCheck.checks.filter((check) => check.result === "fail");
    let headline = translate("De controle vond een probleem");
    if (failedChecks.length > 1) {
        headline = translate("De controle vond {count} problemen", { count: failedChecks.length });
    }
    return {
        headline,
        explanation: translate("Werk pas verder met de agent als dit is opgelost."),
        actions: [START_AGAIN, STOP],
        steps: [
            translate("Lees hieronder bij de controle wat er mis is."),
            translate("Klik op Opnieuw starten, of los het op zoals daar staat."),
            translate("Controleer daarna opnieuw."),
        ],
        detail: "",
    };
}

// Ollama reads its settings only when it starts, so setup then asks for a restart of Ollama.
function changedOllamaSettings(job) {
    return job.steps.some((step) => step.startsWith("set; quit Ollama"));
}

// steps is empty when there is nothing to solve.
export function describeSituation(status, job, lastCheck) {
    if (isBusy(job)) {
        return {
            headline: translate(BUSY_HEADLINES[job.name]),
            explanation: translate("Je kunt deze pagina open laten staan."),
            actions: [],
            steps: [],
            detail: "",
        };
    }
    if (status.docker.state !== "running") {
        return dockerSituation(status.docker);
    }
    if (status.config.state !== "right") {
        const situation = configSituation(status.config, job);
        if (status.docker.anyServiceRunning) {
            situation.actions.push(STOP);
        }
        return situation;
    }

    const actionsNow = status.docker.anyServiceRunning ? [START_AGAIN, STOP] : [START];
    if (hasFailed(job)) {
        let firstStep = translate("Lees de melding hieronder.");
        if (job.problem !== null && job.problem.fix !== null) {
            firstStep = translate("Doe wat er in de melding achter fix staat.");
        }
        return {
            headline: translate(FAILED_HEADLINES[job.name]),
            explanation: translate("Local-LLM stopte met de melding hieronder."),
            actions: actionsNow,
            steps: [firstStep, translate("Probeer het daarna opnieuw.")],
            detail: problemText(job.problem),
        };
    }
    if (!status.docker.servicesRunning) {
        return {
            headline: translate("Local-LLM staat uit"),
            explanation: translate("Klik op Starten. Daarna kun je de agent openen in je editor of terminal."),
            actions: actionsNow,
            steps: [],
            detail: "",
        };
    }
    if (!status.model.answers) {
        return {
            headline: translate("Je model geeft geen antwoord"),
            explanation: translate("De agent kan pas werken als je modelserver draait."),
            actions: actionsNow,
            steps: [
                translate("Klik op Opnieuw starten. Een gestopte Ollama-container start dan vanzelf mee."),
                translate("Helpt dat niet? Start je modelserver, of kijk of model.port in je instellingen klopt."),
            ],
            detail: translate("Niets antwoordt op {url}", { url: status.model.url }),
        };
    }
    if (!status.model.present) {
        return {
            headline: translate("Je model staat nog niet klaar"),
            explanation: translate("Ollama draait, maar heeft het model van de agent niet. Opnieuw starten maakt het."),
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
            headline: translate("Je nieuwe instellingen wachten op een herstart"),
            explanation: translate("Tot die tijd werkt de agent met de vorige instellingen."),
            actions: actionsNow,
            steps: [],
            detail: "",
        };
    }
    if (job !== null && job.name === "setup" && changedOllamaSettings(job)) {
        return {
            headline: translate("Alles draait"),
            explanation: translate(
                "Je model past niet helemaal in je GPU. Local-LLM heeft daarom twee instellingen van Ollama aangezet die geheugen besparen. Sluit Ollama af in het systeemvak van Windows en start het opnieuw. Klik daarna hier op Opnieuw starten.",
            ),
            actions: [START_AGAIN, STOP],
            steps: [],
            detail: "",
        };
    }
    return {
        headline: translate("Alles draait"),
        explanation: translate("Open de agent in je editor, of typ local-llm opencode in de terminal."),
        actions: [STOP],
        steps: [],
        detail: "",
    };
}

export function describeAgent(status) {
    if (status.docker.state !== "running") {
        return { ready: false, status: translate("Kan niet starten"), detail: translate("Wacht op Docker.") };
    }
    if (!status.docker.servicesRunning) {
        return { ready: false, status: translate("Staat uit"), detail: translate("Klik op Starten.") };
    }
    if (status.model === null || !status.model.answers || !status.model.present) {
        return { ready: false, status: translate("Kan niet werken"), detail: translate("Wacht op het model.") };
    }
    if (status.docker.sessions === 1) {
        return { ready: true, status: translate("In gebruik"), detail: translate("Er is 1 sessie open.") };
    }
    if (status.docker.sessions > 1) {
        return { ready: true, status: translate("In gebruik"), detail: translate("Er zijn {count} sessies open.", { count: status.docker.sessions }) };
    }
    return { ready: true, status: translate("Klaar voor gebruik"), detail: translate("Start hem vanuit je editor of terminal.") };
}

export function describeStopQuestion(sessions) {
    if (sessions === 0) {
        return translate("Er is nu geen agent open. Ollama of je andere modelserver blijft draaien.");
    }
    return translate("Er is nog een agent open. Die verliest de verbinding met het model. De modelserver zelf blijft draaien.");
}

// time is a text such as "14:05".
export function describeCheck(lastCheck, time) {
    if (lastCheck === null) {
        return { text: translate("Nog niet gecontroleerd sinds de laatste start of sinds deze pagina open is."), kind: "" };
    }
    const faultCount = lastCheck.checks.filter((check) => check.result === "fail").length;
    if (faultCount === 1) {
        return { text: translate("Om {time}: 1 probleem gevonden.", { time }), kind: "bad" };
    }
    if (faultCount > 1) {
        return { text: translate("Om {time}: {count} problemen gevonden.", { time, count: faultCount }), kind: "bad" };
    }
    if (!lastCheck.succeeded) {
        return { text: translate("Om {time}: de controle is niet afgemaakt.", { time }), kind: "bad" };
    }
    if (lastCheck.name === "quick-check") {
        return { text: translate("Om {time}: alles in orde, zonder de proeven met de agent.", { time }), kind: "good" };
    }
    return { text: translate("Om {time}: alles in orde.", { time }), kind: "good" };
}
