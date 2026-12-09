/**
 * Decides whether a guess solves a puzzle.
 * @param guess the player's guess, as typed
 * @param keywords the puzzle's solution keywords, as written by its author
 * @returns true if the guess is correct
 */
export type SolutionMatcher = (
  guess: string,
  keywords: readonly string[]
) => boolean;

/**
 * Splits text into the words solutions are compared by, so that differences
 * in case, accents, and punctuation don't make a guess wrong: lower case,
 * accents removed, split at spaces and punctuation. "O'Neil" becomes "o" and
 * "neil", and "Café" becomes "cafe". Symbols, such as "+" or emoji, are kept.
 * @param text the text
 * @returns its words
 */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .split(/[\p{P}\p{Z}\s]+/u)
    .filter((word) => word);
}

/**
 * Reduces text to the form solutions are compared in: its words, run
 * together. "O'Neil", "ONeil", and "o neil" all become "oneil".
 * @param text the text to normalize
 * @returns the normalized text
 */
export function normalize(text: string): string {
  return wordsOf(text).join("");
}

/**
 * Splits a puzzle's comma-separated solution keywords into a list, dropping
 * blank entries.
 * @param solutionKeyword the keywords as stored on the puzzle
 * @returns the keywords
 */
export function parseSolutionKeywords(solutionKeyword: string): string[] {
  return solutionKeyword
    .split(",")
    .map((keyword) => keyword.trim())
    .filter((keyword) => keyword);
}

/**
 * How many more letters than its keywords have a right guess may have: room
 * for "I think the answer is red", but not for a list of every answer the
 * players can think of.
 */
export const MAX_EXTRA_LETTERS = 20;

/**
 * Whether some run of consecutive words, run together, is a keyword: so
 * "o neil" contains "O'Neil", and "new york" contains "NewYork", but
 * "start" doesn't contain "art", nor "hired dog" "red".
 * @param words the guess's words
 * @param keyword the keyword, normalized
 * @returns true if the words contain the keyword
 */
function containsWords(words: readonly string[], keyword: string): boolean {
  return words.some((_, first) => {
    let run = "";
    for (const word of words.slice(first)) {
      run += word;
      if (run === keyword) {
        return true;
      }
      if (!keyword.startsWith(run)) {
        return false;
      }
    }
    return false;
  });
}

/**
 * The default rule: a guess is correct when it contains every keyword, as
 * whole words, and isn't much longer than they are (see MAX_EXTRA_LETTERS),
 * so listing many answers at once doesn't work. Letter case, accents,
 * punctuation, and spacing don't matter. A keyword made only of
 * punctuation, which has no words, is instead matched literally, ignoring
 * case. A puzzle with no keywords is solved by any guess.
 * @param guess the player's guess
 * @param keywords the puzzle's solution keywords
 * @returns true if the guess is correct
 */
export const matchesAllKeywords: SolutionMatcher = (guess, keywords) => {
  if (!keywords.length) {
    return true;
  }
  const words = wordsOf(guess);
  const normalizedKeywords = keywords.map(normalize);
  const extraLetters =
    [...words.join("")].length -
    normalizedKeywords.reduce((sum, keyword) => sum + [...keyword].length, 0);
  if (extraLetters > MAX_EXTRA_LETTERS) {
    return false;
  }
  return keywords.every((keyword, index) => {
    const normalizedKeyword = normalizedKeywords[index];
    return normalizedKeyword
      ? containsWords(words, normalizedKeyword)
      : guess.toLowerCase().includes(keyword.toLowerCase());
  });
};
