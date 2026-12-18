# Shortlink

URL shortener monorepo (Next.js web, NestJS api, shared types). See [docs/PLAN.md](docs/PLAN.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```
apps/web         Next.js frontend (empty skeleton)
apps/api         NestJS backend (empty skeleton)
packages/shared  shared constants/types
docs/            plan, architecture, design, test plan
```

## Quick start

Requires Node 22 (`.nvmrc`).

```bash
npm ci
npm run lint && npm run typecheck && npm test && npm run build
cp .env.example .env   # fill in values locally, never commit .env
```

Conventional Commits. Work on `feat/*`, `fix/*`, `chore/*`, `docs/*` or `test/*` from the latest `main` and open a PR to `main`.

`main` is locked by a GitHub ruleset: direct pushes, force pushes and deleting `main` are refused for everyone, with no bypass. A PR merges only when the `ci` and `e2e` checks pass (no approval count is required; the Dev Lead reviews and merges).

## Dev databases (no Docker)

Docker is not available on the dev machine. Options, in order of preference:

0. **Default: `npm run dev:stack`** starts in-memory MongoDB + Redis on random free ports and prints `MONGODB_URI` / `REDIS_URL` for your `.env` (data is lost on exit). `npm run check:uri` refuses URIs that point at default local ports (27017/6379) or contain "openbot"; call `assertSafeUri` from `scripts/assert-safe-uri.mjs` in test setup. In GitHub CI the service containers on 27017/6379 are allowed.
1. **Tests: `mongodb-memory-server`** (in-process MongoDB, no setup). Add it as a devDependency of `apps/api`. Redis in tests can be mocked or use option 2. CI uses real `mongo` and `redis` service containers on GitHub.
2. **Local dev: project-local binaries** (no root, no Docker, downloaded into git-ignored `.dev/`):

   ```bash
   npm run dev:services          # status
   scripts/dev-services.sh start # download on first run, then start
   scripts/dev-services.sh stop
   ```

   It runs mongod on **127.0.0.1:27018** and redis on **127.0.0.1:6380**, with data in `.dev/`. It refuses the default ports 27017/6379 because those belong to the host system. Put these in your `.env`:

   ```
   MONGODB_URI=mongodb://127.0.0.1:27018/shortlink_dev
   REDIS_URL=redis://127.0.0.1:6380
   ```

3. **Shared remote DB: MongoDB Atlas M0 (free)**. Needs the owner to sign up and paste the connection string into their own `.env`. Not set up yet.

Never point this project at the host system's MongoDB.
