import { expect, test } from "bun:test";
import { questionWords } from "../../opencode/config/search/question-words.ts";
import { listingLines } from "../src/explore-listing.ts";
import type { ListingLine } from "../src/explore-listing.ts";

function filesIn(folder: string, count: number, prefix: string = "File"): string[] {
    const paths: string[] = [];
    for (let index = 1; index <= count; index++) {
        paths.push(`${folder}/${prefix}${String(index).padStart(3, "0")}.php`);
    }
    return paths;
}

function file(path: string): ListingLine {
    return { kind: "file", path };
}

test("a project that fits gets each file on a line", () => {
    const paths = ["composer.json", "src/Kernel.php", "src/Service/VatCalculator.php"];
    expect(listingLines(paths, "Which VAT rate applies?", 10)).toEqual(paths.map(file));
});

test("the folder with the most files of its own is folded first, not the folder above it", () => {
    const paths = [
        "composer.json",
        ...filesIn("migrations", 30, "Version"),
        "src/Security/ProjectVoter.php",
        ...filesIn("src/Entity", 4),
    ];
    expect(listingLines(paths, "q", 10)).toEqual([
        file("composer.json"),
        { kind: "folder", path: "migrations/", fileCount: 30, folderCount: 0 },
        file("src/Security/ProjectVoter.php"),
        ...filesIn("src/Entity", 4).map(file),
    ]);
});

test("a folder of many small folders is folded as a whole", () => {
    const paths = ["src/Kernel.php"];
    for (let index = 1; index <= 8; index++) {
        paths.push(`templates/page${index}/index.html.twig`, `templates/page${index}/show.html.twig`);
    }
    expect(listingLines(paths, "q", 5)).toEqual([
        file("src/Kernel.php"),
        { kind: "folder", path: "templates/", fileCount: 16, folderCount: 8 },
    ]);
});

test("a folded folder is followed by its files whose names fit the question", () => {
    const paths = [...filesIn("src/Entity", 20), "src/Entity/Customer.php", "src/Entity/Archive/ArchivedCustomer.php"];
    expect(listingLines(paths, "Which table holds the customers?", 5)).toEqual([
        { kind: "folder", path: "src/Entity/", fileCount: 22, folderCount: 1 },
        file("src/Entity/Customer.php"),
        file("src/Entity/Archive/ArchivedCustomer.php"),
    ]);
});

test("the same files and question always give the same lines", () => {
    const paths = [...filesIn("a", 50), ...filesIn("b", 50), ...filesIn("c", 50)];
    expect(listingLines(paths, "q", 60)).toEqual(listingLines(paths, "q", 60));
});

test("questionWords keeps the words a file name can hold, without plural s", () => {
    expect(questionWords("Which VAT rate is charged to customers in Germany?")).toEqual([
        "vat", "rate", "charged", "customer", "germany",
    ]);
    expect(questionWords("Who is allowed to edit a project's address?")).toEqual(["edit", "project", "address"]);
});
