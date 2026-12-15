/** Browser and blind-play public vocabulary. No rule declarations belong here. */
export type PartKind = "button" | "lever" | "slot" | "token" | "light" | "gate";
export type Difficulty = "easy" | "medium" | "hard" | "expert";
export type DifficultyDirection = "easier" | "harder" | "adaptive";
export type MechanicPreference = "mix" | "sequence" | "routing" | "hybrid" | "balance";
export type PuzzleProfile = { mechanic: MechanicPreference; pace: "guided" | "balanced" | "expert" | "master" };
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
export type Game = {
  scene: Scene;
  observation: Observation;
  actionsTaken: number;
  hintsUsed: number;
  log: string[];
  difficulty: Difficulty;
  source: "seed" | "generated";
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
