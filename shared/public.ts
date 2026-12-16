/** Browser and blind-play public vocabulary. No rule declarations belong here. */
export type PartKind = "button" | "lever" | "slot" | "token" | "light" | "gate";
export type Difficulty = "easy" | "medium" | "hard" | "expert";
export type DifficultyDirection = "easier" | "harder" | "adaptive";
export type MechanicPreference = "mix" | "sequence" | "routing" | "hybrid" | "balance";
/** Puzzle families the Puzzle Start quiz can recommend. Each maps to one generation endpoint, except "machine". */
export type PuzzleFormat = "logic-board" | "liars-board" | "code-board" | "assembly-board" | "drift-board" | "machine";
export type PuzzleLevel = "hard" | "expert" | "master";
/** `mechanic` and `pace` drive the server calibrate command; `format` and `level` are client-side extras. */
export type PuzzleProfile = { mechanic: MechanicPreference; pace: "guided" | "balanced" | "expert" | "master"; format?: PuzzleFormat; level?: PuzzleLevel };
export type Part = {
  id: string;
  label: string;
  kind: PartKind;
  color: string;
  /** Optional local workbench coordinates, in x/z units. */
  position?: [x: number, z: number];
};
export type Action = { id: string; partId: string; label: string };
export type Scene = { id: string; title: string; goal: string; parts: Part[]; actions: Action[] };
export type Observation = { solved: boolean; signals: Record<string, number>; message: string };
/**
 * Where a puzzle really came from. Set by the server at the one place each puzzle is created or opened; never by the client.
 * - ai-designed: a model wrote the structure and the text; code checked it.
 * - code-generated: code drew the structure from a random seed; a model supplied only a title or tile names and/or acted as the solver.
 * - workshop-bank: hand-written, from the checked bank. starter: hand-written first or profile puzzle. practice: hand-written offline riddle.
 * - player-supplied: the player's own machine, teaser or idea text.
 */
export type Provenance = 'ai-designed'|'code-generated'|'workshop-bank'|'starter'|'practice'|'player-supplied';
/**
 * Checks that really ran for this puzzle. engine: deterministic solver/validator. second-verifier: an independent second algorithm agreed.
 * blind-solver: a model solved it from public text or controls only. tool-assisted-solver: a model solved it using server tools that
 * filter or route for it (weaker than blind). reviewer: a model reviewed the draft.
 */
export type VerifiedCheck = 'engine'|'second-verifier'|'blind-solver'|'tool-assisted-solver'|'reviewer';
export type Origin = {provenance:Provenance;verifiedBy:VerifiedCheck[];/** Model calls spent on this puzzle (0 for hand-written content). */modelCalls?:number;/** Sanitised how-to line the AI designer wrote for a generated machine. Never part of the provenance label. */howToPlay?:string};
export type Game = {
  scene: Scene;
  observation: Observation;
  actionsTaken: number;
  hintsUsed: number;
  log: string[];
  difficulty: Difficulty;
  /** Legacy two-value source. Do not use it for badges: read provenance and verifiedBy. */
  source: "seed" | "generated";
  provenance?: Provenance;
  verifiedBy?: VerifiedCheck[];
  /** True when code replaced or added clues after the model's draft failed a check. */
  repaired?: boolean;
  /** Optional short guidance the AI designer wrote for this machine, sanitised by the server. Absent for bank and starter machines. */
  howToPlay?: string;
};
export type QueueStatus = {
  status: "idle" | "generating" | "ready" | "unavailable";
  stage: string;
  message: string;
  readyToken?: string;
  nextDifficulty?: Difficulty;
  difficultyMode?: "adaptive" | "manual";
  nextMechanic?: Exclude<MechanicPreference, "mix">;
  mechanicPreference?: MechanicPreference;
  availableSource?: "bank" | "generated";
  bankRemaining?: number;
  background?: { status: "generating" | "unavailable"; stage: string };
  available?: { revised: boolean; blindActions: number };
};
export type Snapshot = {
  game: Game;
  queue: QueueStatus;
  mode: "live" | "library";
  calibrated?: boolean;
  experience?:'escape'|'trial';
  recommendedStudioDifficulty?:'hard'|'expert'|'master';
};
