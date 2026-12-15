import type { PuzzleSpec } from "./schema.ts";

export const tokenMachine: PuzzleSpec = {
  title: "The Token Press",
  goal: "Use the two tokens and the press to open the output gate.",
  mechanic: "sequence",
  difficulty: "medium",
  hint: "Compare what each token does with the charge lamp dark and with it still lit after a press.",
  parts: [
    { id: "amber", label: "Amber token", kind: "token", color: "#f6b963", position: [-2.2, 0.92] },
    { id: "cobalt", label: "Cobalt token", kind: "token", color: "#6fd9ef", position: [0, 0.92] },
    { id: "press", label: "Press", kind: "button", color: "#d9f77d", position: [2.25, 0.92] },
    { id: "charge", label: "Charge lamp", kind: "light", color: "#d9f77d", position: [-2.12, -1.05] },
    { id: "receiver", label: "Receiver", kind: "slot", color: "#edac64", position: [0, -0.96] },
    { id: "output", label: "Output gate", kind: "gate", color: "#d9f77d", position: [2.12, -1.05] },
  ],
  actions: [
    { id: "seat-amber", partId: "amber", label: "Seat amber token" },
    { id: "seat-cobalt", partId: "cobalt", label: "Seat cobalt token" },
    { id: "press", partId: "press", label: "Engage press" },
  ],
  initial: "clear",
  nodes: [
    { id: "clear", moves: { "seat-amber": "seated", "seat-cobalt": "slipped" }, message: "The receiver is empty. The output gate is locked." },
    { id: "slipped", moves: { "seat-amber": "seated", press: "clear" }, message: "Cobalt slipped through. The receiver is still empty." },
    {
      id: "seated", signals: { amber: 1, receiver: 1, charge: 1 },
      moves: { "seat-cobalt": "loaded", press: "ejected" }, message: "Amber held in the receiver. The charge lamp glows at level 1.",
    },
    {
      id: "loaded", signals: { amber: 1, cobalt: 1, receiver: 2, charge: 2 },
      moves: { press: "charged" }, message: "Cobalt caught against the seated token. The charge lamp rose to level 2.",
    },
    {
      id: "ejected", moves: { "seat-amber": "seated", "seat-cobalt": "slipped" },
      message: "The press kicked the token back. The charge lamp went dark.",
    },
    {
      id: "charged", signals: { charge: 2 },
      moves: { "seat-amber": "deflected", "seat-cobalt": "caught" },
      message: "The press cleared the receiver without draining its charge. The gate stayed locked. The empty receiver is still charged at level 2.",
    },
    {
      id: "deflected", signals: { charge: 2 }, moves: { "seat-cobalt": "caught" },
      message: "Amber bounced off the charged receiver. The lamp held steady.",
    },
    {
      id: "caught", signals: { cobalt: 1, receiver: 1, charge: 3 },
      moves: { press: "open" },
      message: "Cobalt held on its own this time. The charge lamp rose to level 3.",
    },
    {
      id: "open", solved: true, signals: { cobalt: 1, press: 1, receiver: 1, charge: 3, output: 1 },
      message: "The charged press locked into place. The output gate opened.",
    },
  ],
};

export const switchboard: PuzzleSpec = {
  title: "Signal Switchyard",
  goal: "Route a shuttle through both terminals to close the circuit.",
  mechanic: "routing",
  difficulty: "medium",
  hint: "The signal tells you whether a trip was recorded. Try a route and send the shuttle before moving the levers again.",
  parts: [
    { id: "west-lever", label: "West lever", kind: "lever", color: "#6fd9ef", position: [-2.12, 0.94] },
    { id: "east-lever", label: "East lever", kind: "lever", color: "#f6b963", position: [0, 0.94] },
    { id: "send", label: "Send button", kind: "button", color: "#d9f77d", position: [2.12, 0.94] },
    { id: "west-gate", label: "West gate", kind: "gate", color: "#6fd9ef", position: [-2.12, -1.13] },
    { id: "signal", label: "Signal lamp", kind: "light", color: "#d9f77d", position: [0, -1.13] },
    { id: "east-gate", label: "East gate", kind: "gate", color: "#f6b963", position: [2.12, -1.13] },
  ],
  actions: [
    { id: "route-west", partId: "west-lever", label: "Route west" },
    { id: "route-east", partId: "east-lever", label: "Route east" },
    { id: "send", partId: "send", label: "Send shuttle" },
  ],
  initial: "yard",
  nodes: [
    { id: "yard", moves: { "route-west": "west", "route-east": "east" }, message: "Both gates are closed. No trip has been recorded." },
    {
      id: "west", signals: { "west-lever": 1, "west-gate": 1 }, moves: { "route-east": "east", send: "stamped" },
      message: "West gate opened. The shuttle is lined up for the west terminal.",
    },
    {
      id: "east", signals: { "east-lever": 1, "east-gate": 1 }, moves: { "route-west": "west", send: "buffer" },
      message: "East gate opened. The shuttle is lined up for the east terminal.",
    },
    {
      id: "buffer", signals: { "east-lever": 1, "east-gate": 1, send: 1 }, moves: { "route-west": "west" },
      message: "The shuttle reached the east buffer, but the signal stayed dark. No trip recorded.",
    },
    {
      id: "stamped", signals: { "west-lever": 1, "west-gate": 1, signal: 1 }, moves: { "route-east": "transfer" },
      message: "West trip recorded. The signal lamp lit at level 1.",
    },
    {
      id: "transfer", signals: { "east-lever": 1, "east-gate": 1, signal: 1 }, moves: { "route-west": "stamped", send: "linked" },
      message: "East gate opened. The recorded west trip stayed on the signal.",
    },
    {
      id: "linked", solved: true, signals: { "east-lever": 1, "east-gate": 1, "west-gate": 1, signal: 3, send: 1 },
      message: "The east terminal received the shuttle. Both gates opened and the circuit linked.",
    },
  ],
};

/** Deterministic test fixture, not a live-generated candidate. */
export const hybridFixture: PuzzleSpec = {
  title: "The Transfer Lock",
  goal: "Feed a token to the receiver and release the gate.",
  mechanic: "hybrid",
  difficulty: "medium",
  hint: "Try feeding the same token with the route lever in each position.",
  parts: [
    { id: "route", label: "Route lever", kind: "lever", color: "#edb265" },
    { id: "coin", label: "Copper token", kind: "token", color: "#efc68a" },
    { id: "slot", label: "Receiver", kind: "slot", color: "#a3e385" },
    { id: "gate", label: "Transfer gate", kind: "gate", color: "#a3e385" },
  ],
  actions: [
    { id: "throw", partId: "route", label: "Throw route lever" },
    { id: "feed", partId: "coin", label: "Feed copper token" },
    { id: "release", partId: "gate", label: "Release transfer gate" },
  ],
  initial: "neutral",
  nodes: [
    { id: "neutral", moves: { throw: "rerouted", feed: "rejected" } },
    { id: "rejected", moves: { throw: "rerouted" }, message: "The token rolled back without touching the receiver." },
    { id: "rerouted", signals: { route: 1 }, moves: { throw: "neutral", feed: "latched" }, message: "The lever swung toward the receiver." },
    {
      id: "latched", signals: { route: 1, coin: 1, slot: 1 }, moves: { release: "release", throw: "rejected" },
      message: "The token is seated in the receiver.",
    },
    {
      id: "release", solved: true, signals: { route: 1, coin: 1, slot: 1, gate: 1 }, message: "The transfer gate released.",
    },
  ],
};

export const seeds: readonly PuzzleSpec[] = [tokenMachine, switchboard];
