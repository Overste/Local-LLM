// Has the review agent check a change when build is done with it. The review agent starts in a
// session of its own, so it does not see how build reasoned, and it can only read. A local model often
// skips a review that its instructions ask for, so the plugin check-after-change.ts calls this.
//
// The settings come from harness.review in the config.

import type { Plugin } from "@opencode/plugin";
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";

// The request only tells the review agent what the change is for. A long one would fill a small context.
const maximumRequestCharacters = 2000;

export interface ReviewSettings {
    // A smaller change is not reviewed on its own. It counts along with the next change.
    minimumLines: number;
    // The most reviews for one message of the user. After the last one build only reports.
    rounds: number;
    // What the review agent must look at, next to the coding rules and bugs.
    instructions: string | null;
}

interface SessionState {
    request: string;
    changedPaths: Set<string>;
    changedLines: number;
    reviews: number;
    // The session of the review agent while it works.
    runningReviewID: string | null;
    isStopped: boolean;
}

const stateBySession = new Map<string, SessionState>();

function sessionState(sessionID: string): SessionState {
    let state = stateBySession.get(sessionID);
    if (state === undefined) {
        state = { request: "", changedPaths: new Set(), changedLines: 0, reviews: 0, runningReviewID: null, isStopped: false };
        stateBySession.set(sessionID, state);
    }
    return state;
}

export function startReviewRounds(sessionID: string, request: string): void {
    const state = sessionState(sessionID);
    state.request = request;
    state.reviews = 0;
}

export function noteUnreviewedChange(sessionID: string, changedPaths: string[], changedLines: number): void {
    const state = sessionState(sessionID);
    state.changedLines += changedLines;
    for (const changedPath of changedPaths) {
        state.changedPaths.add(changedPath);
    }
}

function findRepository(filePath: string): string | null {
    let folder = dirname(filePath);
    while (!existsSync(join(folder, ".git"))) {
        const parent = dirname(folder);
        if (parent === folder) {
            return null;
        }
        folder = parent;
    }
    return folder;
}

// OpenCode may run in the projects folder itself. git finds no repository there, so the review agent
// must name the folder of the project in its shell calls.
function howToSeeTheChange(directory: string, changedPaths: string[]): string {
    const repositories = new Set<string>();
    let hasFileOutsideRepository = false;
    for (const changedPath of changedPaths) {
        const repository = findRepository(changedPath);
        if (repository === null) {
            hasFileOutsideRepository = true;
        } else {
            repositories.add(repository);
        }
    }

    const lines: string[] = [];
    for (const repository of repositories) {
        if (repository.startsWith(`${directory}/`)) {
            lines.push(`Run git status and git diff HEAD with workdir ${repository}.`);
        }
    }
    if (hasFileOutsideRepository) {
        lines.push("Some of these files are in no git repository, so git diff does not show them: read them in full.");
    }
    return lines.join("\n");
}

function reviewRequest(directory: string, state: SessionState, settings: ReviewSettings): string {
    const changedPaths = [...state.changedPaths];
    const files = changedPaths.map((changedPath) => `- ${relative(directory, changedPath)}`).join("\n");
    const parts = [
        `Another agent changed these files. Review its uncommitted changes in them, and leave other changes out:\n${files}`,
        howToSeeTheChange(directory, changedPaths),
    ];
    if (state.request !== "") {
        parts.push(`The user asked that agent for this. Do not carry it out yourself:\n${state.request.slice(0, maximumRequestCharacters)}`);
    }
    if (settings.instructions !== null) {
        parts.push(`The user wants you to check this as well:\n${settings.instructions}`);
    }
    return parts.filter((part) => part !== "").join("\n\n");
}

type ReviewResult = "clean" | "problems" | "unfinished";

// The instructions of the review agent ask for "No problems found." when there are none, and for a
// line such as "src/pump.php:12 - problem - fix" for each problem.
function resultOfReview(answer: string): ReviewResult {
    if (answer.trim() === "") {
        return "unfinished";
    }
    const saysNoProblems = /^\W*no problems found\W*$/im.test(answer);
    const namesProblem = /^\W*\S+:\d+/m.test(answer);
    if (saysNoProblems && !namesProblem) {
        return "clean";
    }
    return "problems";
}

function messageForBuild(result: ReviewResult, answer: string, isLastReview: boolean): string {
    if (result === "clean") {
        return "The review of your change is done and found no problems. Do not change anything more. Tell the user so in one sentence.";
    }
    if (result === "unfinished") {
        return "The review of your change stopped without a result. Do not start another one. Tell the user in one sentence that the change is not reviewed.";
    }
    const problems = `Another agent reviewed your change and found problems:\n${answer.trim()}`;
    if (isLastReview) {
        return `${problems}\n\nDo not change anything more. Tell the user which problems the review found, each with its file and line.`;
    }
    return (
        `${problems}\n\nCheck each one in the code. Repair the real ones with the smallest ` +
        "edit, and leave the others. The review then runs again by itself: do not start it yourself. At the end, tell the " +
        "user in a few sentences what you repaired and what you left."
    );
}

// When you stop build during a review, OpenCode does not stop the review agent, which would keep your
// GPU busy.
export async function stopReview(ctx: Plugin.Context, sessionID: string): Promise<void> {
    const state = sessionState(sessionID);
    if (state.runningReviewID === null) {
        return;
    }
    state.isStopped = true;
    await ctx.session.interrupt({ sessionID: state.runningReviewID });
}

async function lastAnswer(ctx: Plugin.Context, sessionID: string): Promise<string> {
    const messages = await ctx.session.context({ sessionID });
    const answers = messages.filter((message) => message.type === "assistant");
    const answer = answers[answers.length - 1];
    if (answer === undefined || answer.error !== undefined) {
        return "";
    }
    const texts: string[] = [];
    for (const part of answer.content) {
        if (part.type === "text") {
            texts.push(part.text);
        }
    }
    return texts.join("\n");
}

export async function reviewChange(ctx: Plugin.Context, settings: ReviewSettings, sessionID: string): Promise<void> {
    const state = sessionState(sessionID);
    if (state.changedPaths.size === 0 || state.reviews >= settings.rounds) {
        return;
    }
    // A repair after a review is checked again, however small it is.
    if (state.reviews === 0 && state.changedLines < settings.minimumLines) {
        return;
    }
    const request = reviewRequest(ctx.location.directory, state, settings);
    state.reviews += 1;

    // Not a child session of build: OpenCode would send build a message when the review ends, also
    // when you stopped it, and build would start working again.
    const review = await ctx.session.create({
        location: { directory: ctx.location.directory },
        agent: "review",
        title: "Review of the change",
        // Nobody would see its question, and it would wait for an answer.
        permissions: [{ action: "question", resource: "*", effect: "deny" }],
    });
    state.runningReviewID = review.id;
    state.isStopped = false;
    let answer = "";
    try {
        await ctx.session.prompt({ sessionID: review.id, text: request });
        await ctx.session.wait({ sessionID: review.id });
        answer = await lastAnswer(ctx, review.id);
    } finally {
        state.runningReviewID = null;
        // It would stand between your own sessions.
        await ctx.session.remove({ sessionID: review.id });
    }
    // The change then stays unreviewed, and goes along with the next review.
    if (state.isStopped) {
        return;
    }
    state.changedPaths.clear();
    state.changedLines = 0;

    const result = resultOfReview(answer);
    const descriptions = {
        clean: "Review: no problems found",
        problems: "Review: problems found",
        unfinished: "Review: stopped without a result",
    };
    await ctx.session.synthetic({
        sessionID,
        text: messageForBuild(result, answer, state.reviews >= settings.rounds),
        description: descriptions[result],
    });
}
