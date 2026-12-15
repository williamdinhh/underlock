import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCandidateDraft } from "../server/agents.ts";
import { createGame, UnknownActionError, validateSpec } from "../server/engine.ts";
import type { PuzzleSpec } from "../server/schema.ts";
import { hybridFixture, seeds, switchboard, tokenMachine } from "../server/seeds.ts";
import { starterFor } from "../server/starters.ts";

function verified(spec: unknown) {
  const result = validateSpec(spec);
  assert(result.ok, !result.ok ? result.findings.join(" ") : undefined);
  return result;
}

const pressSequence = ["seat-amber", "seat-cobalt", "press", "seat-cobalt", "press"];
const switchSequence = ["route-west", "send", "route-east", "send"];

test("seed shapes validate, use the same runtime, and have distinct transition signatures", () => {
  assert.deepEqual(seeds.map((spec) => verified(spec).shortestPath), [5, 4]);
  assert.notEqual(verified(seeds[0]).signature, verified(seeds[1]).signature);
  for (const [spec, sequence] of [[tokenMachine, pressSequence], [switchboard, switchSequence]] as const) {
    const room = createGame(spec);
    assert(!room.inspect().observation.solved);
    const outcomes = sequence.map((action) => room.act(action));
    assert(outcomes.slice(0, -1).every((game) => !game.observation.solved));
    assert(outcomes.at(-1)!.observation.solved);
    assert.equal(room.inspect().actionsTaken, sequence.length);
    assert.deepEqual(room.act(sequence[0]!), room.inspect(), "solved games cannot be advanced accidentally");
  }
});

test("all calibrated starters match their mechanic and difficulty bands", () => {
  const difficulties = ["easy", "medium", "hard", "expert"] as const;
  const expected = { sequence:[3,5,7,9], routing:[2,4,6,8], hybrid:[2,4,6,8], balance:[3,5,7,9] } as const;
  for (const mechanic of ["sequence", "routing", "hybrid", "balance"] as const) {
    const distances = difficulties.map((difficulty) => {
      const draft = checkCandidateDraft(starterFor(mechanic,difficulty),{mechanic,difficulty});
      assert(draft.ok, !draft.ok ? draft.findings.join(" ") : undefined);
      return draft.checked.shortestPath;
    });
    assert.deepEqual(distances, expected[mechanic]);
  }
});

test("Balance rejects a decorative gauge or a winning path without a fall", () => {
  const brief = {mechanic:"balance",difficulty:"easy"} as const;
  const decorative = structuredClone(starterFor("balance","easy"));
  for (const node of decorative.nodes) node.signals = {...node.signals,gauge:2};
  assert.equal(verified(decorative).balanceWitness,false);

  const bypass = structuredClone(starterFor("balance","easy"));
  bypass.nodes.find(({id}) => id === "empty")!.moves!.seal = "bypassOne";
  bypass.nodes.push(
    {id:"bypassOne",signals:{gauge:1},moves:{seal:"bypassTwo"}},
    {id:"bypassTwo",signals:{gauge:2},moves:{seal:"sealed"}},
  );
  assert.equal(verified(bypass).shortestPath,3);
  assert.equal(verified(bypass).balanceWitness,false);
  const result = checkCandidateDraft(bypass,brief);
  assert.equal(!result.ok && result.code,"balance-missing");
});

test("the expert balance starter changes pump and vent effects after switching circuits", () => {
  const game = createGame(starterFor("balance","expert"));
  assert.equal(game.act("pump").observation.signals.gauge,1);
  assert.equal(game.act("seal").observation.solved,false);
  for (const action of ["pump","vent","vent"]) game.act(action);
  const changed = game.act("seal").observation;
  assert.equal(changed.signals.gauge,0);
  assert.equal(changed.signals.primer,1);
  assert.equal(game.act("pump").observation.signals.gauge,2);
  game.act("pump");
  assert.equal(game.act("vent").observation.signals.gauge,1);
  assert.equal(game.act("seal").observation.solved,true);
  assert.equal(game.reset().observation.signals.gauge,0);
});

test("the first press charges the receiver and changes which token can catch", () => {
  const room = createGame(tokenMachine);
  assert.equal(room.act("seat-cobalt").observation.signals.receiver, 0);
  room.act("seat-amber");
  room.act("seat-cobalt");
  const firstPress = room.act("press").observation;
  assert.equal(firstPress.solved, false);
  assert.equal(firstPress.signals.receiver, 0);
  assert.equal(firstPress.signals.charge, 2);
  const amber = room.act("seat-amber").observation;
  assert.equal(amber.signals.receiver, 0);
  assert.equal(amber.signals.charge, 2);
  const cobalt = room.act("seat-cobalt").observation;
  assert.equal(cobalt.signals.receiver, 1);
  assert.equal(cobalt.signals.charge, 3);
  assert.equal(room.act("press").observation.solved, true);
});

test("legal no-ops show useful evidence; illegal actions do not change the room", () => {
  const room = createGame(tokenMachine);
  const start = room.inspect();
  assert.throws(() => room.act("NOT_A_PUBLIC_ACTION"), UnknownActionError);
  assert.deepEqual(room.inspect(), start);
  const ineffective = room.act("press");
  assert.deepEqual(ineffective.observation.signals, start.observation.signals);
  assert.equal(ineffective.observation.message, "No visible change.");
  assert.equal(ineffective.actionsTaken, 1);
  assert.deepEqual(ineffective.log, ["Engage press · No visible change."]);
  assert.equal(room.act("seat-cobalt").observation.message, "Cobalt slipped through. The receiver is still empty.");
});

test("hints are explicit and reset clears progress, hints, and action tape", () => {
  const room = createGame(tokenMachine);
  const start = room.inspect();
  assert(!JSON.stringify(start).includes(tokenMachine.hint));
  const hinted = room.hint();
  assert.equal(hinted.hintsUsed, 1);
  assert.equal(hinted.actionsTaken, 0);
  assert.deepEqual(hinted.log, [`Hint · ${tokenMachine.hint}`]);
  assert.equal(room.act("seat-amber").observation.signals.receiver, 1);
  assert.deepEqual(room.reset(), start);
  const first = pressSequence.map(room.act);
  room.reset();
  assert.deepEqual(pressSequence.map(room.act), first);
});

test("controlled same token input produces different public effects after toggling a route", () => {
  const { hybridWitness, spec } = verified(hybridFixture);
  assert(hybridWitness);
  assert(!verified(tokenMachine).hybridWitness);
  assert(!verified(switchboard).hybridWitness);
  const room = createGame(spec);
  assert.equal(room.act("feed").observation.signals.slot, 0);
  room.reset();
  room.act("throw");
  assert.equal(room.act("feed").observation.signals.slot, 1);
  assert(room.act("release").observation.solved);

  // Merely changing the prior display is not sufficient: the same token must have a different effect.
  const displayOnly = structuredClone(hybridFixture);
  displayOnly.nodes.find((node) => node.id === "neutral")!.signals = { coin: 1, slot: 1 };
  displayOnly.nodes.find((node) => node.id === "rejected")!.signals = { coin: 1, slot: 1 };
  displayOnly.nodes.find((node) => node.id === "rerouted")!.signals = { route: 1, coin: 1, slot: 1 };
  assert(!verified(displayOnly).hybridWitness);
});

test("stranded reachable states are detected and recover with the regular reset", () => {
  const draft = structuredClone(tokenMachine);
  draft.nodes.find((node) => node.id === "ejected")!.moves = {};
  const result = verified(draft);
  assert.equal(result.strandedStates, 1);
  const room = createGame(result.spec);
  room.act("seat-amber");
  room.act("press");
  for (const id of pressSequence) assert(!room.act(id).observation.solved);
  room.reset();
  for (const id of pressSequence) room.act(id);
  assert(room.inspect().observation.solved);
});

test("no reachable win, initial win, and every one-action win are rejected", () => {
  const dead = structuredClone(tokenMachine);
  for (const node of dead.nodes) delete node.solved;
  assert.match((validateSpec(dead) as { findings: string[] }).findings[0]!, /reachable/);
  const instant = structuredClone(tokenMachine);
  instant.nodes[0]!.solved = true;
  instant.nodes[0]!.moves = {};
  assert.match((validateSpec(instant) as { findings: string[] }).findings[0]!, /initial state/);
  const shortcut = structuredClone(tokenMachine);
  shortcut.nodes[0]!.moves!.press = "open";
  assert.match((validateSpec(shortcut) as { findings: string[] }).findings[0]!, /two actions/);
});

test("bounds, unknown fields, references, colors and observation literals fail closed", () => {
  const invalid: ((spec: PuzzleSpec) => unknown)[] = [
    (s) => ({ ...s, unexpected: "hidden" }),
    (s) => ({ ...s, title: "a".repeat(33_000) }),
    (s) => ({ ...s, initial: "missing" }),
    (s) => ({ ...s, nodes: Array(33).fill(s.nodes[0]) }),
    (s) => ({ ...s, actions: Array(6).fill(s.actions[0]) }),
    (s) => ({ ...s, parts: Array(11).fill(s.parts[0]) }),
    (s) => ({ ...s, goal: "text\u202eflip" }),
    (s) => { s.parts[0]!.color = "red; color:black"; return s; },
    (s) => { s.actions[0]!.partId = "missing"; return s; },
    (s) => { s.nodes[0]!.moves!.press = "missing"; return s; },
    (s) => { s.nodes[0]!.moves!.unlisted = "open"; return s; },
    (s) => { s.nodes[0]!.signals = { fake: 1 }; return s; },
    (s) => { s.nodes[0]!.signals = { amber: 1.5 }; return s; },
    (s) => { s.nodes[0]!.signals = { amber: Infinity }; return s; },
    (s) => { s.nodes[0]!.signals = { amber: -1 }; return s; },
    (s) => { s.nodes[0]!.signals = { amber: 4 }; return s; },
    (s) => { s.nodes[0]!.id = s.nodes[1]!.id; return s; },
    (s) => { s.parts[0]!.position = [1, 9]; return s; },
    (s) => { s.parts[0]!.position = [...s.parts[1]!.position!]; return s; },
    (s) => { delete s.parts[0]!.position; return s; },
    (s) => { s.nodes.find((node) => node.solved)!.moves = { press: "clear" }; return s; },
  ];
  for (const adversary of invalid) assert.equal(validateSpec(adversary(structuredClone(tokenMachine))).ok, false);
});

function reskin(spec: PuzzleSpec, prefix: string): PuzzleSpec {
  const rename = (id: string) => prefix + "-" + id;
  return {
    ...spec, title: "Different title", initial: rename(spec.initial),
    parts: [...spec.parts].reverse().map((part) => ({ ...part, id: rename(part.id), label: rename(part.id), color: "#FFFFFF" })),
    actions: [...spec.actions].reverse().map((action) => ({
      ...action, id: rename(action.id), partId: rename(action.partId), label: rename(action.id),
    })),
    nodes: [...spec.nodes].reverse().map((node) => ({
      ...node,
      id: rename(node.id),
      signals: Object.fromEntries(Object.entries(node.signals ?? {}).map(([id, count]) => [rename(id), count])),
      moves: Object.fromEntries(Object.entries(node.moves ?? {}).map(([id, to]) => [rename(id), rename(to)])),
    })),
  };
}

test("signatures detect global renames, recoloring and list order without exposing identifiers", () => {
  const sample = verified(tokenMachine).signature;
  assert.equal(verified(reskin(tokenMachine, "verbatim")).signature, sample);
  const structurallyChanged = structuredClone(tokenMachine);
  structurallyChanged.nodes[0]!.moves!.press = "ejected";
  assert.notEqual(verified(structurallyChanged).signature, sample);
  assert.match(sample, /^[a-f0-9]{64}$/);
});

test("private nodes are absent on wire, snapshots are detached, and rooms are isolated", () => {
  const secret = "NEVER_SURFACE";
  const sample = structuredClone(hybridFixture);
  sample.nodes.find((node) => node.id === "latched")!.id = secret;
  sample.nodes.find((node) => node.id === "rerouted")!.moves!.feed = secret;
  const spec = verified(sample).spec;
  const browser = createGame(spec, { id: "public-test", source: "generated" });
  const blindTool = createGame(spec, { id: "public-test", source: "generated" });
  const otherRoom = createGame(spec);
  const exposed = [browser.inspect(), browser.act("throw"), browser.act("feed"), browser.act("release")];
  assert(!JSON.stringify(exposed).includes(secret));
  assert(exposed.every(({ scene }) => !("nodes" in scene) && !("moves" in scene) && !("initial" in scene)));
  assert.deepEqual(exposed, [blindTool.inspect(), blindTool.act("throw"), blindTool.act("feed"), blindTool.act("release")]);
  assert.equal(otherRoom.inspect().actionsTaken, 0);
  exposed[0]!.scene.parts[0]!.label = "mutated externally";
  exposed[0]!.observation.signals.route = 3;
  exposed[0]!.log.push("not the real log");
  assert.notEqual(browser.inspect().scene.parts[0]!.label, "mutated externally");
  assert.equal(browser.inspect().observation.signals.route, 1);
  assert(!browser.inspect().log.includes("not the real log"));
});

test("engine caps public history even when a player keeps experimenting", () => {
  const room = createGame(tokenMachine);
  for (let step = 0; step < 80; step++) room.act("press");
  assert.equal(room.inspect().actionsTaken, 80);
  assert.equal(room.inspect().log.length, 48);
});

test("candidate verification rejects a button counter mislabeled as a sequence or route", () => {
  const counter: PuzzleSpec = {
    ...structuredClone(tokenMachine),
    initial: "zero",
    actions: tokenMachine.actions.slice(1),
    nodes: [
      { id: "zero", moves: { press: "one" } },
      { id: "one", moves: { press: "two" } },
      { id: "two", moves: { press: "open" } },
      { id: "open", solved: true, signals: { output: 1 } },
    ],
  };
  assert.equal(verified(counter).shortestPath, 3);
  for (const mechanic of ["sequence", "routing"] as const) {
    const result = checkCandidateDraft({ ...counter, mechanic }, { mechanic, difficulty: "medium" });
    assert(!result.ok);
    assert.equal(result.code, `${mechanic}-missing`);
  }
  assert(checkCandidateDraft(tokenMachine, { mechanic: "sequence", difficulty: "medium" }).ok);
  assert(checkCandidateDraft(switchboard, { mechanic: "routing", difficulty: "medium" }).ok);
});

test("independent switches in either order do not qualify as a sequence", () => {
  const sample: PuzzleSpec = {
    ...structuredClone(tokenMachine),
    initial: "empty",
    actions: tokenMachine.actions.slice(0, 2),
    nodes: [
      { id: "empty", moves: { "seat-amber": "amber", "seat-cobalt": "cobalt" } },
      { id: "amber", moves: { "seat-cobalt": "open" } },
      { id: "cobalt", moves: { "seat-amber": "open" } },
      { id: "open", solved: true, signals: { output: 1 } },
    ],
  };
  assert.equal(verified(sample).shortestPath, 2);
  assert.equal(verified(sample).sequenceWitness, false);
});

test("actions on the same part must be distinguishable by visible labels", () => {
  const draft = structuredClone(tokenMachine);
  draft.actions[1] = { ...draft.actions[1]!, partId: draft.actions[0]!.partId, label: "  SEAT   amber token " };
  const rejected = validateSpec(draft);
  assert(!rejected.ok);
  assert.match(rejected.findings[0]!, /distinct visible labels/);
  draft.actions[1]!.label = "Seat cobalt token";
  assert(verified(draft).ok);
});

test("a decorative hybrid contrast does not count when a winning path skips either mechanic", () => {
  const bypassesRoute = structuredClone(hybridFixture);
  bypassesRoute.nodes.find((node) => node.id === "rejected")!.moves!.release = "release";
  assert.equal(verified(bypassesRoute).hybridWitness, false, "feed/release can win without touching the lever");

  const bypassesToken = structuredClone(hybridFixture);
  bypassesToken.nodes.find((node) => node.id === "rerouted")!.moves!.release = "release";
  assert.equal(verified(bypassesToken).hybridWitness, false, "throw/release can win without feeding the token");

  const bypassesBoth = structuredClone(hybridFixture);
  bypassesBoth.parts.push({ id: "override", label: "Override", kind: "button", color: "#555555" });
  bypassesBoth.actions.push({ id: "override", partId: "override", label: "Press override" });
  bypassesBoth.nodes[0]!.moves!.override = "armed";
  bypassesBoth.nodes.push({ id: "armed", moves: { release: "release" } });
  assert.equal(verified(bypassesBoth).hybridWitness, false, "a disconnected button shortcut defeats a real alternate branch");
  assert.equal(verified(hybridFixture).hybridWitness, true);
});

test("same-input variation in a stranded display branch is not evidence of a winning hybrid", () => {
  const sample: PuzzleSpec = {
    ...structuredClone(hybridFixture),
    nodes: [
      { id: "neutral", moves: { feed: "plain", release: "display-off" } },
      { id: "plain", moves: { throw: "release" }, signals: { slot: 1 } },
      { id: "release", solved: true, signals: { gate: 1 } },
      { id: "display-off", moves: { throw: "display-on", feed: "display-off" } },
      { id: "display-on", moves: { feed: "display-filled" }, signals: { route: 1 } },
      { id: "display-filled", signals: { route: 1, slot: 1 } },
    ],
  };
  const result = verified(sample);
  assert.equal(result.strandedStates, 3);
  assert.equal(result.hybridWitness, false, "all winning traces use both parts, but their only contrast is stranded");
});

test("a passive lamp contrast does not count when the token advances equally in both routes", () => {
  const sample: PuzzleSpec = {
    ...structuredClone(hybridFixture),
    parts: [
      ...hybridFixture.parts,
      { id: "lamp", label: "Route feedback lamp", kind: "light", color: "#FFFFFF" },
    ],
    nodes: [
      { id: "neutral", moves: { throw: "route-on", feed: "filled-off" } },
      { id: "route-on", signals: { route: 1 }, moves: { feed: "filled-on" } },
      { id: "filled-off", signals: { slot: 1 }, moves: { throw: "filled-on" } },
      { id: "filled-on", signals: { route: 1, slot: 1, lamp: 1 }, moves: { release: "release" } },
      { id: "release", solved: true, signals: { route: 1, slot: 1, lamp: 1, gate: 1 } },
    ],
  };
  const result = verified(sample);
  assert.equal(result.shortestPath, 3, "both orderings require a lever and a token");
  assert.equal(result.hybridWitness, false, "lamp changes do not make the route determine actual input progress");
  assert.equal(verified(hybridFixture).hybridWitness, true);
});
