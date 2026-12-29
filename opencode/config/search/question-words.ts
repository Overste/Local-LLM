// Words of a question that say nothing about which file it is about.
const QUESTION_STOP_WORDS = new Set([
    "about", "after", "allowed", "and", "any", "are", "before", "can", "class", "code", "could", "decide", "decides",
    "does", "file", "files", "for", "from", "give", "has", "have", "how", "into", "its", "made", "make", "many",
    "may", "method", "much", "must", "new", "not", "old", "one", "should", "that", "the", "their", "there",
    "this", "what", "when", "where", "which", "who", "why", "with", "would",
]);

// The words of a question that can be part of a file name, in lower case: "Which customers may
// edit a project?" gives customer, edit and project.
export function questionWords(question: string): string[] {
    const words: string[] = [];
    for (const rawWord of question.toLowerCase().split(/[^a-z0-9]+/)) {
        let word = rawWord;
        if (word.length < 3 || QUESTION_STOP_WORDS.has(word)) {
            continue;
        }
        // customers -> customer, invoices -> invoice; "address" keeps its s.
        if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) {
            word = word.slice(0, -1);
        }
        if (!words.includes(word)) {
            words.push(word);
        }
    }
    return words;
}
