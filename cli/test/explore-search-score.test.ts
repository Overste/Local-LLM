import { expect, test } from "bun:test";
import {
    changedLineIsShown,
    countShownFacts,
    factsInFiles,
    formatShare,
    placeOfGoldFile,
    scoreOfPlaces,
    wilsonInterval,
} from "../src/explore-search-score.ts";

test("placeOfGoldFile gives the place of the first expected file among the hits, counted from 1", () => {
    expect(placeOfGoldFile(["src/valve.py", "src/pump.py", "src/tank.py"], ["src/tank.py", "src/pump.py"])).toBe(2);
});

test("placeOfGoldFile gives nothing when no expected file is among the hits", () => {
    expect(placeOfGoldFile(["src/valve.py"], ["src/pump.py"])).toBeNull();
    expect(placeOfGoldFile([], ["src/pump.py"])).toBeNull();
});

test("scoreOfPlaces counts the questions with an expected file at place 1, in the first 3 and in the first 8", () => {
    expect(scoreOfPlaces([1, 2, 3, 4, 8, 9, null])).toEqual({ questions: 7, top1: 1, top3: 3, top8: 5, shown: 6 });
});

test("scoreOfPlaces of no questions is all zero", () => {
    expect(scoreOfPlaces([])).toEqual({ questions: 0, top1: 0, top3: 0, top8: 0, shown: 0 });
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

const PUMP_HIT = { path: "src/pump.py", lines: [{ number: 3, text: "    PUMP_SPEED = 40" }] };

test("countShownFacts counts the patterns that the shown lines or their paths hold, whatever their case", () => {
    expect(countShownFacts([PUMP_HIT], ["pump_speed", "src/pump", "\\b99\\b"])).toBe(2);
    expect(countShownFacts([], ["pump_speed"])).toBe(0);
});

test("factsInFiles leaves out a pattern that no file holds", () => {
    const files = [{ path: "src/pump.py", text: "PUMP_SPEED = 40\n", lowerText: "pump_speed = 40\n" }];
    expect(factsInFiles(files, ["pump_speed", "src/pump", "\\b99\\b"])).toEqual(["pump_speed", "src/pump"]);
});

test("changedLineIsShown is true only for a changed line in a gold file", () => {
    expect(changedLineIsShown([PUMP_HIT], ["src/pump.py"], ["PUMP_SPEED = 40"])).toBe(true);
    expect(changedLineIsShown([PUMP_HIT], ["src/pump.py"], ["PUMP_SPEED = 50"])).toBe(false);
    expect(changedLineIsShown([PUMP_HIT], ["src/valve.py"], ["PUMP_SPEED = 40"])).toBe(false);
});
