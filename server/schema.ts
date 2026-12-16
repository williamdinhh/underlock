import type { Action, Difficulty, Part } from "../shared/public.ts";

/** Private data grammar: every node describes a complete display, not a patch. */
export type Mechanic = "sequence" | "routing" | "hybrid" | "balance";
export type RuleNode = {
  id: string;
  solved?: boolean;
  signals?: Record<string, number>;
  moves?: Record<string, string>;
  message?: string;
};
export type PuzzleSpec = {
  title: string;
  goal: string;
  mechanic: Mechanic;
  difficulty: Difficulty;
  hint: string;
  parts: Part[];
  actions: Action[];
  initial: string;
  nodes: RuleNode[];
};

export const LIMITS = { bytes: 32768, parts: 10, actions: 5, nodes: 32, signal: 3 } as const;
export const PART_KINDS = ["button", "lever", "slot", "token", "light", "gate"] as const;
export const MECHANICS = ["sequence", "routing", "hybrid", "balance"] as const;
export const DIFFICULTIES = ["easy", "medium", "hard", "expert"] as const;

/** Compact version for a model, used in designer context only. */
export const DESIGNER_SCHEMA = `Return exactly one JSON object (no markdown):
{"title":string,"goal":string,"mechanic":"sequence"|"routing"|"hybrid"|"balance",
 "difficulty":"easy"|"medium"|"hard"|"expert","hint":string,
 "parts":[{"id":string,"label":string,"kind":"button"|"lever"|"slot"|"token"|"light"|"gate","color":"#RRGGBB","position"?:[x,z]}],
 "actions":[{"id":string,"partId":string,"label":string}],
 "initial":nodeId,
 "howToPlay"?:string,
 "nodes":[{"id":nodeId,"signals"?:{partId:0|1|2|3},"moves"?:{actionId:targetNodeId},"solved"?:true,"message"?:string}]}
? means optional. howToPlay is 1–3 generic sentences (under 240 characters, no digits) telling a player how to approach this kind of machine, e.g. press the controls and compare the responses; never name a part, control or state and never hint at the solution. No additional keys; use 2–10 parts, 2–5 actions, 3–32 nodes; aim for 4–8 nodes. IDs start with a letter, then letters/digits/_/-, max 48; do not reuse IDs within a list. Bound x to [-3,3], z to [-2,2]; omit positions unless assigning every part a distinct location. Distinguish parts by shape/name as well as color.
Each node is a complete display, not a patch: absent signals equal zero. Level 0 is off/empty/closed/default, 1–3 are active states (choose visuals that fit the part). Missing action transition or explicit self-loop is a legal no-op. All action, part, and node references must exist. Set solved:true only on terminal winning nodes; initial must require at least two actions to reach a win. Provide meaningful visible progress and failures in public signals and short observation messages; never explain the full rule in the title, goal, or automatic feedback. The hint may suggest one diagnostic experiment. For hybrid: a reachable lever action changes the routing state; applying the same token/slot action before versus after the lever must produce different changes to nonlever signals or solve, with the token action advancing toward a win in one preparation but not the other. Every winning path must require at least one lever action and one token/slot action; do not give a button-only or single-mechanic shortcut. Be sure that every state can reset.`;
