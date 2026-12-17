# @shortlink/api

NestJS + Mongoose backend. Phase 1 contains the data layer only.

## Commands

| Command                                          | What it does                                                   |
| ------------------------------------------------ | -------------------------------------------------------------- |
| `npm test -w @shortlink/api`                     | Jest + mongodb-memory-server (never reads `MONGODB_URI`)       |
| `npm run seed:memory -w @shortlink/api`          | Seed a throwaway in-memory MongoDB and print a summary         |
| `MONGODB_URI=... npm run seed -w @shortlink/api` | Seed the project dev DB (`npm run dev:services` gives the URI) |

`seed` refuses a URI whose database name does not start with `shortlink` and refuses `NODE_ENV=production`.
It only replaces users under `@seed.shortlink.test` and their data. Password: `SEED_PASSWORD`, or random and printed once.

Seed content: 2 verified users (alice, bob), 9 links covering active, inactive, flagged, blocked and soft-deleted,
about 3,800 clicks over the last 30 days, matching `links.clickCount` and `linkDailyStats` rows.

## Data access rules (ARCHITECTURE §6)

- User data (`links`, `clicks`, `linkDailyStats`) goes through an `OwnedRepository` subclass. Every method takes the
  `userId` from the JWT and adds it to the filter; a filter or update that tries to set the owner throws.
- The owned schemas also carry `ownerScopePlugin`: a raw `Model.find()`/`aggregate()` without the owner filter throws
  `MissingOwnerScopeError`. Cross-user code (redirect by code, click worker, nightly job, admin) must wrap the query in
  `systemScope(...)` so it stands out in review.
- `sanitizeFilter` and `strictQuery` are on globally (`src/database/mongoose.config.ts`). Operators built by our own
  code must be wrapped with `trusted(...)`, otherwise they are turned into `$eq` and fail.
- Links are soft-deleted (`deletedAt`); the unique `code` index includes deleted links so a code is never reused.
