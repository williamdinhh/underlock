# Underlock · Puzzle Workshop

Underlock is a locally served 3D puzzle lab. Try a control, see what changed, and work out the machine's hidden rule. Starter machines, six Expert bank machines, seven movement practice courses, and three Mini Sudoku grids are playable without a model. When LiteLLM is configured, a designer composes original puzzles and a separate blind agent tries to solve them using the same public actions as the player.

## Run it

Prerequisite: **Node.js 22.18+** and npm. From this directory:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:4173**. `npm start` builds the client and starts the server; it does not need credentials or charge for startup. To force the offline library even if a local key already exists, run `UNDERLOCK_OFFLINE=1 npm start`. For development, run `npm run dev` and open the same address. It watches and rebuilds the UI and restarts Node when server code changes; reload the browser after a rebuild. Only the Node server serves files in either mode.

On a first visit, **Puzzle Start** lets you choose a puzzle type and starting difficulty. Later recommendations adapt to your play. You can skip it or retake it through **Find my puzzle** in the workspace. The Objective strip states the goal. **Try** runs a useful opening experiment, and later responses appear alongside the changed parts. **How to play** opens a playable practice gate with animated controls, hints, reset, and a journal. You can use fullscreen or play with native buttons and no WebGL.

**Create a puzzle** opens inline options. Choose a format or select **Surprise me** with a rank. **New puzzle** starts a fresh agent run at the adaptive or manually selected rank. New puzzle and Surprise me retry rejected drafts and temporary errors and reconnect once if the session expires. If a fresh puzzle is still unavailable, they open a checked workshop-bank puzzle and identify it as such. The current puzzle stays playable while the app prepares its replacement. **Browse bank** opens preset puzzles when offline.

| Rank | What can open |
| --- | --- |
| Hard | A logic or truth-and-lies riddle, movement puzzle, spatial arrangement, or 3D machine. |
| Expert | A logic or truth-and-lies riddle, movement puzzle, five-digit deduction board, spatial arrangement, or 3D machine. |
| Master | A larger logic or truth-and-lies riddle, two dependent locks, or an escape route from assembly to a 3D station. |
| Impossible | Three verified stations. Two linked locks, or a code board and assembly in either order, lead to a first-person exit. |

The code and assembly boards have one solution and at most eight submitted guesses per station. In linked locks, the first solution supplies the digit set for the second. After a hint, the **Clue coach** can compare your code with one public clue without using a guess. Open the spoiler walkthrough when you want to see the visual deductions and solver replay. The 10–15 minute goal for Impossible applies to human solving and still needs player timing.

Generated 3D machines can use different bench constructions and control arrangements. Assembly puzzles use either a two- or three-column grid. Each new assembly has an essential clue that links three pieces and requires choosing which of two conditions holds. Assembly hints react to the current placements and can narrow a piece to a row or identify one position. **Reset board** clears the placements and leaves the puzzle’s used guesses and hints counted. Code boards, linked locks, and escape stages have distinct visual treatments.

Select **Create a puzzle → Mini Sudoku** for three preset 4×4 grids with a unique solution each. The number pad and keyboard both work, and hints use the current grid. The completion panel shows the next action when you solve a puzzle. **Puzzle map** marks each type you have completed in the current browser tab, including across a refresh in that tab.

**Logic riddle** (Create a puzzle → Logic riddle) is the "who owns the fish" family: a designer agent writes a themed story and clues, a deterministic checker proves exactly one solution and removes redundant clues, and a separate blind solver agent must crack it from the clue text alone. You fill a grid, check which clues your grid breaks, and get progressive hints. Offline, three handcrafted riddles are available.

**Truth and lies** (Create a puzzle → Truth and lies) is a knights-and-knaves riddle: everyone either always tells the truth or always lies, and each person makes one statement. A designer agent writes the story and statements, a deterministic checker proves exactly one consistent assignment, and a blind solver agent must crack it from the text alone. You pick each person's type, see whose statement conflicts with your picks, and get progressive hints. Offline, three handcrafted riddles are available.

**Brain teaser** accepts pasted clues and an optional private answer. **Load a machine** accepts a declarative Underlock JSON puzzle. **Design an idea** builds and blind-tests a new machine from a short brief. The Brain teaser tab also has an offline example.

**New puzzle** and **Surprise me** treat movement as one puzzle family at Hard and Expert and skip it after a movement round. In Drift Courier you glide until a wall, brake, or closed gate stops you. In Switchback you walk across switches that swap which gates are open. In Echo, left and right reverse after the first beacon and return to normal after the second. The steering pad shows the effect of each horizontal arrow during the swap. All three use arrows or on-screen buttons and have one-move hints. Use the **Movement puzzle** card inside **Create a puzzle** to choose this category. Seven practice courses are available there offline. Fresh courses open only after a deterministic check and a separate blind playtest.

In the quiz, **Sequence** means order, **Routing** means paths, **Hybrid** combines clues, and **Balance** means adjusting a reading. The quiz suggests a format and a starting difficulty. You can choose another format or set a different Surprise rank directly. The hand-authored offline bank includes puzzles with shortest paths of 10–12 moves.

Adaptive difficulty uses recent attempts, hints, and solve times. Two quick, clean solves can raise the recommendation. Taking longer alone never lowers it. Machine timing starts on the first move, and standalone code and assembly timing starts when the verified board is ready. Multi-stage board times are excluded from the recommendation.

## Enable live generation

Copy `.env.example` to `.env` only if you do not already have a local file. Set `LITELLM_BASE_URL` to your LiteLLM-compatible chat base URL (including `/v1` if your provider uses it) and `LITELLM_API_KEY` to your own key. Do not share the local file. Set `LITELLM_MODEL` to a Chat Completions alias that supports tool calls. The default alias is `external/opus-5-5`, chosen because puzzle design benefits from a stronger model; `external/sonnet-5-5` also passed the [December 12 live tool-call check](evaluation/results/live-hybrid-review-fixes.json). Other accounts may need a different configured alias.

| Optional variable | Purpose |
| --- | --- |
| `LITELLM_PLAYTEST_MODEL` | Blind solver alias. Defaults to `external/sonnet-5-5` when the primary is the Opus default. A failed routine playtest can get one fresh retry per candidate. Use the primary alias to keep all role calls on the same model. |
| `LITELLM_COMPLEX_MODEL` | Optional specialist alias such as `external/gpt-6.1-sol` for hard hybrid revisions after blind playtest feedback. Leave unset to keep revisions on the primary model. |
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
- `server/challenge.ts`, `server/deduction.ts`, and `server/assembly.ts` power Studio. The designer proposes a seed, deterministic checks prove a unique board, and a fresh solver uses tools that work from public clues. The server checks its answer and keeps the walkthrough behind a hint or a player solve. `server/trial.ts` verifies each stage before publishing a route. `server/coach.ts` can phrase a nudge from public clue counts and uses a deterministic fallback.
- `server/workshop.ts` owns player sessions, difficulty and variety, the next-puzzle slot, and cancellation. Preparing can't open a newly filled slot; opening uses the current puzzle ID and one ready token. The model cap tracks unsettled transports even when their deadline has expired.
- `client/` builds the procedural Three.js workbench, native controls, and field notes. See [DESIGN.md](DESIGN.md) for the visual and interaction rationale.

## Verify and evaluate

```sh
npm run check
npm test
npm run build
npx playwright install chromium   # once when the browser is not already installed
npm run test:e2e
npm run eval:fixture
```

The fixture run exercises pairing and denominator logic with scripted responses; it is **not** a live AI measurement. After explicit approval for paid gateway calls:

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
