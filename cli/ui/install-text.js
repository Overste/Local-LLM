// The texts of the first installation. It touches no element of the page, so the tests can call it.

import { translate } from "./language.js";
import { describeModel } from "./models-text.js";
import { isKnownStep, stepText } from "./texts.js";

// setup prints more than these, such as each answer it took. The page shows only the steps that take time.
function setupStepText(step) {
    if (step.startsWith("downloading")) {
        return translate("Het model downloaden");
    }
    if (step.startsWith("checking whether")) {
        return translate("Kijken of het model in je GPU past");
    }
    if (step.startsWith("saved the settings")) {
        return translate("Je instellingen bewaren");
    }
    if (isKnownStep(step)) {
        return stepText(step);
    }
    return null;
}

// The steps so far, each with how far it is.
export function installSteps(job) {
    const steps = [];
    for (const step of job.steps) {
        const text = setupStepText(step);
        // The GPU check tries several sizes, which is one step for the user.
        if (text !== null && steps.at(-1)?.text !== text) {
            steps.push({ text, progress: translate("Bezig…") });
        }
    }
    if (job.checks.length > 0) {
        steps.push({
            text: translate("Controleren of alles veilig werkt"),
            progress: translate("{count} gedaan", { count: job.checks.length }),
        });
    }
    const lastStep = steps.at(-1);
    if (lastStep !== undefined && job.downloadPercent !== null) {
        lastStep.progress = `${job.downloadPercent}%`;
    }
    return steps;
}

// The models to choose from: first those that are on the computer, then those that can be downloaded.
export function modelChoices(install) {
    const choices = [];
    for (const model of install.installed) {
        let text = translate("Staat al op je pc.");
        if (model.gigabytes !== null) {
            text += ` ${describeModel(model.name, model.gigabytes, install)}`;
        }
        choices.push({ name: model.name, text });
    }
    for (const model of install.suggested) {
        if (!install.installed.some((installed) => installed.name === model.name)) {
            const text = translate("Wordt gedownload.") + ` ${describeModel(model.name, model.downloadGigabytes, install)}`;
            choices.push({ name: model.name, text });
        }
    }
    return choices;
}
