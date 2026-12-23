import { expect, test } from "bun:test";
import { formatShare, lineIsShown, placeOfGoldFile, scoreOfPlaces, wilsonInterval } from "../src/explore-search-score.ts";

test("placeOfGoldFile gives the place of the first expected file among the hits, counted from 1", () => {
    expect(placeOfGoldFile(["src/valve.py", "src/pump.py", "src/tank.py"], ["src/tank.py", "src/pump.py"])).toBe(2);
});

test("placeOfGoldFile gives nothing when no expected file is among the hits", () => {
    expect(placeOfGoldFile(["src/valve.py"], ["src/pump.py"])).toBeNull();
    expect(placeOfGoldFile([], ["src/pump.py"])).toBeNull();
});

test("scoreOfPlaces counts the questions with an expected file at place 1, in the first 3 and in the first 8", () => {
    expect(scoreOfPlaces([1, 2, 3, 4, 8, 9, null])).toEqual({ questions: 7, top1: 1, top3: 3, top8: 5 });
});

test("scoreOfPlaces of no questions is all zero", () => {
    expect(scoreOfPlaces([])).toEqual({ questions: 0, top1: 0, top3: 0, top8: 0 });
});

test("wilsonInterval gives the 95% interval of a share in whole percents, as bin/eval-explore.sh does", () => {
    expect(wilsonInterval(11, 15)).toEqual({ low: 48, high: 89 });
    expect(wilsonInterval(0, 1)).toEqual({ low: 0, high: 79 });
    expect(wilsonInterval(50, 100)).toEqual({ low: 40, high: 60 });
});

test("formatShare gives the count, the percentage and the interval", () => {
    expect(formatShare(50, 100)).toBe("50/100 50% (40-60%)");
});

test("formatShare of no questions is a dash", () => {
    expect(formatShare(0, 0)).toBe("-");
});

test("lineIsShown is true when a shown line holds an expected pattern, whatever its case", () => {
    const hit = { path: "src/pump.py", lines: [{ number: 3, text: "PUMP_SPEED = 40" }] };
    expect(lineIsShown(hit, ["pump_speed", "\\b99\\b"])).toBe(true);
    expect(lineIsShown(hit, ["\\b99\\b"])).toBe(false);
});
