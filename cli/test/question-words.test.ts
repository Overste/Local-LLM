import { expect, test } from "bun:test";
import { questionWords } from "../../opencode/config/search/question-words.ts";

test("questionWords keeps the words that say what a question is about, without plural s", () => {
    expect(questionWords("Which VAT rate is charged to customers in Germany?")).toEqual(["vat", "rate", "charged", "customer", "germany"]);
    expect(questionWords("Who is allowed to edit a project's address?")).toEqual(["edit", "project", "address"]);
});
