// Finds the piece of code around a line: the function, class or config section that holds it.
// It looks at the indentation only, so it works for every language that people indent, without a
// parser for each one.

// The first and last line of a piece of a file, counted from 0. Both lines belong to it.
export interface LineRange {
    first: number;
    last: number;
}

// A file split into lines, with what the search for blocks needs of each line.
export interface IndentedLines {
    texts: string[];
    // The width of the white space before the text, or null for an empty line.
    indents: (number | null)[];
}

// A block is a line with the deeper indented lines below it, such as a function with its body.
interface Block {
    // From the comments and annotations above the header to the end of the body.
    range: LineRange;
    // The line that opens the block, such as "def refund(order):".
    header: number;
}

const TAB_WIDTH = 4;

// Around a line in a block that is too long to show whole, this many lines on each side.
const LINES_AROUND = 10;

// The most lines shown of the header of a block that is too long to show whole, with the
// annotations right above it.
const MAXIMUM_HEADER_LINES = 3;

// The end of a block, such as "}", or its continuation, such as "} else {" or "): void {".
const CLOSING_PATTERN = /^\s*(?:[}\])]|<\/|end\b)/;

// An opening bracket on its own line belongs to the line above it.
const LONE_OPENING_PATTERN = /^\s*[{([]\s*$/;

// A comment, or an annotation such as "@login_required" or "#[Route('/orders')]".
const ANNOTATION_PATTERN = /^\s*(?:@|#|\/\/|\/\*|\*)/;

export function splitIndentedLines(text: string): IndentedLines {
    // The line break at the end of a file starts no line of its own.
    const texts = text.trimEnd().split("\n");
    const indents = texts.map(indentOf);
    return { texts, indents };
}

function indentOf(line: string): number | null {
    let width = 0;
    for (const character of line) {
        if (character === " ") {
            width += 1;
        } else if (character === "\t") {
            width += TAB_WIDTH;
        } else if (character !== "\r") {
            return width;
        }
    }
    return null;
}

function continuesBlock(line: string): boolean {
    return CLOSING_PATTERN.test(line) || LONE_OPENING_PATTERN.test(line);
}

// The nearest line above index that is indented at most maximumIndent, or null.
function lineAbove(lines: IndentedLines, index: number, maximumIndent: number): number | null {
    for (let candidate = index - 1; candidate >= 0; candidate--) {
        const indent = lines.indents[candidate];
        if (indent !== null && indent <= maximumIndent) {
            return candidate;
        }
    }
    return null;
}

// The line that opens the block which index continues: from "): void {" to "function refund(".
function openingLine(lines: IndentedLines, index: number): number {
    let opening = index;
    while (continuesBlock(lines.texts[opening])) {
        const above = lineAbove(lines, opening, lines.indents[opening] ?? 0);
        if (above === null) {
            break;
        }
        opening = above;
    }
    return opening;
}

// The first of the comments and annotations right above a header, or the header itself.
function firstAnnotation(lines: IndentedLines, header: number): number {
    let first = header;
    while (first > 0 && lines.indents[first - 1] !== null && ANNOTATION_PATTERN.test(lines.texts[first - 1])) {
        first -= 1;
    }
    return first;
}

function blockWithHeader(lines: IndentedLines, header: number): Block {
    const headerIndent = lines.indents[header] ?? 0;
    let last = header;
    for (let index = header + 1; index < lines.texts.length; index++) {
        const indent = lines.indents[index];
        if (indent === null) {
            continue;
        }
        const isInBody = indent > headerIndent;
        const isContinued = indent === headerIndent && continuesBlock(lines.texts[index]);
        if (!isInBody && !isContinued) {
            break;
        }
        last = index;
    }
    return { range: { first: firstAnnotation(lines, header), last }, header };
}

// The line that a comment or annotation is about: the first other line below it.
function annotatedLine(lines: IndentedLines, index: number): number {
    let annotated = index;
    while (annotated + 1 < lines.texts.length && lines.indents[annotated] !== null && ANNOTATION_PATTERN.test(lines.texts[annotated])) {
        annotated += 1;
    }
    if (lines.indents[annotated] === null) {
        return index;
    }
    return annotated;
}

// The blocks that hold a line, the smallest first: the line with what it opens itself, then the
// function around it, then the class around that.
function blocksAround(lines: IndentedLines, index: number): Block[] {
    let header = openingLine(lines, annotatedLine(lines, index));
    const blocks = [blockWithHeader(lines, header)];
    while (true) {
        const indent = lines.indents[header] ?? 0;
        const above = lineAbove(lines, header, indent - 1);
        if (above === null) {
            return blocks;
        }
        header = openingLine(lines, above);
        blocks.push(blockWithHeader(lines, header));
    }
}

function lengthOf(range: LineRange): number {
    return range.last - range.first + 1;
}

// The piece of code to show around a line, in the order of the file: the largest block of at most
// maximumLines lines that holds the line, after the headers of the blocks around it. The headers
// say which class and method the piece is in, and hold what counts for all of it, such as the
// first part of a URL path.
export function passageAround(lines: IndentedLines, index: number, maximumLines: number): LineRange[] {
    if (lines.texts.length <= maximumLines) {
        return [{ first: 0, last: lines.texts.length - 1 }];
    }

    const blocks = blocksAround(lines, index);
    const fittingBlocks = blocks.filter((block) => lengthOf(block.range) <= maximumLines);
    let passage: LineRange = {
        first: Math.max(0, index - LINES_AROUND),
        last: Math.min(lines.texts.length - 1, index + LINES_AROUND),
    };
    // A block of one line is a statement or a setting: the lines around it say more.
    if (fittingBlocks.length > 0 && lengthOf(fittingBlocks[fittingBlocks.length - 1].range) > 1) {
        passage = fittingBlocks[fittingBlocks.length - 1].range;
    }

    const ranges: LineRange[] = [];
    for (const block of blocks.slice(fittingBlocks.length).reverse()) {
        if (block.header < passage.first) {
            const first = Math.max(block.range.first, block.header - MAXIMUM_HEADER_LINES + 1);
            ranges.push({ first, last: block.header });
        }
    }
    ranges.push(passage);
    return ranges;
}
