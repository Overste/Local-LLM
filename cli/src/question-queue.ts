// The questions of local-llm mcp wait for each other: the GPU answers one at a time.

// The client timeout that local-llm mcp prints for Claude Code. It starts when the client sends the
// question, so the time a question waits in the queue counts in it.
export const CLIENT_TIMEOUT_SECONDS = 300;
// The longest that one question may take in the container.
export const QUESTION_TIME_LIMIT_SECONDS = 240;
// Room to start the container and send the answer before the client gives up.
const START_MARGIN_SECONDS = 30;
// A question with less time than this would rarely get an answer.
const MINIMUM_TIME_LIMIT_SECONDS = 30;

// The client closed its connection, or the server stops, so nobody reads the answer.
export class QuestionAbandonedError extends Error {
    constructor() {
        super("the client no longer waits for the answer");
        this.name = "QuestionAbandonedError";
    }
}

// How long a question may run when it arrived this long ago, or null when too little time is left.
export function questionTimeLimitSeconds(elapsedMs: number): number | null {
    const secondsLeft = Math.floor(CLIENT_TIMEOUT_SECONDS - START_MARGIN_SECONDS - elapsedMs / 1000);
    if (secondsLeft < MINIMUM_TIME_LIMIT_SECONDS) {
        return null;
    }
    return Math.min(secondsLeft, QUESTION_TIME_LIMIT_SECONDS);
}

export class QuestionQueue {
    private lastQuestion: Promise<unknown> = Promise.resolve();
    private unfinishedQuestions = 0;

    run<Result>(signal: AbortSignal, task: () => Promise<Result>): Promise<Result> {
        this.unfinishedQuestions += 1;
        const result = this.lastQuestion.then(() => {
            if (signal.aborted) {
                throw new QuestionAbandonedError();
            }
            return task();
        });
        const finish = () => {
            this.unfinishedQuestions -= 1;
        };
        // The next question waits for this one, also when it fails. The caller gets the failure from result.
        this.lastQuestion = result.then(finish, finish);
        return result;
    }

    isBusy(): boolean {
        return this.unfinishedQuestions > 0;
    }

    async whenIdle(): Promise<void> {
        await this.lastQuestion;
    }
}
