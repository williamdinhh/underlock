# Underlock architecture map

Read this first. It says where things live so you don't re-search. Product goals and the decision log live in a local-only `AGENTS.md` (not in the public repo); do not duplicate them here. Keep this file under 150 lines and update it when a boundary moves.

## Stack
TypeScript (Node ≥22.18 runs `.ts` directly, no server build), React 19 + three.js (client, built by Vite), plain `node:http` server, LiteLLM-compatible chat API for models. No database: state is in-memory per "room". Tests: `node --test` + Playwright.

## Directory map
| Path | Purpose |
| --- | --- |
| `server/` | HTTP API, hidden-rule engine, agents, puzzle generators, model transport. Holds all private answers. |
| `shared/` | Types and pure logic used by both sides (`public.ts` Snapshot, `challenge.ts` boards, `drift.ts` ice-course rules). Must stay secret-free. |
| `client/` | React UI and 3D bench. Talks only to `/api/*`. |
| `tests/` | `*.test.ts` Node unit/integration; `ui.*.spec.ts` Playwright (offline mode). |
| `evaluation/`, `scripts/eval.ts` | Frozen briefs, recorded results, eval runner. `scripts/package.mjs` builds the submission ZIP. |
| `docs/` | Local-only course notes (gitignored). |
| `submission/` | Gitignored local upload artifacts. |
| `dist/` | Vite output, served statically by `server/http.ts`. |

## Flow
```mermaid
graph TD
  B[Browser: client/main.tsx] -->|useWorkshop fetch /api/*| H[server/http.ts<br/>routing, validation, size limits, roomId cookie]
  H -->|static| D[dist/ built client]
  H -->|commands: action, hint, reset, open, calibrate| W[server/workshop.ts<br/>Workshop class: rooms, briefs, queue, skill trends]
  H -->|create/guess/hint/replay| W
  W -->|public Snapshot| B
  W -->|no key / fallback| BANK[puzzle-bank.ts + starters.ts + seeds.ts<br/>prechecked offline puzzles]
  W -->|live generation| P[model.ts ModelPool<br/>budget, concurrency, lease on port 48173]
  P --> LLM[(LiteLLM gateway)]
  W --> CR[agents.ts runCandidate]
  CR --> DES[design: Designer agent -> PuzzleSpec]
  DES --> VER[engine.ts validateSpec + checkCandidateDraft<br/>deterministic verifier, signature dedupe]
  VER --> PT[playtest: blind agent, tools inspect/act/reset, 12 actions]
  PT -->|fail: one revision w/ sanitized findings| DES
  PT -->|pass| W
  W --> GEN[Format generators]
  GEN --> DED[deduction.ts code + linked boards]
  GEN --> ASM[assembly.ts tile placement]
  GEN --> DR[drift.ts ice course, shared/drift.ts]
  GEN --> ESC[escape.ts / trial.ts Master + Impossible chains]
  GEN --> LOG[logic.ts riddles: Designer writes story+clues, checker proves one solution and prunes, blind solver cracks from text<br/>logic-bank.ts offline riddles]
  GEN --> CH[challenge.ts pasted teaser / uploaded machine / idea]
  DED --> COACH[coach.ts clue coach, public mismatch counts only]
  W --> ENG[engine.ts createGame: shared state machine for human + playtest tools]
```

## Request path (one move)
`client/workshop.ts request()` → `POST /api/action {puzzleId, actionId}` → `http.ts readCommand` → `Workshop.dispatch(roomId, puzzleId, cmd)` → `engine GameSession` → `Snapshot` (public scene + observations + queue status + trends) → React state → `client/bench.tsx` / `machine.ts` re-render 3D.

## Generation path ("New puzzle", "Create a puzzle", "Surprise me")
`POST /api/next-generated | /api/surprise | /api/{code,assembly,linked,escape,drift}-board | /api/challenge` → `Workshop.createCode` / `challenge` → pick brief (`#brief`: mechanic, difficulty from trends, theme rotation, recent signatures) → `runCandidate` or format generator → accept only after verify + blind playtest → client gets a `readyToken` → `POST /api/open` swaps it in. Current board stays playable meanwhile. On timeout/outage: labeled bank puzzle via `readyBankPuzzle`.

## Endpoints (all in `server/http.ts`)
- State: `GET /api/state`, `POST /api/session`.
- Commands: `/api/action|open|difficulty|mechanic|calibrate|reset|hint|prepare|retry`.
- Boards: `/api/code-guess|code-coach|code-replay|code-hint`, `/api/assembly-guess|assembly-hint|assembly-replay`, `/api/logic-guess|logic-hint|logic-replay|logic-practice`, `/api/liars-guess|liars-hint|liars-replay|liars-practice`.
- Creation: `/api/challenge|code-board|assembly-board|linked-board|escape-board|drift-board|logic-board|liars-board|surprise|next-generated`.

## Invariants (break these and tests/rubric claims fail)
1. Answers, specs, solution paths never leave `server/` (only `Snapshot`/board public fields). Tests inject sentinels to check this.
2. Blind playtester and clue coach get public data only; no shell/fs tools.
3. One shared engine path for human play and agent tools (`engine.ts`).
4. Model calls go through `ModelPool` (concurrency cap, call/token budget). Never call the gateway directly.
5. Offline (`UNDERLOCK_OFFLINE=1` or no key) must always work; Playwright runs offline.
6. `.env` is never committed or zipped; `scripts/package.mjs` scans for credentials.

## Key files
- Entry: `server/start.ts` (env, lease, builds `Workshop`, listens on `PORT` default 4173). Client entry: `client/main.tsx`, `index.html`.
- Schemas: `server/schema.ts` (PuzzleSpec, LIMITS, DESIGNER_SCHEMA), `shared/public.ts`, `shared/challenge.ts`.
- Config: `.env` (see `.env.example`), `vite.config.ts`, `playwright.config.ts` (port 4188), `tsconfig.json`.
- Agent roles/routing: `server/agents.ts` (design, playtest, runCandidate), `server/model.ts` (`configuredModelRouting`). Defaults: designer/primary `external/opus-5-5`, blind solver `external/sonnet-5-5` (override via `LITELLM_MODEL`, `LITELLM_PLAYTEST_MODEL`, `LITELLM_COMPLEX_MODEL`). Job timeout 150 s; client attempt timeout 115 s.
- Logic riddles: `server/logic.ts` (rule types, `solveLogic`, `checkLogicDraft`, `createLogic`, hints), `client/logic.tsx` + `logic.css`, tests `tests/logic.test.ts`, `tests/ui.logic.spec.ts`.
- Truth and lies (knights/knaves): `server/liars.ts` (rules, `solveLiars`, `checkLiarsDraft`, `createLiars`, hints), `server/liars-bank.ts` offline riddles, `client/liars.tsx` + `liars.css`, tests `tests/liars.test.ts`, `tests/ui.liars.spec.ts`.
- Theme: `client/theme.css` (imported last in `client/main.tsx`) owns depth tokens and the shared skin.
- 3D: `client/bench.tsx` (lazy), `client/machine.ts` (three.js scene), `client/bench-fallback.tsx`.

## Commands
```sh
npm ci && npm start         # build + serve http://127.0.0.1:4173
npm run check               # tsc --noEmit
npm test                    # Node tests (85+)
npm run test:e2e            # Playwright (offline, builds app)
npm run eval:fixture        # scripted eval; eval:live spends model budget
node scripts/package.mjs submission/underlock-final.zip   # submission ZIP
```

## Conventions
Server files use `.ts` import specifiers, `#private` fields, ~2-space compact style. New API route: add to `http.ts` (strict `fields()` validation) + `Workshop` method + client call in `client/workshop.ts` / `challenge.tsx` + test. New format: generator in `server/`, public type in `shared/`, bank fallback, and a Playwright spec. Log milestones in the local `AGENTS.md` decision log.
