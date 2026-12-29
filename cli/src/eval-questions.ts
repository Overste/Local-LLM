// The questions about existing projects that bin/eval-claude-code.sh and bin/eval-build-agent.sh ask,
// and how their answers are judged and compared.

export interface EvalQuestion {
    // The project the question is about, such as linkding.
    set: string;
    id: string;
    question: string;
    // Regular expressions, matched without regard to case. A right answer holds each of expect and
    // none of reject.
    expect: string[];
    reject: string[];
    // True when the answer needs code of more than one file.
    severalFiles: boolean;
}

// Nothing for a right answer, or else the patterns that decided it. The same check as in
// bin/eval-explore.sh.
export function answerProblem(answer: string, question: Pick<EvalQuestion, "expect" | "reject">): string {
    const problems: string[] = [];
    for (const pattern of question.expect) {
        if (!new RegExp(pattern, "i").test(answer)) {
            problems.push(`missing /${pattern}/`);
        }
    }
    for (const pattern of question.reject) {
        if (new RegExp(pattern, "i").test(answer)) {
            problems.push(`rejected /${pattern}/`);
        }
    }
    return problems.join("; ");
}

// What a result must say to be compared with the results of the other variants.
interface ComparableResult {
    // The project the question is about.
    set: string;
    // The id of a question, or of a task.
    question: string;
    attempt: number;
    variant: string;
}

// The results of the questions that every variant has answered, so that the variants are compared on
// the same questions, also when a run stopped halfway.
export function comparableResults<Result extends ComparableResult>(results: Result[], variants: readonly string[]): Result[] {
    const variantsOfQuestion = new Map<string, Set<string>>();
    const questionKey = (result: Result): string => `${result.set} ${result.question} ${result.attempt}`;
    for (const result of results) {
        const answeredBy = variantsOfQuestion.get(questionKey(result)) ?? new Set<string>();
        answeredBy.add(result.variant);
        variantsOfQuestion.set(questionKey(result), answeredBy);
    }
    return results.filter((result) => variantsOfQuestion.get(questionKey(result))?.size === variants.length);
}

export function sum(numbers: number[]): number {
    let total = 0;
    for (const number of numbers) {
        total += number;
    }
    return total;
}
