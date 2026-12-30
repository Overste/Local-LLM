// The texts about the settings of Ollama itself. It touches no element of the page, so the tests can
// call it. The defaults are those of https://docs.ollama.com/faq.

import { translate } from "./language.js";

// The words that Ollama reads as "off".
const OFF_VALUES = ["0", "f", "false"];

function describeCache(value) {
    const row = {
        name: "OLLAMA_KV_CACHE_TYPE",
        label: translate("Opslag van de context (KV-cache)"),
        help: translate("Hoe precies Ollama je gesprek en code in het geheugen van je GPU bewaart. Met q8_0 kost dat ongeveer de helft van f16, meestal zonder merkbaar verschil. q4_0 kost een kwart, maar kan slechtere antwoorden geven."),
        value: value ?? translate("f16, de standaard"),
        isGood: true,
        advice: "",
        better: null,
    };
    if (value === null || value === "f16") {
        row.isGood = false;
        row.advice = translate("Advies: q8_0. Dan past er een grotere context of een groter model op je GPU.");
        row.better = "q8_0";
    }
    if (value === "q4_0") {
        row.isGood = false;
        row.advice = translate("Advies: q8_0, tenzij je model dan niet meer op je GPU past.");
        row.better = "q8_0";
    }
    return row;
}

function describeFlashAttention(value) {
    const isOff = value !== null && OFF_VALUES.includes(value.toLowerCase());
    return {
        name: "OLLAMA_FLASH_ATTENTION",
        label: translate("Zuiniger rekenen (flash attention)"),
        help: translate("Hiermee gebruikt een model minder geheugen bij een grote context, met hetzelfde antwoord. Stel je niets in, dan zet Ollama het zelf aan als je GPU het kan."),
        value: value === null ? translate("Ollama kiest") : translate(isOff ? "Uit" : "Aan"),
        isGood: !isOff,
        advice: isOff ? translate("Advies: aan.") : "",
        better: isOff ? "1" : null,
    };
}

function describeParallel(value) {
    const isMoreThanOne = Number(value) > 1;
    return {
        name: "OLLAMA_NUM_PARALLEL",
        label: translate("Verzoeken tegelijk per model"),
        help: translate("Hoeveel vragen een model tegelijk beantwoordt. Elke extra vraag kost nog een keer het geheugen van de hele context. Eén is genoeg als je de agent alleen gebruikt."),
        value: value ?? translate("1, de standaard"),
        isGood: !isMoreThanOne,
        advice: isMoreThanOne ? translate("De context kost nu {count} keer zoveel geheugen. Advies: 1, tenzij je meer agents tegelijk gebruikt.", { count: value }) : "",
        better: isMoreThanOne ? "1" : null,
    };
}

function describeLoadedModels(value) {
    return {
        name: "OLLAMA_MAX_LOADED_MODELS",
        label: translate("Modellen tegelijk in het geheugen"),
        help: translate("Hoeveel modellen Ollama tegelijk geladen houdt, als ze passen. Passen ze niet, dan haalt Ollama eerst een ander model uit het geheugen."),
        value: value ?? translate("3 per GPU, de standaard"),
        isGood: true,
        advice: "",
        better: null,
    };
}

function howToChange(ollama, settings) {
    if (ollama.place === "windows") {
        return {
            note: translate("Zo volg je het advies op: voer dit uit in een terminal van Windows. Sluit Ollama daarna af en start het opnieuw."),
            command: settings.map((setting) => `setx ${setting.name} ${setting.better}`).join("\n"),
        };
    }
    return {
        note: translate("Ollama leest dit alleen als zijn container wordt gemaakt. Wil je het advies opvolgen, maak de container {container} dan opnieuw met deze opties erbij. Gebruik daarbij hetzelfde volume, want daar staan je modellen in.", { container: ollama.containerName }),
        command: settings.map((setting) => `-e ${setting.name}=${setting.better}`).join(" "),
    };
}

// ollama is the answer of /api/ollama. command is empty when there is nothing to change.
export function describeOllama(ollama) {
    if (ollama.place === "elsewhere") {
        return { rows: [], note: translate("Ollama draait op een andere pc. Daar kan Local-LLM de instellingen niet lezen."), command: "" };
    }
    if (ollama.place === "unknown") {
        return { rows: [], note: translate("Local-LLM kan de instellingen van Ollama hier niet lezen. Dat kan alleen als Ollama in een Docker-container of op Windows draait, en nu aan staat."), command: "" };
    }
    const rows = [
        describeCache(ollama.values.OLLAMA_KV_CACHE_TYPE),
        describeFlashAttention(ollama.values.OLLAMA_FLASH_ATTENTION),
        describeParallel(ollama.values.OLLAMA_NUM_PARALLEL),
        describeLoadedModels(ollama.values.OLLAMA_MAX_LOADED_MODELS),
    ];
    const settingsToChange = rows.filter((row) => row.better !== null);
    if (settingsToChange.length === 0) {
        return { rows, note: translate("Dit staat goed. Je hoeft niets te veranderen."), command: "" };
    }
    return { rows, ...howToChange(ollama, settingsToChange) };
}
