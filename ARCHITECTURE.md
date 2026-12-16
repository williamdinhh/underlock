# Underlock architecture map

Read this first. It says where things live so you don't re-search. Product goals and the decision log live in a local-only `AGENTS.md` (not in the public repo); do not duplicate them here. Keep this file under 100 lines and update it when a boundary moves.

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
  GEN --> DED[deduction.ts code + linked boards: built by code from a seed]
  GEN --> ASM[assembly.ts tile placement, code-built]
  GEN --> DR[drift.ts ice course, code-built, shared/drift.ts]
  GEN --> ESC[escape.ts / trial.ts Master + Impossible chains, code-built]
  GEN --> LOG[logic.ts riddles: Designer writes story+clues, checker proves one solution and prunes, blind solver + reviewer check text; repair.ts/review.ts<br/>logic-bank.ts offline riddles]
  GEN --> CH[challenge.ts pasted teaser / uploaded machine / idea]
  DED --> COACH[coach.ts clue coach, public mismatch counts only]
  W --> ENG[engine.ts createGame: shared state machine for human + playtest tools]
```

## Request path (one move)
`client/workshop.ts request()` → `POST /api/action {puzzleId, actionId}` → `http.ts readCommand` → `Workshop.dispatch(roomId, puzzleId, cmd)` → `engine GameSession` → `Snapshot` (public scene + observations + queue status + trends) → React state → `client/bench.tsx` / `machine.ts` re-render 3D.

## Generation path ("New puzzle", "Create a puzzle", "Surprise me")
`POST /api/next-generated | /api/surprise | /api/{code,assembly,linked,escape,drift}-board | /api/challenge` → `Workshop.createCode` / `challenge` → pick brief (`#brief`: mechanic, difficulty from trends, theme rotation, recent signatures) → `runCandidate` or format generator → accept only after verify + solver check (blind for machines and riddles, tool-assisted for code-built boards) → client gets a `readyToken` → `POST /api/open` swaps it in. Current board stays playable meanwhile. On timeout/outage: labeled bank puzzle via `readyBankPuzzle`. Live mode never opens a bank puzzle otherwise. Live generation runs only when the player asks, never on page load. Client entry points (`client/main.tsx` `nextRequest` → `ChallengeBoard`): Puzzle Start (`client/puzzle-start.tsx` quiz; data/scoring in `client/quiz-data.ts`, type wording in `client/puzzle-types.ts`) → the recommended type's endpoint, New puzzle / Another puzzle → `next-generated`. Create panel: `Next for you` card (pure tally + ranking in `client/next-for-you.ts`, localStorage + event in `client/play-tally.ts`, fed by board events; **Play this** is a player action) above the type cards; teaser/machine/idea live in a collapsed `Bring your own`.

## Endpoints (all in `server/http.ts`)
- State: `GET /api/state`, `POST /api/session`.
- Commands: `/api/action|open|difficulty|mechanic|calibrate|reset|hint|prepare|retry`.
- Boards: `/api/code-guess|code-coach|code-replay|code-hint`, `/api/assembly-guess|assembly-hint|assembly-replay`, `/api/logic-guess|logic-hint|logic-replay|logic-practice`, `/api/liars-guess|liars-hint|liars-replay|liars-practice`.
- Tutor: `POST /api/tutor` (see Chat tutor below).
- Creation: `/api/challenge|code-board|assembly-board|linked-board|escape-board|drift-board|logic-board|liars-board|surprise|next-generated`.

## Invariants (break these and tests/rubric claims fail)
1. Answers, specs, solution paths never leave `server/` (only `Snapshot`/board public fields). Tests inject sentinels to check this.
2. Blind solver, reviewer and clue coach get public data only; no shell/fs tools.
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
- Solution walkthroughs: `server/walkthrough.ts` (deterministic, template-based builders for logic, liars and assembly; types in `shared/walkthrough.ts`; built at reveal time in `Workshop.reveal*`, never on the client; assembly keeps its clue rules private in the session). Check limits (hard unlimited with detail, expert 12 checks with `brokenCount`, master/impossible 5 checks with `matched` only, then 429) live in `checkPolicy` in `server/workshop.ts`.
- Variety and rigor: `server/variety.ts` draws random REQUIRED ingredients (settings, roles, twists, axis nouns, 300+ nouns, 16 name pools), keeps a bounded recent title/value memory (process + room) that is both listed in prompts and enforced by the draft checkers, and serves offline practice riddles from a no-repeat shuffle bag (`UNDERLOCK_FIXED_PRACTICE=1` makes it sequential for Playwright). `server/independent.ts` is a second verifier with a different algorithm; `server/consistency.ts` is the pre-publish gate (independent solution count, walkthrough soundness incl. what-if refutations, hint truthfulness, public board cleanliness). Secret codes, tile orders, drift seeds and escape patterns are drawn server-side, never chosen by the model. `ModelRequest.temperature` is optional and sent only when set. Property and mutation tests: `tests/engine-property.test.ts`, `tests/variety.test.ts`.
- Repair and review: `server/repair.ts` (engine-first: failed drafts carry a `kind`; ambiguous/false-clue ones are fixed by code, logic adds up to 3 true rules, liars replaces the fewest statements, a cheap wording agent or templates words them; max 2 rounds, then the full pipeline reruns) and `server/review.ts` (reviewer agent before publication, public text + code-written report only, `fix` = one more attempt, reviewer outage never blocks). Counters via `onDiagnostic`: repaired, repair-failed, reviewed, review-flagged, review-unavailable. Tests: `tests/repair.test.ts`, property tests at the end of `tests/engine-property.test.ts`.
- Provenance: `server/provenance.ts` turns the real model calls (by role) into `provenance`, `verifiedBy` and `modelCalls`; the UI shows one origin line built from `verifiedBy` by `client/origin.ts` (only checks that ran). designed = logic, liars, machines (Opus writes structure); drawn = code from a seed (model gives theme, tool-assisted solver); player = supplied. Bank and first puzzle are labelled hand-written.
- Chat tutor: `server/tutor.ts` (prompt, sanitizers) + `Workshop.askTutor` behind `POST /api/tutor {kind,boardId,step,message,history}` -> `{reply,questionsLeft}`. Only after the walkthrough was opened (409 before), prompt holds public clues + walkthrough text only, 12 questions per board (429), 1 per 2 s and one in flight per room, own `ModelBudget` (not `#withChallenge`). Model: `LITELLM_TUTOR_MODEL` via `ModelRouting.tutorTransport`, else the main transport; none = 503. Client: `TutorPanel` in `client/solution-walkthrough.tsx`. Hints stop after 3 (429).
- Tutor hardening: `server/tutor-guard.ts` (input normalise/classify, output guard, `TutorGuard` limits) is the only gate for end-user text. History is kept server-side per room+board (6 turns; client `history` ignored). Blocked messages get a fixed refusal with no model call (3 strikes/10 min -> 5 min lockout). Prompt uses per-request nonce data blocks, rules repeated after, random canary; replies containing the canary or system-prompt fragments are replaced. Limits: 1/2 s and 10/min per room, 12 per board, 20/5 min per socket address, 3 in flight, 200/h, daily cap `UNDERLOCK_TUTOR_DAILY_CAP` (500), breaker 60 s after 5 failures; all 429/503 carry `Retry-After`. Signals (counters only) go through `onDiagnostic`. Tests: `tests/tutor-security.test.ts`.
- Truth and lies (knights/knaves): `server/liars.ts` (rules, `solveLiars`, `checkLiarsDraft`, `createLiars`, hints), `server/liars-bank.ts` offline riddles, `client/liars.tsx` + `liars.css`, tests `tests/liars.test.ts`, `tests/ui.liars.spec.ts`.
- How to play: `client/how-to-play.tsx` (+ `-data.ts` templates, per-type seen flag in localStorage; riddles use the header popover `HowToButton` in `client/riddle-ui.tsx`; machine view reuses the one panel in `walkthrough.tsx`). Optional designer line `howToPlay` is split off before `validateSpec`, passed through `shared/how-to-play.ts` `sanitizeHowToPlay` (generic text only), carried on the board or `Origin`, and rechecked by `consistency.ts` `verifyHowToPlay`.
- Theme: `client/theme.css` (imported last in `client/main.tsx`) owns depth tokens and the shared skin.
- 3D: `client/bench.tsx` (lazy), `client/machine.ts` (three.js scene), `client/bench-fallback.tsx`.

## Commands
```sh
npm ci && npm start         # build + serve http://127.0.0.1:4173
npm run check               # tsc --noEmit
npm test                    # 251 Node tests
npm run test:e2e            # Playwright (offline, builds app)
npm run eval:fixture        # scripted eval; eval:live spends model budget
node scripts/package.mjs submission/underlock-final.zip   # submission ZIP
```

## Conventions
Server files use `.ts` import specifiers, `#private` fields, ~2-space compact style. New API route: add to `http.ts` (strict `fields()` validation) + `Workshop` method + client call in `client/workshop.ts` / `challenge.tsx` + test. New format: generator in `server/`, public type in `shared/`, bank fallback, and a Playwright spec. Log milestones in the local `AGENTS.md` decision log.
