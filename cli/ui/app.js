// First: it chooses the language before the other files make anything.
import "./language-page.js";
import "./theme.js";
import { element, makeButton, makeElement, setText } from "./elements.js";
import { callServer, hasToken, ServerError } from "./server.js";
import { openHelp } from "./help-page.js";
import { refreshBuilds } from "./docker-page.js";
import { formatTime, translate } from "./language.js";
import { hideInstall, showInstall } from "./install-form.js";
import { installSteps } from "./install-text.js";
import { isDownloading, refreshModels } from "./models-page.js";
import { openOtherComputer } from "./other-computer-page.js";
import { openSettings } from "./settings-page.js";
import { canInstall, describeAgent, describeCheck, describeSituation, describeStopQuestion } from "./situation.js";
import { refreshSystem } from "./system-page.js";
import { groupChecks, stepText } from "./texts.js";

const JOB_POLL_MS = 1000;
const STATUS_POLL_MS = 5000;
// The server stops when nobody uses the page. So the page stops asking when nobody looks at it.
const LOOKED_AWAY_AFTER_MS = 10 * 60_000;

const CHECK_RESULTS = {
    pass: { label: "Goed:", className: "good" },
    skip: { label: "Overgeslagen:", className: "skipped" },
    fail: { label: "Fout:", className: "bad" },
};

let status = null;
let job = null;
let lastCheck = null;
let asksToStop = false;
let isRefreshing = false;
let lastStatusAt = 0;
let lastUsedAt = Date.now();
let hasEnded = false;

// A long path then breaks onto the next line behind a slash, not in the middle of a name.
function showPath(id, path) {
    if (element(id).textContent === path) {
        return;
    }
    element(id).replaceChildren();
    for (const part of path.split(/(?<=[\\/])/)) {
        element(id).append(part, document.createElement("wbr"));
    }
}

function jobRuns() {
    return job !== null && job.finishedAt === null;
}

function showActions(actions) {
    const labels = actions.map((action) => action.label).join();
    const container = element("actions");
    // New buttons would take the keyboard focus away from the old ones.
    if (container.dataset.labels === labels) {
        return;
    }
    container.dataset.labels = labels;
    container.replaceChildren();
    for (const action of actions) {
        container.append(makeButton(action.main ? "button main" : "button", translate(action.label), () => runAction(action.name)));
    }
}

function showProblem(situation) {
    element("problem").hidden = situation.steps.length === 0;
    element("problem-steps").replaceChildren(...situation.steps.map((step) => makeElement("li", "", step)));
    setText("problem-detail", situation.detail);
    element("problem-detail").hidden = situation.detail === "";
}

function showProgress() {
    element("progress").hidden = !jobRuns();
    if (!jobRuns()) {
        return;
    }
    const items = [];
    const isCheck = job.name === "quick-check" || job.name === "full-check";
    if (job.name === "setup") {
        installSteps(job).forEach((step, index, steps) => {
            const isLast = index === steps.length - 1;
            const item = makeElement("li", isLast ? "current" : "", step.text);
            item.append(makeElement("span", isLast ? "" : "good", isLast ? step.progress : translate("Klaar")));
            items.push(item);
        });
    } else if (isCheck) {
        const item = makeElement("li", "current", translate("{count} punten gecontroleerd", { count: job.checks.length }));
        item.append(makeElement("span", "", translate("Bezig…")));
        items.push(item);
    } else {
        job.steps.forEach((step, index) => {
            const isLast = index === job.steps.length - 1;
            const item = makeElement("li", isLast ? "current" : "", stepText(step));
            item.append(makeElement("span", isLast ? "" : "good", isLast ? translate("Bezig…") : translate("Klaar")));
            items.push(item);
        });
    }
    if (items.length === 0) {
        items.push(makeElement("li", "current", translate("Even voorbereiden…")));
    }
    element("progress-steps").replaceChildren(...items);
}

function showRoute() {
    element("route").hidden = status.config.state !== "right";
    if (status.config.state !== "right") {
        return;
    }
    const agent = describeAgent(status);
    const dockerRuns = status.docker.state === "running";
    const model = status.model;

    showPath("projects-dir", status.projectsDir);
    element("docker").classList.toggle("down", !dockerRuns);
    setText("docker-status", dockerRuns ? translate("Docker draait") : translate("Docker staat uit"));
    setText("agent-status", agent.status);
    setText("agent-detail", agent.detail);
    document.querySelector(".agent").classList.toggle("ready", agent.ready);
    element("projects-link").classList.toggle("connected", agent.ready);

    const isBroken = status.docker.servicesRunning && !model.answers;
    element("model-link").classList.toggle("connected", agent.ready);
    element("model-link").classList.toggle("broken", isBroken);
    setText("model-link-text", agent.ready ? translate("enige weg naar buiten") : translate("geen verbinding"));
    setText("model-status", model.answers ? translate("Geeft antwoord") : translate("Niet bereikbaar"));
    element("model-status").classList.toggle("good", model.answers);
    element("model-status").classList.toggle("bad", !model.answers);
    setText("model-name", model.name);
    const serverName = model.serverKind === "ollama" ? "Ollama" : translate("Andere server");
    setText("model-detail", translate("{server}, poort {port}", { server: serverName, port: new URL(model.url).port }));
}

function showCheckDetails() {
    element("check-details").hidden = lastCheck === null;
    if (lastCheck === null) {
        delete element("check-groups").dataset.check;
        return;
    }
    // Only a new check fills the list again.
    if (element("check-groups").dataset.check === lastCheck.finishedAt) {
        return;
    }
    element("check-groups").dataset.check = lastCheck.finishedAt;
    element("check-details").open = lastCheck.checks.some((check) => check.result === "fail");

    const columns = [];
    for (const group of groupChecks(lastCheck.checks)) {
        const list = document.createElement("ul");
        for (const check of group.checks) {
            const result = CHECK_RESULTS[check.result];
            const item = document.createElement("li");
            item.append(makeElement("span", `strong ${result.className}`, translate(result.label)), ` ${check.text}`);
            if (check.result === "fail") {
                item.append(makeElement("span", "mono bad", check.detail));
            }
            list.append(item);
        }
        const column = document.createElement("div");
        column.append(makeElement("h3", "", group.title), list);
        columns.push(column);
    }
    element("check-groups").replaceChildren(...columns);
}

function showCheck() {
    element("check").hidden = status.config.state !== "right";
    const time = lastCheck === null ? "" : formatTime(new Date(lastCheck.finishedAt));
    const summary = describeCheck(lastCheck, time);
    setText("check-summary", summary.text);
    element("check-summary").className = summary.kind;
    const canCheck = !jobRuns() && status.docker.servicesRunning && status.model !== null && status.model.answers;
    element("quick-check").disabled = !canCheck;
    element("full-check").disabled = !canCheck;
    showCheckDetails();
}

function show() {
    const situation = describeSituation(status, job, lastCheck);
    setText("version", status.toolVersion);
    setText("headline", situation.headline);
    setText("explanation", situation.explanation);
    showActions(situation.actions);
    element("confirm-stop").hidden = !asksToStop || jobRuns();
    setText("confirm-stop-text", describeStopQuestion(status.docker.sessions));
    showProblem(situation);
    showProgress();
    if (canInstall(status, job)) {
        void showInstall(() => refresh());
    } else {
        hideInstall();
    }
    showRoute();
    showCheck();
    const waitsForRestart = status.changedSinceLastUp && status.docker.anyServiceRunning && !jobRuns();
    element("rebuild").disabled = jobRuns() || status.config.state !== "right" || status.docker.state !== "running";
    element("restart").hidden = !waitsForRestart;
    element("models-restart-bar").hidden = !waitsForRestart;
}

// Each page, by the part of the address behind the #. So the back button works.
const PAGES = [
    { hash: "", id: "status" },
    { hash: "#modellen", id: "models" },
    { hash: "#instellingen", id: "settings" },
    { hash: "#systeem", id: "system" },
    { hash: "#hulp", id: "help" },
    { hash: "#andere-pc", id: "other-computer", tab: "settings" },
];

function openPageId() {
    if (hasEnded) {
        return "status";
    }
    const page = PAGES.find((candidate) => candidate.hash === location.hash);
    return page === undefined ? "status" : page.id;
}

function showPage() {
    const openId = openPageId();
    for (const page of PAGES) {
        element(`${page.id}-page`).hidden = page.id !== openId;
    }
    // A page without a tab of its own names the tab that it belongs to.
    const openPage = PAGES.find((page) => page.id === openId);
    for (const page of PAGES.filter((candidate) => candidate.tab === undefined)) {
        element(`${page.id}-tab`).ariaCurrent = page.id === (openPage.tab ?? openPage.id) ? "page" : "false";
    }
    if (openId === "settings") {
        void openSettings();
    }
    if (openId === "models") {
        void refreshModels();
    }
    if (openId === "system") {
        void refreshSystem();
        void refreshBuilds();
    }
    if (openId === "other-computer") {
        void openOtherComputer(async () => {
            location.hash = "";
            await refresh();
        });
    }
    if (openId === "help") {
        void openHelp();
    }
}

function showEnd(headline, explanation) {
    hasEnded = true;
    setText("headline", headline);
    setText("explanation", explanation);
    element("actions").replaceChildren();
    for (const id of ["confirm-stop", "problem", "progress", "install", "route", "check"]) {
        element(id).hidden = true;
    }
    showPage();
}

async function refresh() {
    if (isRefreshing || hasEnded) {
        return;
    }
    isRefreshing = true;
    try {
        const wasRunning = jobRuns();
        const answer = await callServer("/api/job");
        job = answer.job;
        lastCheck = answer.lastCheck;
        const statusIsOld = Date.now() - lastStatusAt >= STATUS_POLL_MS;
        if (status === null || statusIsOld || (wasRunning && !jobRuns())) {
            status = await callServer("/api/status");
            lastStatusAt = Date.now();
            if (openPageId() === "models" && !isDownloading()) {
                await refreshModels();
            }
            if (openPageId() === "system") {
                await refreshSystem();
            }
        }
        show();
    } catch (error) {
        console.error(error);
        if (error instanceof ServerError && error.status === 401) {
            showEnd(translate("Deze link werkt niet meer"), translate("Typ local-llm ui in de terminal en open de link die je dan krijgt."));
        } else if (error instanceof TypeError) {
            // fetch throws a TypeError when nothing answers.
            showEnd(
                translate("Deze pagina is gestopt"),
                translate("Local-LLM zelf draait gewoon door. Typ local-llm ui in de terminal om de pagina weer te openen."),
            );
        } else {
            setText("headline", translate("Er ging iets mis op deze pagina"));
            setText("explanation", error.message);
        }
    } finally {
        isRefreshing = false;
    }
}

async function startJob(name) {
    asksToStop = false;
    try {
        await callServer("/api/job", { name });
    } catch (error) {
        // 409: another tab started a job just before. The next look shows it.
        console.error(error);
    }
    await refresh();
}

async function runAction(name) {
    if (name === "look-again") {
        lastStatusAt = 0;
        await refresh();
        return;
    }
    if (name === "stop") {
        asksToStop = true;
        show();
        element("stop-now").focus();
        return;
    }
    await startJob(name);
}

function isWatched() {
    return !document.hidden && Date.now() - lastUsedAt < LOOKED_AWAY_AFTER_MS;
}

function markUsed() {
    const wasWatched = isWatched();
    lastUsedAt = Date.now();
    if (!wasWatched) {
        void refresh();
    }
}

async function keepLooking() {
    if (isWatched() || jobRuns()) {
        if (jobRuns() || Date.now() - lastStatusAt >= STATUS_POLL_MS) {
            await refresh();
        }
        // The progress of a download moves each second.
        if (openPageId() === "models" && isDownloading()) {
            await refreshModels();
        }
    }
    if (!hasEnded) {
        setTimeout(keepLooking, JOB_POLL_MS);
    }
}

element("stop-now").addEventListener("click", () => startJob("stop"));
element("cancel-stop").addEventListener("click", () => {
    asksToStop = false;
    show();
});
for (const id of ["restart", "models-restart"]) {
    element(id).addEventListener("click", () => {
        location.hash = "";
        void startJob("start");
    });
}
element("rebuild").addEventListener("click", () => {
    // The status page shows the progress.
    location.hash = "";
    void startJob("rebuild");
});
window.addEventListener("hashchange", showPage);
element("quick-check").addEventListener("click", () => startJob("quick-check"));
element("full-check").addEventListener("click", () => startJob("full-check"));
for (const eventName of ["pointermove", "keydown", "scroll", "focus"]) {
    window.addEventListener(eventName, markUsed, { passive: true });
}
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        markUsed();
    }
});

showPage();
if (!hasToken()) {
    showEnd(
        translate("Open deze pagina met de link uit de terminal"),
        translate("Typ local-llm ui in de terminal. De link die je dan krijgt, geeft toegang."),
    );
} else {
    void keepLooking();
}
