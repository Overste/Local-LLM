// The fields of the settings page, and what to send to the server when they change. It touches no
// element of the page, so the tests can call it. The server checks every value again.

import { languageCode, translate } from "./language.js";

const NO_CHOICE = "";

const THINKING_CHOICES = [
    { value: "none", label: "Niet nadenken" },
    { value: "minimal", label: "Heel kort" },
    { value: "low", label: "Kort" },
    { value: "medium", label: "Gemiddeld" },
    { value: "high", label: "Lang" },
    { value: "xhigh", label: "Heel lang" },
    { value: "max", label: "Zo lang mogelijk" },
];

function agentThinkingField(agent, label) {
    return {
        name: `harness.reasoningEffort.${agent}`,
        kind: "choice",
        label,
        choices: [{ value: NO_CHOICE, label: "Niet apart ingesteld" }, ...THINKING_CHOICES],
        agent,
        help: "Alleen voor de agent {agent}. Anders geldt de keuze voor alle agents.",
    };
}

// The agent gets the rules with every request, so long rules leave less room for code.
const MAXIMUM_RULES_LENGTH = 20_000;

const LANGUAGE_CHOICES = [
    { value: "cpp", label: "C en C++" },
    { value: "elixir", label: "Elixir" },
    { value: "go", label: "Go" },
    { value: "java", label: "Java" },
    { value: "ruby", label: "Ruby" },
    { value: "rust", label: "Rust" },
];

// The page translates the texts here when it shows them.
// Each field has the name that it has in the config, except "model", which is model.ollamaBase for
// Ollama and model.name for another server. The page shows moreSections only when the user opens them.
export const GROUPS = [
    {
        id: "general",
        title: "Algemeen",
        explanation: "Je projecten, je regels en de omgeving waarin de agent werkt.",
        sections: [
            {
                title: "Projectenmap",
                explanation: "De enige map die de agent mag lezen en veranderen.",
                fields: [{ name: "projectsDir", kind: "path", chooses: "folder", label: "Volledig pad van de map", help: "Zet hierin elk project in een eigen map." }],
            },
            {
                title: "Tests",
                explanation: "Als de agent code heeft gewijzigd, draait Local-LLM vanzelf de tests van dat project. Falen er tests, dan herstelt de agent zijn wijziging.",
                fields: [
                    {
                        name: "testCommands",
                        kind: "projects",
                        label: "Testcommando’s",
                        valueLabel: "Testcommando",
                        valueExample: "Zoals npm test",
                        missingValue: "Vul een testcommando in voor {project}, zoals npm test, of verwijder het project.",
                        help: "De projectmap is de naam van de map in je projectenmap. Een project dat hier niet staat, wordt niet getest.",
                    },
                ],
            },
            {
                title: "Je codeerregels",
                explanation: "Regels waar de agent zich aan houdt. Heb je geen eigen regels, laat dit dan leeg.",
                fields: [
                    {
                        name: "rulesText",
                        kind: "long-text",
                        label: "Regels voor al je projecten",
                        example: "Bijvoorbeeld:\n- Gebruik duidelijke namen voor variabelen en functies.\n- Schrijf een test bij elke nieuwe functie.\n- Gebruik geen nieuwe pakketten zonder het te vragen.",
                        help: "Zet elke afspraak op een nieuwe regel en houd het kort: de agent krijgt dit bij elke vraag mee. Local-LLM bewaart de regels in {rulesFile}. Kopieer je ze uit een bestand, dan blijft dat bestand zelf zoals het is.",
                    },
                    {
                        name: "rulesFile",
                        kind: "path",
                        label: "Volledig pad van het bestand",
                        optional: true,
                        onlyUnreadableRules: true,
                        chooses: "file",
                        help: "Vul het pad van een ander bestand in. Maak je dit veld leeg, dan kun je na het opslaan nieuwe regels typen.",
                    },
                    {
                        name: "projectRules",
                        kind: "projects",
                        label: "Regels voor één project",
                        valueLabel: "Bestand met regels",
                        valueExample: "Zoals /home/ann/regels.md",
                        valueIsPath: true,
                        missingValue: "Vul het bestand met de regels van {project} in, of verwijder het project.",
                        help: "Deze regels gelden alleen in dat project, en komen bij de regels voor al je projecten. Vul het volledige pad van een tekstbestand in. Het bestand moet buiten je projectenmap staan.",
                    },
                ],
            },
        ],
        moreSections: [
            {
                title: "Programmeertalen",
                explanation: "Dit gaat vanzelf. Node, PHP en Python zitten er altijd in. C, C++, Elixir, Go, Java, Ruby en Rust komen erbij zodra een project ze gebruikt.",
                showsFoundLanguages: true,
                fields: [
                    {
                        name: "languages",
                        kind: "choices",
                        label: "Altijd installeren",
                        choices: LANGUAGE_CHOICES,
                        help: "Alleen nodig voor een taal die Local-LLM niet zelf vindt, zoals Java in een project met Gradle.",
                    },
                    {
                        name: "packages",
                        kind: "lines",
                        label: "Andere talen en programma’s",
                        example: "Bijvoorbeeld:\nghc\nlua5.4",
                        help: "Zet elk pakket van Debian op een nieuwe regel, zoals ghc voor Haskell, lua5.4 voor Lua of r-base-core voor R. Op packages.debian.org zoek je de naam op. Wat daar niet staat, zoals C# of Dart, kan er niet in.",
                    },
                ],
            },
            {
                title: "Container van de agent",
                explanation: "De agent draait in een container: een afgesloten omgeving op je pc.",
                fields: [
                    { name: "timeZone", kind: "time-zone", label: "Tijdzone", help: "Voor de datum en tijd in de container van de agent, zoals Europe/Amsterdam." },
                    { name: "harness.memoryGigabytes", kind: "number", label: "Geheugen van de container, in GB", minimum: 2, maximum: 256, help: "Hoeveel werkgeheugen de agent en zijn commando’s samen mogen gebruiken. Neem minder op een kleine pc en meer voor een groot project. Standaard 8." },
                    { name: "harness.testMinutes", kind: "number", label: "Langste testrun, in minuten", minimum: 1, maximum: 120, help: "Duren de tests van een project langer, dan stopt Local-LLM ze. Standaard 5." },
                ],
            },
        ],
    },
    {
        id: "model",
        title: "Ollama",
        titleForOtherServer: "Modelserver",
        explanation: "Het programma waarin je AI-model draait.",
        sections: [
            {
                title: "Model",
                explanation: "Het AI-model dat de agent gebruikt, en het programma waarin dat model draait: de modelserver.",
                fields: [
                    {
                        name: "profile",
                        kind: "profile",
                        label: "Profiel",
                        help: "Met een profiel wissel je in één keer naar een ander model met eigen instellingen. Wat in het profiel staat, gaat voor op de instellingen op deze pagina. Een profiel maak je in de terminal, bijvoorbeeld: local-llm config set profiles.groot '{\"model\": {\"ollamaBase\": \"qwen3.8:27b\"}}'",
                    },
                    {
                        name: "model.serverKind",
                        kind: "choice",
                        label: "Modelserver",
                        choices: [
                            { value: "ollama", label: "Ollama" },
                            { value: "openai-compatible", label: "Andere server, zoals LM Studio" },
                        ],
                    },
                    { name: "model.port", kind: "number", label: "Poort", minimum: 1, maximum: 65535, help: "Het nummer waarop de modelserver luistert. Ollama gebruikt meestal 11434 en LM Studio 1234." },
                    { name: "model", kind: "model", label: "Model", help: "Dit is dezelfde keuze als op de pagina Modellen. Daar kun je ook een ander model downloaden." },
                    { name: "model.contextTokens", kind: "number", label: "Context, in tokens", minimum: 2048, maximum: null, help: "Hoeveel tekst het model tegelijk kan zien: je vraag, de code en het gesprek. 1000 tokens is ongeveer 750 woorden. Een hoger getal kost meer geheugen op je GPU." },
                    {
                        name: "model.keepAliveMinutes",
                        kind: "number",
                        label: "Geladen houden, in minuten",
                        minimum: 1,
                        maximum: 1440,
                        optional: true,
                        onlyOllama: true,
                        help: "Hoelang het model na je laatste vraag in het geheugen blijft. In die tijd antwoordt het sneller, maar is dat geheugen niet vrij voor andere programma’s. Laat je dit leeg, dan kiest Ollama, meestal 5 minuten.",
                    },
                ],
            },
            {
                title: "Instellingen van Ollama zelf",
                explanation: "Deze gelden voor elk programma dat Ollama gebruikt. Local-LLM leest ze alleen en verandert ze niet.",
                showsOllama: true,
                fields: [],
            },
        ],
        moreSections: [
            {
                title: "Gedrag van het model",
                explanation: "Deze waarden hoef je zelden te veranderen. Laat je een veld leeg, dan geldt de waarde die bij het model hoort.",
                fields: [
                    { name: "model.draftTokens", kind: "number", label: "Vooruit gokken, in tokens", minimum: 0, maximum: 16, optional: true, onlyOllama: true, help: "Hoeveel woorddelen het model alvast raadt en daarna controleert. Dat is sneller, maar kost geheugen op je GPU. 0 zet het uit." },
                    { name: "model.sampling.temperature", kind: "number", label: "Temperatuur", minimum: 0, maximum: 2, decimals: true, optional: true, onlyOllama: true, help: "Hoeveel toeval meespeelt bij het kiezen van woorden, van 0 tot en met 2. Laag is voorspelbaar, hoog geeft meer variatie." },
                    { name: "model.sampling.top_p", kind: "number", label: "Top P", minimum: 0, maximum: 1, decimals: true, optional: true, onlyOllama: true, help: "Laat de minst waarschijnlijke woorden weg, van 0 tot en met 1. Lager laat er meer weg." },
                    { name: "model.sampling.top_k", kind: "number", label: "Top K", minimum: 0, maximum: null, optional: true, onlyOllama: true, help: "Uit hoeveel woorden het model steeds kiest, zoals 20. Lager geeft minder variatie." },
                    { name: "model.sampling.min_p", kind: "number", label: "Min P", minimum: 0, maximum: 1, decimals: true, optional: true, onlyOllama: true, help: "Laat woorden weg die veel minder waarschijnlijk zijn dan het beste woord, van 0 tot en met 1. Hoger laat er meer weg." },
                ],
            },
        ],
    },
    {
        id: "agent",
        title: "OpenCode",
        explanation: "De agent die je vraag uitvoert: hij leest je code, vraagt het model wat hij moet doen en voert dat uit.",
        sections: [
            {
                title: "Hoe lang het model nadenkt",
                explanation: "Nadenken voor het antwoord geeft vaak een beter resultaat, maar je wacht langer. Je kunt het voor elke agent apart kiezen, zoals lang bij plannen en kort bij bouwen.",
                fields: [
                    {
                        name: "model.reasoningEffort",
                        kind: "choice",
                        label: "Voor alle agents",
                        choices: [{ value: NO_CHOICE, label: "Het model kiest" }, ...THINKING_CHOICES],
                        help: "Langer nadenken geeft vaak een beter antwoord, maar je wacht langer. Niet elk model kent elke keuze. Kent het deze niet, dan kiest het zelf.",
                    },
                    agentThinkingField("build", "Bij bouwen"),
                    agentThinkingField("plan", "Bij plannen"),
                    agentThinkingField("explore", "Bij code verkennen"),
                    agentThinkingField("review", "Bij nakijken"),
                ],
            },
            {
                title: "Wat de agent mag en meekrijgt",
                explanation: "Wat de agent niet mag veranderen, en waarmee hij aan je vraag begint.",
                fields: [
                    {
                        name: "protectedFiles",
                        kind: "lines",
                        label: "Bestanden die de agent niet mag veranderen",
                        example: "Bijvoorbeeld:\nLICENSE\n*.sql\nconfig/geheim",
                        help: "Zet elk bestand op een nieuwe regel. Een * staat voor elke naam. Dit geldt in elk project.",
                    },
                    { name: "harness.foundCode", kind: "switch", label: "Zoek passende code bij je eerste vraag", help: "Local-LLM zoekt dan eerst zelf in je project welke code bij je vraag past, en geeft die mee aan de agent. Dit werkt alleen als de context groot genoeg is: standaard vanaf ongeveer 22.000 tokens." },
                ],
            },
        ],
        moreSections: [
            {
                title: "Controle door een aparte agent",
                explanation: "De agent review leest een wijziging na op fouten en op je codeerregels. Hij begint met een leeg gesprek en kan zelf niets wijzigen. Vindt hij iets, dan herstelt de agent build het.",
                fields: [
                    {
                        name: "harness.review.when",
                        kind: "choice",
                        label: "Wanneer controleren",
                        choices: [
                            { value: "agent-decides", label: "De agent beslist zelf" },
                            { value: "always", label: "Altijd na een wijziging" },
                            { value: "never", label: "Nooit vanzelf" },
                        ],
                        help: "Beslist de agent zelf, dan slaat een klein model de controle soms over. Bij Altijd start Local-LLM de controle, na de tests. Je wacht dan langer op het antwoord. Het aantal regels, het aantal controles en de aandachtspunten gelden alleen bij Altijd.",
                    },
                    { name: "harness.review.minimumLines", kind: "number", label: "Controleren vanaf, in regels", minimum: 1, maximum: 10000, help: "Een kleinere wijziging wordt niet meteen gecontroleerd, maar telt mee bij de volgende. Met 10 slaat hij bijvoorbeeld een typefout over. Standaard 1: elke wijziging." },
                    { name: "harness.review.rounds", kind: "number", label: "Meeste controles per vraag", minimum: 1, maximum: 5, help: "Bij 1 vertelt de agent alleen wat er mis is. Bij 2 herstelt hij het ook en volgt er nog een controle. Meer rondes duren langer. Standaard 2." },
                    {
                        name: "harness.review.model",
                        kind: "other-model",
                        label: "Model voor de controle",
                        optional: true,
                        help: "Een ander model maakt andere fouten, en ziet dus soms wat het eerste model mist. Passen niet allebei de modellen tegelijk in het geheugen van je GPU, dan moet Ollama steeds wisselen. Dat duurt per keer enkele seconden tot een minuut.",
                    },
                    {
                        name: "harness.review.instructions",
                        kind: "paragraph",
                        label: "Waar de controle extra op let",
                        optional: true,
                        maximumLength: 4000,
                        example: "Bijvoorbeeld:\n- Staat er een test bij elke nieuwe functie?\n- Komen er geen wachtwoorden in de logs?",
                        help: "Dit komt bij je codeerregels, die de controle altijd al nagaat.",
                    },
                ],
            },
            {
                title: "Hoelang de agent doorgaat",
                explanation: "De agent werkt in stappen, zoals een bestand lezen, code wijzigen of een commando uitvoeren. Dit is het hoogste aantal stappen per vraag, zodat een model dat zich blijft herhalen vanzelf stopt. Stopt de agent te vroeg bij een grote taak, kies dan een hoger getal.",
                fields: [
                    { name: "harness.steps.build", kind: "number", label: "Bouwen", minimum: 1, maximum: 1000, help: "Agent build, die code wijzigt. Standaard 50." },
                    { name: "harness.steps.plan", kind: "number", label: "Plannen", minimum: 1, maximum: 1000, help: "Agent plan, die alleen een plan schrijft. Standaard 30." },
                    { name: "harness.steps.explore", kind: "number", label: "Code verkennen", minimum: 1, maximum: 1000, help: "Agent explore, die code opzoekt voor build en plan. Standaard 30." },
                    { name: "harness.steps.review", kind: "number", label: "Nakijken", minimum: 1, maximum: 1000, help: "Agent review, die een wijziging controleert. Standaard 20." },
                ],
            },
            {
                title: "Hoeveel tekst de agent gebruikt",
                explanation: "Hoeveel tekst de agent tegelijk naar het model stuurt. Te veel tekst maakt een klein model trager en slordiger. Met een groot model en veel context kun je deze getallen verhogen.",
                fields: [
                    { name: "harness.toolOutputLines", kind: "number", label: "Uitvoer per opdracht, in regels", minimum: 50, maximum: 10000, help: "Is de uitvoer van een commando langer, dan ziet de agent maar een deel. Standaard 400." },
                    { name: "harness.toolOutputBytes", kind: "number", label: "Uitvoer per opdracht, in KB", minimum: 4, maximum: 1024, unit: 1024, help: "Dezelfde grens, maar dan in KB. De grens die het eerst is bereikt, telt. Standaard 16." },
                    { name: "harness.outputTokens", kind: "number", label: "Langste antwoord, in tokens", minimum: 256, maximum: null, help: "Hoe lang één antwoord van het model mag zijn. Standaard 16384." },
                    { name: "harness.contextShare", kind: "number", label: "Deel van de context, in procent", minimum: 50, maximum: 95, unit: 0.01, help: "Welk deel van de context de agent gebruikt. De rest is reserve, omdat hij tokens niet precies kan tellen. Standaard 75." },
                    { name: "harness.summarizeAt", kind: "number", label: "Samenvatten vanaf, in procent", minimum: 50, maximum: 90, unit: 0.01, help: "Is het deel van de context hierboven voor zoveel procent vol, dan vat de agent het begin van het gesprek samen. Hoger bewaart meer van het gesprek, lager laat meer ruimte voor een lang antwoord. Standaard 85." },
                ],
            },
        ],
    },
];

export const SECTIONS = GROUPS.flatMap((group) => [...group.sections, ...group.moreSections]);

const SAMPLING_PREFIX = "model.sampling.";

/** @param {{ language: string, file: string }[]} foundLanguages */
export function describeFoundLanguages(foundLanguages) {
    if (foundLanguages.length === 0) {
        return translate("Nu gevonden in je projecten: geen andere talen.");
    }
    const names = foundLanguages.map(({ language, file }) => {
        const choice = LANGUAGE_CHOICES.find((candidate) => candidate.value === language);
        return `${translate(choice.label)} (${file})`;
    });
    return translate("Nu gevonden in je projecten: {languages}.", { languages: names.join(", ") });
}

const ALL_FIELDS = SECTIONS.flatMap((section) => section.fields);

export function findField(name) {
    return ALL_FIELDS.find((field) => field.name === name);
}

function readConfigValue(config, name) {
    let value = config;
    for (const part of name.split(".")) {
        value = value[part];
    }
    return value;
}

function numberToText(value, field) {
    if (value === null || value === undefined) {
        return "";
    }
    // Rounded, because 0.55 / 0.01 gives 55.00000000000001.
    const shownValue = Math.round((value / (field.unit ?? 1)) * 1000) / 1000;
    return languageCode() === "nl" ? String(shownValue).replace(".", ",") : String(shownValue);
}

function textToNumber(text) {
    return Number(text.trim().replace(",", "."));
}

// What the fields hold when the page opens: text for most of them, true or false for a switch, and a
// list for the languages and the projects. rulesText is null when the file with the rules cannot be read.
/** @returns {Record<string, any>} */
export function makeDraft(config, rulesText) {
    /** @type {Record<string, any>} */
    const draft = {};
    for (const field of ALL_FIELDS) {
        if (field.kind === "model") {
            draft[field.name] = config.model.ollamaBase ?? config.model.name;
        } else if (field.kind === "long-text") {
            draft[field.name] = rulesText ?? "";
        } else if (field.kind === "projects") {
            draft[field.name] = Object.entries(readConfigValue(config, field.name)).map(([project, value]) => ({ project, value }));
        } else if (field.kind === "lines") {
            draft[field.name] = readConfigValue(config, field.name).join("\n");
        } else if (field.kind === "number") {
            draft[field.name] = numberToText(readConfigValue(config, field.name), field);
        } else {
            draft[field.name] = readConfigValue(config, field.name) ?? "";
        }
    }
    // The model that up builds for Ollama. Without a base model there is none yet, and model.name is a
    // model that the user downloaded, which up may not replace.
    draft.builtModel = config.model.ollamaBase === null ? "agent" : config.model.name;
    draft.hasUnreadableRules = rulesText === null;
    return structuredClone(draft);
}

// The draft when the user picks this model on the page Modellen. A profile with a model of its own would
// win from it, so that one is turned off.
export function draftWithModel(config, modelName) {
    const draft = { ...makeDraft(config), model: modelName };
    if (config.profile !== null && config.profiles[config.profile].model !== undefined) {
        draft.profile = NO_CHOICE;
    }
    return draft;
}

export function profileChoices(profiles) {
    const names = Object.keys(profiles).sort();
    return [{ value: NO_CHOICE, label: "Geen profiel" }, ...names.map((name) => ({ value: name, label: name }))];
}

export function isShown(field, draft) {
    if (field.onlyUnreadableRules) {
        return draft.hasUnreadableRules;
    }
    return !field.onlyOllama || draft["model.serverKind"] === "ollama";
}

// A section is empty when none of its fields belongs to the chosen server.
export function isSectionShown(section, draft) {
    if (section.showsOllama) {
        return draft["model.serverKind"] === "ollama";
    }
    return section.fields.some((field) => isShown(field, draft));
}

function changedFields(saved, draft) {
    return ALL_FIELDS.filter((field) => {
        return isShown(field, draft) && JSON.stringify(saved[field.name]) !== JSON.stringify(draft[field.name]);
    });
}

export function hasChanges(saved, draft) {
    return changedFields(saved, draft).length > 0;
}

function numberError(field, text) {
    if (text.trim() === "" && field.optional) {
        return null;
    }
    const pattern = field.decimals ? /^[0-9]+([.,][0-9]+)?$/ : /^[0-9]+$/;
    const value = textToNumber(text);
    const isInRange = value >= field.minimum && (field.maximum === null || value <= field.maximum);
    if (pattern.test(text.trim()) && isInRange) {
        return null;
    }
    const kind = field.decimals ? translate("een getal") : translate("een heel getal");
    const orEmpty = field.optional ? translate(", of laat het leeg") : "";
    if (field.maximum === null) {
        return translate("Vul {kind} in van minstens {minimum}{orEmpty}.", { kind, minimum: field.minimum, orEmpty });
    }
    return translate("Vul {kind} in van {minimum} tot en met {maximum}{orEmpty}.", {
        kind,
        minimum: field.minimum,
        maximum: field.maximum,
        orEmpty,
    });
}

// E:\projects as Windows writes it, which WSL and Linux do not know.
function isWindowsPath(path) {
    return /^[A-Za-z]:/.test(path);
}

function pathError(field, text, os) {
    const path = text.trim();
    if (path === "") {
        return field.optional ? null : translate("Vul de map in waarin je projecten staan.");
    }
    if (os === "win32") {
        return /^[A-Za-z]:[\\/]/.test(path) ? null : translate("Schrijf het volledige pad, zoals E:\\projecten.");
    }
    if (isWindowsPath(path)) {
        return translate("Dit is een Windows-pad. In WSL schrijf je E:\\projecten als /mnt/e/projecten.");
    }
    return path.startsWith("/") ? null : translate("Schrijf het volledige pad, dat begint met een /.");
}

function timeZoneError(name) {
    try {
        new Intl.DateTimeFormat("en", { timeZone: name });
        return null;
    } catch {
        return translate("Deze tijdzone bestaat niet. Schrijf hem zoals Europe/Amsterdam.");
    }
}

function projectsError(field, rows, os) {
    const projects = new Set();
    for (const row of rows) {
        const project = row.project.trim();
        if (project === "") {
            return translate("Vul bij elk project de map in.");
        }
        const hasWrongName = project.split("/").some((name) => name === "" || name === "." || name === "..");
        if (hasWrongName || project.includes("\\")) {
            return translate("Schrijf alleen de map binnen je projectenmap, zoals webshop, in plaats van {project}.", { project });
        }
        if (projects.has(project)) {
            return translate("Het project {project} staat er twee keer.", { project });
        }
        projects.add(project);
        if (row.value.trim() === "") {
            return translate(field.missingValue, { project });
        }
        const wrongPath = field.valueIsPath ? pathError(field, row.value, os) : null;
        if (wrongPath !== null) {
            return wrongPath;
        }
    }
    return null;
}

function fieldError(field, value, os) {
    if (field.kind === "number") {
        return numberError(field, value);
    }
    if (field.kind === "path") {
        return pathError(field, value, os);
    }
    if (field.kind === "time-zone") {
        return timeZoneError(value.trim());
    }
    if (field.kind === "projects") {
        return projectsError(field, value, os);
    }
    if (field.kind === "long-text" && value.length > MAXIMUM_RULES_LENGTH) {
        return translate("Dit is te lang. Houd het onder de {maximum} tekens.", { maximum: MAXIMUM_RULES_LENGTH });
    }
    if (field.kind === "paragraph" && value.trim().length > field.maximumLength) {
        return translate("Dit is te lang. Houd het onder de {maximum} tekens.", { maximum: field.maximumLength });
    }
    if (field.kind === "model" && value.trim() === "") {
        return translate("Vul de naam van het model in.");
    }
    return null;
}

// The error of each changed field, by its name. A value that is saved already is not checked: an
// old one may be right for the server and still not fit the pattern here.
export function findErrors(saved, draft, os) {
    /** @type {Record<string, string>} */
    const errors = {};
    for (const field of changedFields(saved, draft)) {
        const error = fieldError(field, draft[field.name], os);
        if (error !== null) {
            errors[field.name] = error;
        }
    }
    return errors;
}

function fieldValue(field, value) {
    if (field.kind === "number") {
        if (value.trim() === "") {
            return null;
        }
        const number = textToNumber(value);
        // 55 percent is 0.55, not 0.55000000000001.
        return field.unit === undefined ? number : Math.round(number * field.unit * 1000) / 1000;
    }
    if (field.kind === "projects") {
        return Object.fromEntries(value.map((row) => [row.project.trim(), row.value.trim()]));
    }
    if (field.kind === "lines") {
        return value.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    }
    if (typeof value === "string") {
        return value.trim() === "" ? null : value.trim();
    }
    return value;
}

// For Ollama, up builds a model from the chosen one. Another server uses the chosen model itself.
function modelChanges(draft) {
    const name = draft.model.trim();
    if (draft["model.serverKind"] === "ollama") {
        return [
            { field: "model.name", value: draft.builtModel },
            { field: "model.ollamaBase", value: name },
        ];
    }
    return [
        { field: "model.name", value: name },
        { field: "model.ollamaBase", value: null },
    ];
}

// The sampling values go together: a value that is left empty must leave the config, not become null.
function samplingValue(draft) {
    const sampling = {};
    for (const field of ALL_FIELDS) {
        if (field.name.startsWith(SAMPLING_PREFIX) && draft[field.name].trim() !== "") {
            sampling[field.name.slice(SAMPLING_PREFIX.length)] = fieldValue(field, draft[field.name]);
        }
    }
    return sampling;
}

// What the server must save in the config: only the fields that changed. The rules are in a file of
// their own.
export function findChanges(saved, draft) {
    const changes = [];
    const changed = changedFields(saved, draft);
    for (const field of changed) {
        if (field.kind !== "model" && field.kind !== "long-text" && !field.name.startsWith(SAMPLING_PREFIX)) {
            changes.push({ field: field.name, value: fieldValue(field, draft[field.name]) });
        }
    }
    if (changed.some((field) => field.kind === "model" || field.name === "model.serverKind")) {
        changes.push(...modelChanges(draft));
    }
    if (changed.some((field) => field.name.startsWith(SAMPLING_PREFIX))) {
        changes.push({ field: "model.sampling", value: samplingValue(draft) });
    }
    return changes;
}

// The field on the page that an error of the server belongs to, or null.
export function fieldOfServerError(name) {
    if (name === "model.name" || name === "model.ollamaBase") {
        return "model";
    }
    if (name !== null && findField(name) !== undefined) {
        return name;
    }
    return null;
}
