import mongoose from 'mongoose';

/**
 * Global Mongoose hardening (ARCHITECTURE §6).
 *
 * - sanitizeFilter: any object containing `$` keys inside a filter is wrapped in `$eq`,
 *   so `{ email: { $ne: null } }` coming from a client can never act as an operator.
 *   Internal code that really needs an operator must wrap it with `mongoose.trusted()`
 *   (see `trusted` re-export below).
 * - strictQuery: paths that are not in the schema are removed from filters.
 *
 * Call once before any model is compiled or connection opened. Safe to call more than once.
 */
export function configureMongoose(): void {
  mongoose.set('sanitizeFilter', true);
  mongoose.set('strictQuery', true);
  mongoose.set('strict', true);
}

configureMongoose();

/** Marks an operator object built by our own code as safe for `sanitizeFilter`. */
export const trusted = mongoose.trusted.bind(mongoose) as <T>(obj: T) => T;
