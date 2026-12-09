import { describe, expect, it } from "vitest";
import {
  MAX_EXTRA_LETTERS,
  matchesAllKeywords,
  normalize,
  parseSolutionKeywords,
} from "../../../src/domain/quest/solution.js";

describe("normalize", () => {
  it.each([
    ["O'Neil", "oneil"],
    ["ONeil", "oneil"],
    ["o neil", "oneil"],
    ["  Well-Known\tFact! ", "wellknownfact"],
    ["Café", "cafe"],
    ["ＦＵＬＬＷＩＤＴＨ", "fullwidth"],
    ["“curly” ‘quotes’", "curlyquotes"],
    ["C++ & 🦊", "c++🦊"],
    ["", ""],
  ])("normalizes %j to %j", (text, expected) => {
    expect(normalize(text)).toBe(expected);
  });
});

describe("parseSolutionKeywords", () => {
  it("splits on commas and trims each keyword", () => {
    expect(parseSolutionKeywords(" red , fox,jumps ")).toEqual([
      "red",
      "fox",
      "jumps",
    ]);
  });

  it("drops blank keywords", () => {
    expect(parseSolutionKeywords("red,, ,fox,")).toEqual(["red", "fox"]);
  });

  it("returns no keywords for an empty string", () => {
    expect(parseSolutionKeywords("")).toEqual([]);
  });
});

describe("matchesAllKeywords", () => {
  it("accepts a guess containing every keyword, in any order", () => {
    expect(matchesAllKeywords("the fox is red", ["red", "fox"])).toBe(true);
  });

  it("rejects a guess missing a keyword", () => {
    expect(matchesAllKeywords("the fox", ["red", "fox"])).toBe(false);
  });

  it("rejects a guess that ends partway through a keyword", () => {
    expect(matchesAllKeywords("I think it's new", ["New York"])).toBe(false);
  });

  it.each([
    ["start", "art"],
    ["concatenate", "cat"],
    ["bored", "red"],
    ["hired dog", "red"],
    ["redfox", "red"],
  ])(
    "doesn't find a keyword inside other words: %j isn't %j",
    (guess, keyword) => {
      expect(matchesAllKeywords(guess, [keyword])).toBe(false);
    }
  );

  it.each([
    ["Shaquille o neil", "O'Neil"],
    ["oneil", "O'Neil"],
    ["CAFE", "café"],
    ["well known", "well-known"],
    ["wellknown", "well-known"],
    ["I think it's New York!", "New York"],
    ["newyork", "New York"],
    ["new york", "NewYork"],
  ])(
    "ignores case, accents, punctuation, and spacing: %j is %j",
    (guess, keyword) => {
      expect(matchesAllKeywords(guess, [keyword])).toBe(true);
    }
  );

  it("accepts a guess with up to 20 letters more than its keywords", () => {
    // 3 letters of keyword, and 17 more.
    expect(matchesAllKeywords("I think the answer is red", ["red"])).toBe(true);
    expect(MAX_EXTRA_LETTERS).toBe(20);
    expect(matchesAllKeywords(`${"a".repeat(20)} red`, ["red"])).toBe(true);
  });

  it("rejects a guess with more, so a list of answers doesn't work", () => {
    expect(matchesAllKeywords(`${"a".repeat(21)} red`, ["red"])).toBe(false);
    expect(
      matchesAllKeywords("red orange yellow green blue purple", ["red"])
    ).toBe(false);
  });

  it("counts letters as characters, not as their encoding", () => {
    // Each emoji is one letter, though two UTF-16 code units.
    expect(matchesAllKeywords(`${"🦊".repeat(20)} red`, ["red"])).toBe(true);
    expect(matchesAllKeywords(`${"🦊".repeat(21)} red`, ["red"])).toBe(false);
  });

  it("treats regular expression characters literally", () => {
    expect(matchesAllKeywords("c++", ["c++"])).toBe(true);
    expect(matchesAllKeywords("cc", ["c+"])).toBe(false);
  });

  it("matches a punctuation-only keyword literally", () => {
    expect(matchesAllKeywords("what?", ["?"])).toBe(true);
    expect(matchesAllKeywords("what", ["?"])).toBe(false);
  });

  it("accepts any guess when there are no keywords", () => {
    expect(matchesAllKeywords("anything", [])).toBe(true);
    expect(matchesAllKeywords("a".repeat(100), [])).toBe(true);
  });
});
