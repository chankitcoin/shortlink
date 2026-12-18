import { trusted } from './mongoose.config';

/** Longest `q` and most words in it; more is a 400. Each word costs one regex per field and link. */
export const SEARCH_MAX_LENGTH = 200;
export const SEARCH_MAX_WORDS = 20;

/** Splits on any white space. Words that differ only in case count once. */
export function searchWords(q: string): string[] {
  return [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))];
}

/**
 * The word as a regex that matches only itself: every character with a meaning in a regex is
 * escaped, so user input can never be a pattern (`.*`, `$`) or a slow one (`(a+)+$`).
 * NUL is spelled out because BSON refuses a raw one in a regex.
 */
export function literalRegex(word: string): string {
  return word.replace(/[\\^$.*+?()[\]{}|/#-]/g, '\\$&').replace(/\0/g, '\\x00');
}

/**
 * Filter part for "every word is somewhere in one of the fields", ignoring case. It has no owner
 * in it: pass it through OwnedRepository, which adds the user and the soft-delete filter.
 */
export function searchFilter(q: string, fields: readonly string[]): Record<string, unknown>[] {
  return searchWords(q).map((word) => ({
    $or: fields.map((field) => ({
      [field]: trusted({ $regex: literalRegex(word), $options: 'i' }),
    })),
  }));
}
