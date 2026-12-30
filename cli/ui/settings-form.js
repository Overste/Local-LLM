// The fields of the settings page, and what to send to the server when they change. It touches no
// element of the page, so the tests can call it. The server checks every value again.

const NO_CHOICE = "";

const THINKING_CHOICES = [
    { value: "none", label: "Niet" },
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
        help: `Alleen voor agent ${agent}.`,
    };
}

// Each field has the name that it has in the config, except "model", which is model.ollamaBase for
// Ollama and model.name for another server.
export const SECTIONS = [
    {
        title: "Projectenmap",
        explanation: "De enige map die de agent mag lezen en veranderen.",
        fields: [{ name: "projectsDir", kind: "path", label: "Volledig pad" }],
    },
    {
        title: "Model",
        explanation: "Het model draait op je eigen modelserver.",
        fields: [
            {
                name: "model.serverKind",
                kind: "choice",
                label: "Modelserver",
                choices: [
                    { value: "ollama", label: "Ollama" },
                    { value: "openai-compatible", label: "Andere server, zoals LM Studio" },
                ],
            },
            { name: "model.port", kind: "number", label: "Poort", minimum: 1, maximum: 65535, help: "Ollama gebruikt meestal 11434." },
            { name: "model", kind: "model", label: "Model" },
            { name: "model.contextTokens", kind: "number", label: "Context, in tokens", minimum: 2048, maximum: null, help: "Hoeveel tekst het model tegelijk kan zien. Meer kost geheugen op je GPU." },
            {
                name: "model.keepAliveMinutes",
                kind: "number",
                label: "Geladen houden, in minuten",
                minimum: 1,
                maximum: 1440,
                optional: true,
                onlyOllama: true,
                help: "Langer betekent minder wachten, maar je GPU blijft bezet. Leeg laten kan ook: dan kiest Ollama.",
            },
        ],
    },
    {
        title: "Tests",
        explanation: "Na een wijziging draait dit commando vanzelf en ziet de agent welke tests falen. Zonder commando wordt een project niet getest.",
        fields: [
            {
                name: "testCommands",
                kind: "projects",
                label: "Testcommando’s",
                valueLabel: "Testcommando",
                missingValue: (project) => `Vul een testcommando in voor ${project}, zoals npm test, of verwijder het project.`,
            },
        ],
    },
];

export const MORE_SECTIONS = [
    {
        title: "Agent",
        explanation: "Wat de agent meekrijgt als je begint.",
        fields: [
            { name: "rulesFile", kind: "path", label: "Bestand met je codeerregels", optional: true, help: "De agent leest dit bij elk project. Leeg laten kan ook." },
            {
                name: "projectRules",
                kind: "projects",
                label: "Codeerregels per project",
                showsLabel: true,
                valueLabel: "Bestand met regels",
                valueIsPath: true,
                missingValue: (project) => `Vul het bestand met de regels van ${project} in, of verwijder het project.`,
                help: "Deze regels komen bij de algemene regels hierboven. Zet het bestand buiten je projectenmap.",
            },
            {
                name: "protectedFiles",
                kind: "lines",
                label: "Bestanden die de agent niet mag veranderen",
                help: "Eén per regel, zoals LICENSE, *.sql of config/geheim. Dit geldt in elk project.",
            },
            { name: "harness.foundCode", kind: "switch", label: "Zoek passende code bij je eerste vraag", help: "De agent begint dan met de juiste bestanden. Dit werkt alleen als de context groot genoeg is." },
            { name: "timeZone", kind: "time-zone", label: "Tijdzone" },
        ],
    },
    {
        title: "Extra talen",
        explanation: "Node, PHP en Python zitten er altijd in. Go, Java, Ruby en Rust komen er vanzelf bij als een project ze gebruikt. Kies hier alleen een taal die er altijd in moet zitten.",
        fields: [
            {
                name: "languages",
                kind: "choices",
                label: "Extra talen",
                choices: [
                    { value: "go", label: "Go" },
                    { value: "java", label: "Java" },
                    { value: "ruby", label: "Ruby" },
                    { value: "rust", label: "Rust" },
                ],
            },
        ],
    },
    {
        title: "Hoelang de agent doorgaat",
        explanation: "Het hoogste aantal stappen per vraag. Dit stopt een model dat in een kringetje blijft werken.",
        fields: [
            { name: "harness.steps.build", kind: "number", label: "Bouwen", minimum: 1, maximum: 1000, help: "Agent build. Standaard 50." },
            { name: "harness.steps.plan", kind: "number", label: "Plannen", minimum: 1, maximum: 1000, help: "Agent plan. Standaard 30." },
            { name: "harness.steps.explore", kind: "number", label: "Code verkennen", minimum: 1, maximum: 1000, help: "Agent explore. Standaard 30." },
            { name: "harness.steps.review", kind: "number", label: "Nakijken", minimum: 1, maximum: 1000, help: "Agent review. Standaard 20." },
        ],
    },
    {
        title: "Gedrag van het model",
        explanation: "Leeg laten betekent: de waarde die bij het model hoort.",
        fields: [
            {
                name: "model.reasoningEffort",
                kind: "choice",
                label: "Nadenken voor het antwoord",
                choices: [{ value: NO_CHOICE, label: "Het model kiest" }, ...THINKING_CHOICES],
                help: "Een model kent niet elke waarde. Kent het deze niet, dan kiest het zelf.",
            },
            agentThinkingField("build", "Nadenken bij bouwen"),
            agentThinkingField("plan", "Nadenken bij plannen"),
            agentThinkingField("explore", "Nadenken bij code verkennen"),
            agentThinkingField("review", "Nadenken bij nakijken"),
            { name: "model.draftTokens", kind: "number", label: "Vooruit gokken, in tokens", minimum: 0, maximum: 16, optional: true, onlyOllama: true, help: "Sneller, maar het kost geheugen. 0 zet het uit." },
            { name: "model.sampling.temperature", kind: "number", label: "Temperatuur", minimum: 0, maximum: 2, decimals: true, optional: true, onlyOllama: true, help: "Van 0 tot en met 2. Lager is voorspelbaarder." },
            { name: "model.sampling.top_p", kind: "number", label: "Top P", minimum: 0, maximum: 1, decimals: true, optional: true, onlyOllama: true, help: "Van 0 tot en met 1. Lager geeft minder variatie." },
            { name: "model.sampling.top_k", kind: "number", label: "Top K", minimum: 0, maximum: null, optional: true, onlyOllama: true, help: "Uit hoeveel woorden het model kiest." },
            { name: "model.sampling.min_p", kind: "number", label: "Min P", minimum: 0, maximum: 1, decimals: true, optional: true, onlyOllama: true, help: "Van 0 tot en met 1. Hoger laat onwaarschijnlijke woorden weg." },
        ],
    },
    {
        title: "Limieten",
        explanation: "Te veel tekst tegelijk maakt het model trager en vergeetachtiger.",
        fields: [
            { name: "harness.toolOutputLines", kind: "number", label: "Uitvoer per opdracht, in regels", minimum: 50, maximum: 10000, help: "Standaard 400." },
            { name: "harness.toolOutputBytes", kind: "number", label: "Uitvoer per opdracht, in KB", minimum: 4, maximum: 1024, unit: 1024, help: "Standaard 16. De laagste van de twee telt." },
            { name: "harness.outputTokens", kind: "number", label: "Langste antwoord, in tokens", minimum: 256, maximum: null, help: "Standaard 16384." },
            { name: "harness.contextShare", kind: "number", label: "Deel van de context, in procent", minimum: 50, maximum: 95, unit: 0.01, help: "Standaard 75. De rest is reserve." },
            { name: "harness.memoryGigabytes", kind: "number", label: "Geheugen van de container, in GB", minimum: 2, maximum: 256, help: "Standaard 8. Minder op een kleine pc, meer voor een groot project." },
            { name: "harness.testMinutes", kind: "number", label: "Langste testrun, in minuten", minimum: 1, maximum: 120, help: "Standaard 5." },
        ],
    },
];

const SAMPLING_PREFIX = "model.sampling.";

const ALL_FIELDS = [...SECTIONS, ...MORE_SECTIONS].flatMap((section) => section.fields);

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
    return String(shownValue).replace(".", ",");
}

function textToNumber(text) {
    return Number(text.trim().replace(",", "."));
}

// What the fields hold when the page opens: text for most of them, true or false for a switch, and a
// list for the languages and the projects.
/** @returns {Record<string, any>} */
export function makeDraft(config) {
    /** @type {Record<string, any>} */
    const draft = {};
    for (const field of ALL_FIELDS) {
        if (field.kind === "model") {
            draft[field.name] = config.model.ollamaBase ?? config.model.name;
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
    return structuredClone(draft);
}

export function isShown(field, draft) {
    return !field.onlyOllama || draft["model.serverKind"] === "ollama";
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
    const kind = field.decimals ? "een getal" : "een heel getal";
    const orEmpty = field.optional ? ", of laat het leeg" : "";
    if (field.maximum === null) {
        return `Vul ${kind} in van minstens ${field.minimum}${orEmpty}.`;
    }
    return `Vul ${kind} in van ${field.minimum} tot en met ${field.maximum}${orEmpty}.`;
}

// E:\projects as Windows writes it, which WSL and Linux do not know.
function isWindowsPath(path) {
    return /^[A-Za-z]:/.test(path);
}

function pathError(field, text, os) {
    const path = text.trim();
    if (path === "") {
        return field.optional ? null : "Vul de map in waarin je projecten staan.";
    }
    if (os === "win32") {
        return /^[A-Za-z]:[\\/]/.test(path) ? null : "Schrijf het volledige pad, zoals E:\\projecten.";
    }
    if (isWindowsPath(path)) {
        return "Dit is een Windows-pad. In WSL schrijf je E:\\projecten als /mnt/e/projecten.";
    }
    return path.startsWith("/") ? null : "Schrijf het volledige pad, dat begint met een /.";
}

function timeZoneError(name) {
    try {
        new Intl.DateTimeFormat("nl-NL", { timeZone: name });
        return null;
    } catch {
        return "Deze tijdzone bestaat niet. Schrijf hem zoals Europe/Amsterdam.";
    }
}

function projectsError(field, rows, os) {
    const projects = new Set();
    for (const row of rows) {
        const project = row.project.trim();
        if (project === "") {
            return "Vul bij elk project de map in.";
        }
        const hasWrongName = project.split("/").some((name) => name === "" || name === "." || name === "..");
        if (hasWrongName || project.includes("\\")) {
            return `Schrijf alleen de map binnen je projectenmap, zoals webshop, in plaats van ${project}.`;
        }
        if (projects.has(project)) {
            return `Het project ${project} staat er twee keer.`;
        }
        projects.add(project);
        if (row.value.trim() === "") {
            return field.missingValue(project);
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
    if (field.kind === "model" && value.trim() === "") {
        return "Vul de naam van het model in.";
    }
    return null;
}

// The Dutch error of each changed field, by its name. A value that is saved already is not checked: an
// old one may be right for the server and still not fit the pattern here.
export function findErrors(saved, draft, os) {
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

// What the server must save: only the fields that changed.
export function findChanges(saved, draft) {
    const changes = [];
    const changed = changedFields(saved, draft);
    for (const field of changed) {
        if (field.kind !== "model" && !field.name.startsWith(SAMPLING_PREFIX)) {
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
