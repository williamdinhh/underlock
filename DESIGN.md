# Design

## Source of truth

**Active — 2026-12-15.** Underlock’s product and visual contract. The game opens on the current puzzle. The workshop uses a shared cream and slate palette on flat surfaces: depth comes from space and light fills, with 1px borders only on controls and the outer card. References the [browser tests](tests/ui.workshop.spec.ts). Values marked *proposed* are new and not yet built or tested.

## Brand

**Underlock · Puzzle Workshop.** A quiet tabletop workshop: warm paper and slate-blue enamel, with restrained gold. Flat, minimal and precise rather than arcade-like or decorative; the 3D machine is the only rich object on the page. The name and the current machine explain what the screen is; status labels report actual events.

## Product goals

- Give the screen one job: let the player discover the current machine's hidden rule. Make the machine the visual focal point and its objective the reading entry point.
- Put controls and the latest observation together. Keep a visible exact reading for each part and an ordered record for people who want to compare experiments.
- Keep the current puzzle playable during generation. A direct New puzzle request opens the verified result when it arrives. A prepared bank puzzle opens when the player chooses it. Keep each private rule behind the appropriate reveal.
- Keep the camera fixed in either tabletop or first-person view. Native controls support players who cannot use the 3D view.

## Drift Courier

Movement games offer different kinds of reasoning. Bloxorz asks the player to plan a piece’s orientation and switch use. Pathi lets the player set up a route and watch a ball follow it. Teleport Jumper makes the player decide where to spend limited movement resources. Underlock takes the short action-to-feedback cycle and the finish-line goal from this research. [Bloxorz](https://www.coolmathgames.com/0-bloxorz) · [Pathi](https://www.coolmathgames.com/0-pathi) · [Teleport Jumper](https://www.coolmathgames.com/0-teleport-jumper/body)

The movement category uses original boards, art, and rules inside the same creation flow. Drift Courier uses glides and brakes, Switchback uses gate switches, and Echo reverses horizontal controls between the first and second beacons. Each style has its own palette and a visible readout for its active rule. Seven offline courses provide immediate play, and generated courses stay in the same workspace after verification.

## Personas and jobs

A new player needs a clear objective and an obvious experiment. A repeat player wants a different verified puzzle and control over next difficulty. A keyboard, phone, or graphics-limited player needs the same public information and actions. An evaluator can open a short, truthful description of the design and checking workflow.

## Information architecture

The largest surface is the workbench. An Objective strip (its label visually hidden) sits above a dedicated feedback row for the first experiment, latest response, and changed readings. The separate responsive 3D area stays clear of the feedback card as its text wraps. Native controls sit immediately below, with detailed history and exact signal states in Journal. Settings contains camera, sound, and generation preferences. New puzzle requests a verified replacement and reports generation in place. Puzzle Start opens as a dialog on the first visit and whenever the player chooses Find my puzzle. It is a six-question mini quiz (five scored, one preference) that recommends a level and puzzle type; type cards state what you do and the skill. A new puzzle is created only on request, never on page load. Later recommendations use actual play. Puzzle map opens a tab-scoped record of completed formats. Fullscreen keeps the objective, response, and controls together.

## Page structure

One main container aligns the masthead, objective, game surface, and controls, and every puzzle format reuses the same outer edges.

- **Top:** a deep masthead (64px) with the title, Journal, Settings and the gold Next puzzle action.
- **Lead-in:** one plain objective sentence with difficulty beside the title as muted text, then the feedback row (first experiment, latest response, changed readings).
- **Middle:** the 3D stage, or the board of the current format, with its controls directly beneath.
- **Bottom:** part signals and the Journal disclosure, on demand.

- **Reading order:** masthead, Objective, feedback row with move count, stage, controls, part signals and Journal on demand. Do not reorder on phone; only the widths change.
- **Visual weight order:** the machine first, the Objective second, the latest response third, the gold action fourth. Everything else is quiet oat and cream.
- **Stage:** the largest single block, with at least 24px clear space from the feedback row at every width. Desktop bounds the canvas to `clamp(304px, 46dvh, 560px)`. Tablet and phone use width-responsive bounds. The first experiment remains in the feedback row, so it is available above the canvas.
- **Controls and observation are one unit:** keep them in a single group with 8px internal gaps and 24px above and below, so cause and effect read together.
- **Part signals sit on the same grid:** one plain list, name left, state and value right, aligned to the container edges.
- **One idea per section:** each section has one label (system sans, 14px, sentence case, muted) and one job. If a section needs a second heading, split it or cut it.
- **No decorative panels:** a section earns a surface fill (oat or mist) only when it holds an interaction or the latest observation. Everything else sits on cream with space around it.

## Design principles

1. **Look, try, read.** Favor the machine silhouette and the goal. Keep each action with its feedback. Delete labels, repeat indicators, and generic panels before adding new ones.
2. **Align, then space.** Use one grid and container. Group related content with smaller gaps; separate sections by space. Look at the screen at a glance and at narrow widths before calling it finished.
3. **Surface real state.** Selected controls have a check mark as well as the accent. Render passive numeric signals visibly even when the 3D shape looks the same. Use brief, actual queue labels rather than imaginary progress percentages.
4. **Keep the optional work optional.** The 3D stage is a way to act, not a prerequisite. Native controls remain available when WebGL is missing. Without JavaScript, the styled page still describes Underlock, how to play, and the starter objective; interactive play requires JavaScript.
5. **One focal point, one accent.** The eye lands on the machine, then the Objective, then the single gold action. If two things compete, quiet one of them.

## Design slop checklist

Twenty tells of generated, over-decorated UI. The interface must pass every one; check this list before shipping a screen.

1. **Tags and pills:** none. Status and recommendations are plain text (a recommended format card says so in a sentence, not a badge).
2. **Italics:** none. Emphasis is weight 600.
3. **Decorative serif:** none. One system sans family.
4. **Letter-spacing:** none, negative or positive, on any text.
5. **Over-detailed UI:** no glows, highlights, texture or ornament; the 3D machine is the only rich object.
6. **Dividers:** only the line under the Studio tabs (the masthead is a fill, not a line). Everything else is separated by space or a light fill.
7. **Colour shades and opacities:** the eight tokens above plus one line colour and one error colour. No `color-mix`, no alpha tints (except the dialog scrim and shadow).
8. **Boxes inside boxes:** one border level, the outer card (stage, boards, dialogs). Inner clues, statements, grids and hints are light fills with no border; a 1px border appears only on a control.
9. **Over-detailed diagrams:** none. Page structure is described in bullets, not drawn.
10. **Verbose text:** every line carries information. No helper sentences that restate the screen (the riddle boards open with no instructions line; hints show once).
11. **Code breadcrumbs:** no `Logic riddle · hard · Workshop bank` style lines. Source appears as one plain origin sentence built from the checks that actually ran, never as a dotted breadcrumb.
12. **Section numbering:** none on headings. Clue and statement numbers stay as plain numerals because feedback refers to them.
13. **Eyebrows:** no small label above a heading. A label a screen reader needs (the Objective, the response label) is visually hidden.
14. **Dithering and grain:** none. Surfaces are flat fills.
15. **ASCII images:** none; no box-drawing diagrams in the UI or here.
16. **Squircles:** none. Plain rounded rectangles at the radii below.
17. **Mono fonts:** none. Digits that must align use tabular figures of the same sans family, including the five-digit code.
18. **ALL CAPS:** none, in CSS or in source text. Sentence case everywhere.
19. **Gradient backgrounds:** none, of any kind (linear, radial or conic). The stage is a flat mist fill with no grid.
20. **Periods in titles:** headings and dialog titles never end in a period.

## Visual language

Colors are authored in OKLCH in the [shared stylesheet](client/styles.css). The 3D renderer samples the same colors through an sRGB canvas; physically lit materials can render lighter or darker. The names supplied in an action still identify parts, but model-supplied swatches do not override the workshop palette.

| Token | OKLCH | Use |
| --- | --- | --- |
| Cream | `oklch(0.962 0.014 85)` | Main page and on blue text |
| Oat | `oklch(0.924 0.026 85)` | Controls and quiet raised surfaces |
| Ink | `oklch(0.319 0.019 50)` | Main text, particularly on mist and gold |
| Muted | `oklch(0.500 0.022 52)` | Secondary text on cream or oat |
| Blue | `oklch(0.523 0.058 248)` | Structural lines, enamel, and blue family links |
| Deep | `oklch(0.451 0.051 249)` | Masthead, links, and visible focus |
| Mist | `oklch(0.900 0.020 241)` | Soft stage and observation fills |
| Gold | `oklch(0.821 0.113 83)` | Main action and selected state only; use ink on top |

Aim for about 70% cream/oat, 20% structural blue and mist, and under 10% gold. No pure white, black, red, gold text on cream, small blue text on oat, or small gold text on deep. One solid line colour (`oklch(0.870 0.020 85)`) draws the outer card; control outlines use Blue; the one error colour (`oklch(0.450 0.130 28)`) marks a broken clue or text error. No texture: the 3D stage is a flat mist fill. Use space and surface lightness to establish depth. A soft ink shadow is reserved for dialogs and the out-of-flow alert; the physical model has one feathered contact shadow. Where decorated corners are nested, reduce the inner radius by its inset rather than using equal radii.

- **Type:** one system sans family everywhere (`ui-sans-serif, system-ui, -apple-system, Segoe UI`), also for digits. No italics, no serif, no mono (the five-digit code uses tabular figures of the same sans), and no negative or positive letter-spacing on any text. Counters use tabular figures. Body and controls use 16px at about 1.55 line-height; limit long prose to around 70 characters when room permits. Weights 400, 500 and 600 only. Pictograms use one simple stroke weight.
- **Type scale:** machine, assembly, and code titles use 40/48 desktop and about 28/36 on phones; Objective sentence 20/30; body and controls 16/25; labels and counters 14/20 in sentence case, muted. Four sizes only. Hierarchy comes from size, weight, and position, not extra colors.
- **Spacing:** 4, 8, 16, 24, 32, 48, 64, and 96px. Target dimensions and rendered 3D geometry are not spacing increments.
- **Spacing rhythm:** 8px between a label and its content, 16px between items in a group, 24px between groups, 48px between sections on desktop and 32px on phone. Larger gaps always mean a bigger conceptual break.
- **Surfaces and depth:** cream is the page, oat is a quiet inner fill, paper is a card, and mist is the base of the workbench. Surfaces are flat: no gradients, no grain, no glows, blur, text-shadow or inner highlights. 1px borders only where a control needs one (buttons, fields, selects) and on the outer card; otherwise separate by space and a light fill. One soft shadow is allowed on dialogs. Radii: 16px cards, dialogs and stage; 12px inner panels; 8px controls; nested radius is outer minus padding. Clues and status stay visually quieter than the active board.
- **Motion:** The workbench reveals each new puzzle with a short mask. Move digits roll on confirmed actions, and Completion draws a check and briefly scatters square particles. True 3D pointer tilt stays subtle, and Inspect parts spreads the components for a clearer view. These effects preserve hit testing and disable motion when the player requests reduced motion. Synthesized sound is opt-in.

## Motion rules

A short set that matters most. Each effect answers what changed, where it went, or what can be done next. Everything has a static equivalent under reduced motion.

- Keep UI animations under 300ms. A 180ms select feels faster than a 400ms one.
- Things entering or leaving use ease-out. Things moving on screen use ease-in-out. Use a custom curve such as `cubic-bezier(0.645, 0.045, 0.355, 1)` over built-ins.
- Entrances start at scale 0.95 with opacity 0, never at scale 0.
- Buttons scale to 0.97 on `:active`.
- Numbers roll like an odometer instead of swapping (move counter, exact 0–3 readings).
- Groups stagger (about 70ms) instead of animating as one block.
- Crossfades that feel off get 2px of `filter: blur()` during the swap.
- No hover animation on play controls, and none on anything the arrow keys move.
- Wrap hover effects in `@media (hover: hover) and (pointer: fine)`.
- Use `will-change: transform` only on the element that is animating, only while it animates.

**Effects in play:** new-puzzle mask reveal, odometer move digits, completion line-draw check with square particles, subtle 3D tilt, Inspect parts exploded view, toast open and close. Candidates, in order: status text swaps (queued, preparing, ready), skeleton loader that names what is loading, error shake paired with text. Skip the arcade effects: liquid, gooey, glitch, venom button, spiral gallery, dither.

## Components

- **Masthead and objective:** a flat deep fill 64px tall with cream text and equal padding around the gold primary action, a semibold sans page title, and a plain-language objective. Difficulty is plain muted text beside the title. Actual difficulty stays separate from next difficulty. The status label is visually hidden.
- **Navigation and forms:** 44px text buttons with 8px radius (Create a puzzle is outlined); flat underline tabs in Studio; 1px bordered 44px fields; cards are paper with a 1px border and a deep border on hover (hover-capable pointers only). Gold marks only the primary action and the selected control.
- **Workbench:** a pale field framing the blue and cream machine at a fixed three-quarter angle. Engraved and raised marks help identify similar parts; labels and the native controls provide names. Gold highlighting is reserved for a selected part, not hover or energized parts.
- **Walkthrough:** an optional practice gate exercises the same 3D renderer, response popup, hints, reset, and journal. Its controls demonstrate cause and effect without touching the active round. Reduced motion preserves the clues and controls.
- **Controls and observation:** native controls with a visible focus ring and at least 44px targets. Reset and Hint remain nearby. The authoritative observation and move count sit together above the 3D stage; a solve uses text and a check mark.
- **Part signals:** a plain readout with no nested cards. Every part shows state text and its exact value from 0 to 3. The readout is not contingent on WebGL.
- **How to play:** one short guide per puzzle type, written from templates (an optional designer line passes a server filter first). Most boards use a collapsible panel that is open on the first visit to a type; riddles use a header popover so the grid keeps its place.
- **Create panel:** leads with one Next for you card (a recommended type and level from a small per-browser play tally and the quiz) with Play this as an explicit action; the type cards follow, and Brain teaser, Load a machine and Design an idea sit in a collapsed Bring your own. Nothing is generated until the player acts.
- **Journal and Next puzzle:** the journal holds a bounded chronological log and signal readings. The shared completion panel gives the next action for the current mode. Puzzle map separately shows what the player has completed in this browser tab.

## Accessibility

Target WCAG 2.2 AA, not a certification claim. Text pairs must reach 4.5:1, or 3:1 for large text; meaningful icons and control outlines target 3:1. Check the actual authored palette, not the approximate hex references. Tab reaches a skip link and every action or disclosure. Visible focus uses deep blue on light surfaces and mist on the deep masthead; focus and gold selection are distinct. On puzzle change, focus moves to the next machine heading. Report new observations through a polite status and preserve meaning in forced colors and reduced motion. Use shapes, names, text, and numeric values in addition to hue.

- **Verified pairs (tests/ui.contrast.spec.ts, 1440px and 390px):** every visible text node, placeholder, input/select outline and focus ring on the workbench, dialogs, Create tabs, Mini Sudoku, movement, riddles and code boards.
- `--cream` on `--deep` (code board, masthead, completed panel) is about 6.6:1; `--ink` on `--gold` and `--mist` is well above 4.5:1; `--muted` on `--cream`, `--paper` and `--oat` stays above 4.5:1.
- Disabled controls use `--muted` on `--mist` (about 4.5:1) rather than opacity; placeholders use `--muted`.
- Focus rings are `--deep` on light surfaces and `--cream` on the code board; scratch-pad checkboxes keep `--deep` because they sit on paper chips.
- Movement board marks use ink on amber and white on the darkened blue (`#2f6f86`), so symbols never rely on hue alone.

## Responsive behavior

Desktop uses one 1140px maximum container with 48px gutters, decreasing to 24px and then 16px. On a phone, controls use full-width rows. Some projected labels are hidden, and every part name and signal remains available through native controls and Journal. Verify the browser layout at 1440×900, 390×844, and 320px width.

- **Workbench order stays fixed:** the objective, feedback, stage, and controls keep the same sequence. Small puzzle boards can bring their move controls immediately below the playfield.
- **Phone:** the masthead uses a compact mark, tool icons, and the next-puzzle action. The objective and feedback stack, the stage scales with the available width, and the native controls wrap to full-width rows. Journal stays available from the masthead.
- **Text wrapping:** feedback text wraps inside its row and never overlaps the stage.

## Interaction states

- **Loading and fallback:** name what is loading and offer retry for transport errors. If WebGL is unavailable, show plain notice and keep the controls and exact signals. The static HTML guide is a separate no-script fallback.
- **Playing:** authoritative results update the scene, visible signal reads, and field notes. A selected control is also identified with a check. Hint and Reset do not ask a model.
- **Generation:** a status and actual current stage explain what is happening. Pending gameplay controls are guarded against double submission, but background generation never disables play. Direct creation opens a verified result. Bank preparation offers Open ready puzzle. Failed generic generation can fall back to a labeled bank puzzle.
- **Solved:** announce completion in a dismissible panel while preparation continues. Keep the completed machine visible, preserve the latest response, and keep Reset accessible after dismissal.

## Interaction rules

- Disable a submit button while its request runs and change its label, so a double click cannot send twice.
- Give small icon buttons a 44px hit area with a pseudo-element (`position: absolute; inset: -10px`), so the icon can stay small.
- Set `aspect-ratio` (or width and height) on every image so the page does not jump as it loads.
- Wrap inputs in a `<form>` with `onSubmit`, so Enter submits (Puzzle Start).
- Validate on blur or submit, not on every keystroke.
- When a request fails, show what happened and a retry button, never an endless spinner or blank screen.
- Pause toast timers on hover and while the tab is hidden.
- Use a 1200×630 capture of the actual workbench for the Open Graph image.

## Content voice

Use short, curious, concrete language: “Try a control, then note what changes.” Prefer descriptions of effects to explanations of hidden causes. Say “Hint,” “Field notes,” and “Blind playtest” (only for riddles and generated machines; code-built boards say “tool-assisted check”), not “AI magic.” Show one plain origin line (AI-designed, built by code from a seed, hand-written, or player-supplied) and name the checks that actually ran. Do not duplicate an observation as another live announcement.

## Attention and persuasion

Six ideas that shape the page, each tied to something Underlock already does.

- **Visual hierarchy:** the eye goes to the biggest thing first, so that is the machine.
- **Hick’s law:** fewer choices mean faster picks. One primary action, a short control list, and Puzzle Start asks one favorite and one starting challenge level.
- **Von Restorff effect:** the one different thing is remembered, so gold appears only on the main action and the selected part.
- **Zeigarnik effect:** the hidden rule is the open loop. Field notes show progress without revealing it.
- **Goal-gradient effect:** people lean in as the finish nears, so show real generation stages and changed readings, never a fake percentage.
- **Peak-end rule:** the solve moment and the Next puzzle panel are what players remember. Keep both calm and clear.

**Honesty line:** use curiosity, a head start (the first experiment is pre-framed), and small commitments (two choices before the first puzzle). Never use invented scarcity, urgency, streak-loss warnings, fake counts, or made-up testimonials.

## Implementation constraints

React owns the accessible controls, dialogs, and server snapshots. A direct Three.js renderer owns hit-testing, projected labels, the tabletop and first-person cameras, and demand-only frames. The Web Audio cues use generated oscillators. Shared CSS links from the HTML entry so the no-script guide is styled. Use dynamic viewport units for viewport-relative height. Node serves the built assets. Test via `npm run check`, `npm run build`, and `npm run test:e2e`.

**Redesigned flat 2026-12-15 per owner feedback.** **Verified for the current theme:** typecheck and production build, 251 Node tests, and 110 passing Chromium tests. The browser checks cover the authored OKLCH contrast pairs, visible focus and 44px targets at phone widths, reduced motion, the styled no-script guide, actual pointer and touch play on both seed mechanics, and equivalent exact readings with WebGL disabled.

**Verification scope:** the browser suite covers responsive framing, feedback clearance, touch and keyboard play, reduced motion, and the Puzzle Start dialog. Check the deployed share preview when a public URL is available.

## Open questions

- [ ] Owner: try the first two puzzles unaided and give feedback on legibility and the fun of discovering each rule.
- [ ] Owner or accessibility reviewer: verify with assistive technology, 200% browser zoom, and a wider browser matrix. Local Chromium verification is not a certification.
- [ ] Owner: on wide desktop screens, keep the single column or move to a stage on the left and feedback, controls, and signals in a right rail? The right rail keeps action and result closer but changes the current order.
- [ ] Owner: may the solve moment exceed the 300ms UI limit, since it is the peak of the experience?
- [ ] Engineer: check framing and animation across the wider browser matrix.
