# Underlock · Puzzle Workshop

Underlock is a locally served 3D puzzle lab. Try a control, see what changed, and work out the machine's hidden rule. Starter machines, six Expert bank machines, seven movement practice courses, and three Mini Sudoku grids are playable without a model. When LiteLLM is configured, AI designs the logic riddles, truth-and-lies riddles and generated 3D machines, and a separate solver agent tries them. Code puzzles, linked locks, assemblies, movement puzzles and escape routes are built by code from a random seed; a model only supplies a theme and acts as a tool-assisted solver that checks them. Each puzzle shows one line saying how it was made and which checks ran. A new puzzle is created only when you ask for one, never on page load.

## Run it

Prerequisite: **Node.js 22.18+** and npm. From this directory:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:4173**. `npm start` builds the client and starts the server; it does not need credentials or charge for startup. To force the offline library even if a local key already exists, run `UNDERLOCK_OFFLINE=1 npm start`. For development, run `npm run dev` and open the same address. It watches and rebuilds the UI and restarts Node when server code changes; reload the browser after a rebuild. Only the Node server serves files in either mode.

On a first visit, **Puzzle Start** lets you choose a puzzle type and starting difficulty. Later recommendations adapt to your play. You can skip it or retake it through **Find my puzzle** in the workspace. The Objective strip states the goal. **Try** runs a useful opening experiment, and later responses appear alongside the changed parts. On the 3D machine, **How to play** opens a short guide and a playable practice gate with animated controls, hints, reset, and a journal. You can use fullscreen or play with native buttons and no WebGL.

The Puzzle Start quiz has six questions (five scored, one preference) and recommends a level and puzzle type; each type card says what you do and the skill. **Create a puzzle** opens a **Next for you** card (one recommended type and level, picked from a small play tally kept in this browser plus your quiz result; **Play this** starts it and **Different one** shows the next best). While a puzzle is being made, the card turns into one progress pane with a single **Cancel generation** button. **Brain teaser**, **Load a machine** and **Design an idea** are collapsed under **Bring your own**. Choose a format or select **Surprise me** with a rank. **New puzzle** starts a fresh agent run at the adaptive or manually selected rank. New puzzle and Surprise me retry rejected drafts and temporary errors and reconnect once if the session expires. The first puzzle on load, the workshop bank and offline practice riddles are hand-written and labelled. If generation fails, they open a checked workshop-bank puzzle and identify it as such. The current puzzle stays playable while the app prepares its replacement. **Browse bank** opens preset puzzles when offline.

| Rank | What can open |
| --- | --- |
| Hard | A logic or truth-and-lies riddle, movement puzzle, spatial arrangement, or 3D machine. |
| Expert | A logic or truth-and-lies riddle, movement puzzle, five-digit deduction board, spatial arrangement, or 3D machine. |
| Master | A larger logic or truth-and-lies riddle, two dependent locks, or an escape route from assembly to a 3D station. |
| Impossible | Three verified stations. Two linked locks, or a code board and assembly in either order, lead to a first-person exit. |

The code and assembly boards are built by code from a random seed (a model supplies only a theme and tile names) and have one solution and at most eight submitted guesses per station. A solver using tools that filter and route for it checks them; it is not a blind solver. In linked locks, the first solution supplies the digit set for the second. After a hint, the **Clue coach** can compare your code with one public clue without using a guess. Open the spoiler walkthrough when you want to see the visual deductions and solver replay. The 10–15 minute goal for Impossible applies to human solving and still needs player timing.

Generated 3D machines can use different bench constructions and control arrangements. Assembly puzzles use either a two- or three-column grid. Each new assembly has an essential clue that links three pieces and requires choosing which of two conditions holds. Assembly hints react to the current placements and can narrow a piece to a row or identify one position. **Reset board** clears the placements and leaves the puzzle’s used guesses and hints counted. Code boards, linked locks, and escape stages have distinct visual treatments.

Select **Create a puzzle → Mini Sudoku** for three preset 4×4 grids with a unique solution each. The number pad and keyboard both work, and hints use the current grid. The completion panel shows the next action when you solve a puzzle. **Puzzle map** marks each type you have completed in the current browser tab, including across a refresh in that tab.

**Logic riddle** (Create a puzzle → Logic riddle) is the "who owns the fish" family: a designer agent writes a themed story and clues, a deterministic checker proves exactly one solution and removes redundant clues, and a blind solver agent (Sonnet) must crack it from the clue text alone. A reviewer agent then acts as a strict editor on public text only. If a draft fails, a repair loop lets code add true clues (or replace a statement) while a cheap model only words them; 202 of 202 deliberately broken test puzzles were repaired. You fill a grid, check which clues your grid breaks, and get progressive hints (at most three). Offline, handcrafted riddles are served from a no-repeat shuffle bag. Check limits tighten with rank: Hard shows which clues break, Expert shows only how many are broken (12 checks), and Master reports only solved or not (5 checks), so the answer cannot be brute-forced. Category values and people are shuffled so listing order never reveals the answer. Before a riddle is published, two independent verifiers must agree it has exactly one solution and a consistency gate checks its walkthrough, hints and public board.

**Truth and lies** (Create a puzzle → Truth and lies) is a knights-and-knaves riddle: everyone either always tells the truth or always lies, and each person makes one statement. A designer agent writes the story and statements, a deterministic checker proves exactly one consistent assignment, and a blind solver agent must crack it from the text alone, with the same repair and review steps. You pick each person's type, see whose statement conflicts with your picks, and get progressive hints. Offline, handcrafted riddles are available.

**Solution walkthrough and chat tutor.** After a hint, a solve or running out of checks on a riddle or assembly, the solution opens as a step-by-step walkthrough built by code (not by a model) in `server/walkthrough.ts`. A **Next step** card shows one deduction at a time while the board fills in, **Explain** gives the full reasoning in everyday words with a test-it-yourself line, and a short intuition list closes it. A chat tutor (a smaller model, Haiku by default) answers follow-up questions about the revealed walkthrough. It needs a live connection and works only after the walkthrough is opened.

Every board has a short **How to play**: a collapsible panel (open the first time you meet a type) on most boards, a header popover on the two riddles, and the machine guide above. It is template text per type; for AI-designed riddles and machines the designer may add one generic line, which the server drops if it names puzzle items, looks like an instruction or is too long. **Bring your own** (collapsed, under the type cards) holds three options. **Brain teaser** accepts pasted clues and an optional private answer. **Load a machine** accepts a declarative Underlock JSON puzzle. **Design an idea** has a designer model build a new machine from a short brief, then a blind agent tests it. The Brain teaser tab also has an offline example.

**New puzzle** and **Surprise me** treat movement as one puzzle family at Hard and Expert and skip it after a movement round. In Drift Courier you glide until a wall, brake, or closed gate stops you. In Switchback you walk across switches that swap which gates are open. In Echo, left and right reverse after the first beacon and return to normal after the second. The steering pad shows the effect of each horizontal arrow during the swap. All three use arrows or on-screen buttons and have one-move hints. Use the **Movement puzzle** card inside **Create a puzzle** to choose this category. Seven practice courses are available there offline. Fresh courses are drawn by code and open only after a deterministic check and a tool-assisted solver check.

In the quiz, **Sequence** means order, **Routing** means paths, **Hybrid** combines clues, and **Balance** means adjusting a reading. The quiz suggests a format and a starting difficulty. You can choose another format or set a different Surprise rank directly. The hand-authored offline bank includes puzzles with shortest paths of 10–12 moves.

Adaptive difficulty uses recent attempts, hints, and solve times. Two quick, clean solves can raise the recommendation. Taking longer alone never lowers it. Machine timing starts on the first move, and standalone code and assembly timing starts when the verified board is ready. Multi-stage board times are excluded from the recommendation.

## Enable live generation

Copy `.env.example` to `.env` only if you do not already have a local file. Set `LITELLM_BASE_URL` to your LiteLLM-compatible chat base URL (including `/v1` if your provider uses it) and `LITELLM_API_KEY` to your own key. Do not share the local file. Set `LITELLM_MODEL` to a Chat Completions alias that supports tool calls. The default alias is `external/opus-5-5`, chosen because puzzle design benefits from a stronger model; `external/sonnet-5-5` also passed the [December 12 live tool-call check](evaluation/results/live-hybrid-review-fixes.json). Other accounts may need a different configured alias.

| Optional variable | Purpose |
| --- | --- |
| `LITELLM_PLAYTEST_MODEL` | Blind solver alias. Defaults to `external/sonnet-5-5` when the primary is the Opus default. A failed routine playtest can get one fresh retry per candidate. Use the primary alias to keep all role calls on the same model. |
| `LITELLM_COMPLEX_MODEL` | Optional specialist alias such as `external/gpt-6.1-sol` for hard hybrid revisions after blind playtest feedback. Leave unset to keep revisions on the primary model. |
| `LITELLM_TUTOR_MODEL` | Small, fast alias for the walkthrough chat tutor (`POST /api/tutor`). Defaults to `external/haiku-5-5`. The tutor only works with a live connection. |
| `UNDERLOCK_TUTOR_DAILY_CAP` | Maximum tutor questions per day across all players (positive integer; default 500). |
| `LITELLM_CONCURRENCY` | Model-call cap for the workshop and evaluation (maximum 2; default 2). |
| `UNDERLOCK_CANDIDATES=2` | Try two isolated candidates in parallel within one shared generation budget. The default is one. |
| `LITELLM_LOG_USAGE=1` | Print aggregate calls/tokens and provider-reported cost fields, not prompts or keys. Missing cost is unknown. |
| `UNDERLOCK_OFFLINE=1` | Skip gateway configuration and play the included puzzle bank. |
| `PORT` | Local production HTTP listener; defaults to 4173. |

Live generation runs when you request a puzzle. Live work across the server and evaluation commands shares an exclusive local lease (loopback port 48173), so stop the live app before running a measured experiment. Recorded paired experiments use their configured single model. Camera and sound preferences are stored in the browser. Gameplay and puzzle preferences stay in the local server session.

## Architecture

- `shared/public.ts` defines the public machine protocol. `shared/challenge.ts` and `shared/drift.ts` define Studio and movement data. Hidden machine rules, credentials, and evaluation cases stay outside the browser.
- `server/schema.ts` and `server/engine.ts` validate a bounded declarative transition table, find reachable goals, reject initial or one-step wins, identify reset-dependent states, and detect structural reskins under node/action renaming. Before playtesting, the verifier checks that sequence puzzles require order-sensitive controls and that routing puzzles have a route choice that changes progress. The same runtime serves both built-in machines, 3D play, and tool-driven testing.
- `server/agents.ts` constructs independent designer and blind sessions. The blind agent receives public observations and can inspect, act, or reset; its claim of solving is checked against the engine. Revision receives one candidate-local diagnostic and starts a fresh playtest. A verified hybrid must show a different effect from the same token action after one route change, with an observable outcome that advances toward a win and no winning path that skips either mechanic.
- `server/challenge.ts`, `server/deduction.ts`, and `server/assembly.ts` power Studio. Code builds the board from a seed (a model supplies only a theme), deterministic checks prove a unique board, and a solver given tools that filter and route for it checks it; that solver is tool-assisted, not blind. The server checks its answer and keeps the walkthrough behind a hint or a player solve. `server/trial.ts` verifies each stage before publishing a route. `server/coach.ts` can phrase a nudge from public clue counts and uses a deterministic fallback.
- `server/workshop.ts` owns player sessions, difficulty and variety, the next-puzzle slot, and cancellation. Preparing can't open a newly filled slot; opening uses the current puzzle ID and one ready token. The model cap tracks unsettled transports even when their deadline has expired.
- `client/` builds the procedural Three.js workbench, native controls, and field notes. See [DESIGN.md](DESIGN.md) for the visual and interaction rationale.

## Security

Every piece of text near the tutor is treated as untrusted, including the puzzle written by a model. `server/tutor-guard.ts` normalises and classifies each message, and blatant injection attempts get a fixed refusal with no model call. Prompts wrap data in per-request random delimiters with a canary token; replies that leak the canary or system prompt are replaced. Chat history is kept on the server (client history is ignored). Limits apply per room, per address and globally, plus a daily cap, a circuit breaker and lockouts after repeated blocked messages. Red-team tests are in `tests/tutor-security.test.ts`.

## Verify and evaluate

```sh
npm run check
npm test               # Node tests, including tutor security and engine property tests
npm run build
npx playwright install chromium   # once when the browser is not already installed
npm run test:e2e       # Playwright, offline; includes the contrast test
npm run eval:fixture
```

(Node tests: 251; browser suite 111 passing.) The fixture run exercises pairing and denominator logic with scripted responses; it is **not** a live AI measurement. After explicit approval for paid gateway calls:

```sh
node scripts/eval.ts --smoke --out submission/eval-hybrid-local.json
npm run eval:live -- --out submission/eval-paired-local.json
node scripts/eval.ts --rubric --out submission/eval-rubric-local.json
```

Use a new output filename each time; the runner reserves it before paid calls and publishes the completed artifact without overwriting prior evidence. The live smoke has a separate pool of briefs and requires one real verifier- and blind-tested hybrid candidate. The paired run freezes the brief/settings and source hashes before requests: three held-out briefs, 12 action steps per evaluator, same model and limits, fresh sessions for each arm. Both arms must pass the same deterministic eligibility checks for the current brief and differ structurally from the starter machines. Missing or invalid drafts count as failures. Reports retain outcomes, hashes, and safe diagnostic codes, not candidate rules, transcripts, or keys. The recorded paired run solved 3/3 first drafts versus 2/3 final drafts; both arms solved every eligible draft. See the [recorded results](evaluation/results/live-paired.json) for the interpretation and exact source snapshot.

The [rubric comparison](evaluation/results/live-rubric.json) ran the same design briefs through Underlock and one-shot general chat on a recorded snapshot before the bank was added. Fresh blind sessions applied the same scoring rules and action limits to both arms.

## Course handoff

To produce a source-only ZIP with an allowlist and secret scan (requires the standard `zip` and `unzip` CLIs):

```sh
node scripts/package.mjs
```

The default output is `submission/underlock-current.zip`. If it already exists, run `node scripts/package.mjs submission/underlock-next.zip` to write to a new path. The archive excludes local credentials, dependencies, developer/runtime state, and prompt history. Review and submit genuine prompt history separately.
