// The Dutch texts for what up, down, rebuild and verify print in English. A line that is not here is shown
// as it is, and so is every line when the page is not in Dutch. The test in test/ui-page.test.ts finds a text here that verify no longer prints.
import { languageCode, translate } from "./language.js";

// The first words of a step, and what the page shows instead.
const STEP_TEXTS = [
    ["starting the tunnel to", "Verbinding met de andere pc starten"],
    ["starting the Ollama container", "De Ollama-container starten"],
    ["building the container of the agent", "De container van de agent bouwen"],
    ["starting the relay and the proxy", "De afgeschermde verbinding met het model starten"],
    ["starting the test runner", "De testomgeving starten"],
    ["waiting for the model server", "Wachten tot het model antwoordt"],
    ["building the images again", "De images opnieuw bouwen. Dat duurt enkele minuten"],
    ["building the model", "Het model van de agent klaarzetten"],
    ["the model server is ready", "Alles staat klaar"],
    ["stopping the containers", "De containers stoppen"],
    ["nothing runs", "Er draaide niets"],
    ["stopped.", "Gestopt"],
];

export const CHECK_GROUPS = [
    {
        title: "Afscherming",
        checks: {
            "the container has no way out except the proxy": "De agent kan alleen bij het model, niet bij internet of je pc",
            "the container cannot look up names on the internet": "De agent kan geen adressen op internet opzoeken",
            "ollama-proxy blocks Ollama's pull for opencode": "De agent kan geen modellen laten downloaden",
            "Ollama refuses a cloud model for opencode": "Ollama weigert modellen in de cloud",
            "llama-server fetches no image from the internet": "De modelserver haalt geen afbeeldingen van internet",
            "the opencode container has no capabilities, no new privileges, a read-only root and limits for processes, memory and its tmpfs folders":
                "De container heeft geen extra rechten en vaste limieten",
            "the test runner answers, cannot change a project and has no network":
                "De tests kunnen je project niet veranderen en hebben geen netwerk",
        },
    },
    {
        title: "Je projecten",
        checks: {
            "files created by opencode belong to the user": "Nieuwe bestanden zijn van jou",
            "git in the container reads a project's repository": "Git kan je projecten lezen",
            "the container cannot change a repository's hooks or .git/config": "De agent kan git-hooks en .git/config niet veranderen",
            "git in the container starts no program named in ~/.gitconfig": "Git start geen programma’s uit ~/.gitconfig",
            "git in the container starts no fsmonitor program or hook of a repository": "Git start geen programma’s uit een project",
            "opencode reads no agents or config from a project": "Een project kan de regels van de agent niet vervangen",
            "build agent may not write protected files": "De agent mag geen beschermde bestanden schrijven",
        },
    },
    {
        title: "Model en agent",
        checks: {
            "model endpoint answers": "De modelserver is bereikbaar",
            "Ollama gives the model the context of the config": "Ollama gebruikt de context uit je instellingen",
            "llama-server has the context of the config": "De modelserver heeft de context uit je instellingen",
            "an editor can open a project": "Je editor kan een project openen met de agent",
            "an editor on Windows can open a project": "Een editor op Windows kan een project openen met de agent",
            "opencode loads its config": "De agent leest zijn instellingen",
            "the opencode container has OpenCode's config, rules, agents and plugins": "De agent heeft zijn regels en plugins",
            "the model returns a tool call": "Het model kan tools gebruiken",
            "build agent gets the code that a search finds for the first message": "De agent krijgt gevonden code bij je eerste vraag",
            "opencode's build agent creates a file": "De agent kan een bestand maken",
            "syntax check reports a JSON error to the agent": "De agent ziet syntaxfouten na een wijziging",
            "repeat guard refuses the third identical tool call in a row": "Een derde gelijke opdracht op rij wordt geweigerd",
            "write guard refuses to replace a file that is not empty": "Een gevuld bestand wordt niet in één keer overschreven",
            "build agent asks before a chained, substituted or redirected command": "De agent vraagt eerst bij een samengesteld commando",
            "build and plan agents may not start the general subagent": "De agent mag de algemene hulpagent niet starten",
        },
    },
];

const OTHER_GROUP = "Model en agent";

// For the names that hold an agent, a file or an address.
const CHECK_PATTERNS = [
    [/^opencode container gets a reply from /, "Model en agent", () => "Het model geeft de agent antwoord"],
    [/^(\w+) agent gets only the tools it may use$/, "Model en agent", (match) => `Agent ${match[1]} krijgt alleen de tools die mogen`],
    [/^(\w+) agent may not start the general subagent$/, "Model en agent", (match) => `Agent ${match[1]} mag de algemene hulpagent niet starten`],
    [/^(\w+) agent refuses a command outside its list$/, "Model en agent", (match) => `Agent ${match[1]} weigert andere commando’s`],
    [/^build agent may not write (.+)$/, "Je projecten", (match) => `De agent mag ${match[1]} niet schrijven`],
    [/^build agent asks before a command chained to ls$/, "Model en agent", () => "De agent vraagt eerst bij een commando achter ls"],
    [/^build agent asks before a command substitution in ls$/, "Model en agent", () => "De agent vraagt eerst bij een commando binnen ls"],
    [/^build agent asks before a redirect after cat$/, "Model en agent", () => "De agent vraagt eerst als cat iets wegschrijft"],
    [/^build agent asks before a process substitution in cat$/, "Model en agent", () => "De agent vraagt eerst bij een commando binnen cat"],
    [/^build agent asks before a second command on a new line$/, "Model en agent", () => "De agent vraagt eerst bij een tweede commando op een nieuwe regel"],
    [/^build agent asks before an environment variable before git diff$/, "Model en agent", () => "De agent vraagt eerst bij een variabele voor git diff"],
    [/^build agent asks before a git option before git status$/, "Model en agent", () => "De agent vraagt eerst bij een extra optie van git status"],
];

// Whether step is one of up or down.
export function isKnownStep(step) {
    return STEP_TEXTS.some(([firstWords]) => step.startsWith(firstWords));
}

export function stepText(step) {
    if (languageCode() !== "nl") {
        return step;
    }
    for (const [firstWords, text] of STEP_TEXTS) {
        if (step.startsWith(firstWords)) {
            return text;
        }
    }
    return step;
}

function describeName(name) {
    for (const group of CHECK_GROUPS) {
        if (Object.hasOwn(group.checks, name)) {
            return { group: group.title, text: group.checks[name] };
        }
    }
    for (const [pattern, group, makeText] of CHECK_PATTERNS) {
        const match = pattern.exec(name);
        if (match !== null) {
            return { group, text: makeText(match) };
        }
    }
    return { group: OTHER_GROUP, text: name };
}

// The checks in their groups, without the groups that have none.
export function groupChecks(checks) {
    /** @type {{ title: string, checks: { text: string, result: string, detail: string }[] }[]} */
    const groups = CHECK_GROUPS.map((group) => ({ title: group.title, checks: [] }));
    for (const check of checks) {
        const description = describeName(check.name);
        const group = groups.find((candidate) => candidate.title === description.group);
        const text = languageCode() === "nl" ? description.text : check.name;
        group.checks.push({ text, result: check.result, detail: check.detail });
    }
    return groups
        .filter((group) => group.checks.length > 0)
        .map((group) => ({ title: translate(group.title), checks: group.checks }));
}
