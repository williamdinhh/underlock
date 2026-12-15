import { createHash, randomUUID } from "node:crypto";
import type { Action, Game, Observation, Part, Scene } from "../shared/public.ts";
import { DIFFICULTIES, LIMITS, MECHANICS, PART_KINDS } from "./schema.ts";
import type { PuzzleSpec, RuleNode } from "./schema.ts";

type RecordValue = Record<string, unknown>;
export type Validation =
  | {
    ok: true; spec: PuzzleSpec; signature: string; shortestPath: number; strandedStates: number;
    sequenceWitness: boolean; routingWitness: boolean; hybridWitness: boolean; balanceWitness: boolean;
  }
  | { ok: false; findings: string[] };

const validId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(v);
const safeText = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length <= max && v.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(v);
const oneOf = <T extends string>(v: unknown, options: readonly T[]): v is T => options.some((option) => option === v);
const sizedList = (v: unknown, min: number, max: number): v is unknown[] =>
  Array.isArray(v) && v.length >= min && v.length <= max;
const record = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const onlyFields = (v: RecordValue, fields: string[]) => Object.keys(v).every((key) => fields.includes(key));
const reject = (finding: string): Validation => ({ ok: false, findings: [finding] });

function graphFor(spec: PuzzleSpec) {
  const indices = new Map(spec.nodes.map((node, index) => [node.id, index]));
  const initial = indices.get(spec.initial)!;
  const wins = spec.nodes.map((node) => node.solved === true);
  const rows = spec.nodes.map(({ moves }, index) =>
    spec.actions.map(({ id }) => !wins[index] && moves && Object.hasOwn(moves, id) ? indices.get(moves[id]!)! : index),
  );
  return { initial, wins, rows };
}

type Graph = ReturnType<typeof graphFor>;
function distances(graph: Graph, excluded?: ReadonlySet<number>, skipEdge?: (current: number, next: number) => boolean) {
  const result = Array<number>(graph.rows.length).fill(Infinity);
  const work = [graph.initial];
  result[graph.initial] = 0;
  for (let i = 0; i < work.length; i++) {
    const current = work[i]!;
    for (const [column, next] of graph.rows[current]!.entries()) {
      if (excluded?.has(column) || Number.isFinite(result[next]) || skipEdge?.(current, next)) continue;
      result[next] = result[current]! + 1;
      work.push(next);
    }
  }
  return result;
}

function distancesToWin(graph: Graph) {
  const predecessors = graph.rows.map((): number[] => []);
  graph.rows.forEach((targets, from) => targets.forEach((to) => predecessors[to]!.push(from)));
  const result = graph.rows.map(() => Infinity);
  const work = graph.wins.flatMap((win, node) => win ? [node] : []);
  for (const win of work) result[win] = 0;
  for (let i = 0; i < work.length; i++) {
    const current = work[i]!;
    for (const from of predecessors[current]!) {
      if (Number.isFinite(result[from])) continue;
      result[from] = result[current]! + 1;
      work.push(from);
    }
  }
  return result;
}

/** Reachable rooted graph canonicalized under a global permutation of action columns.
 * This intentionally does not equate different (but behaviorally bisimilar) graph encodings.
 */
function signatureOf(graph: Graph, actionCount: number) {
  let canonical: string | undefined;
  function compare(columns: number[], remaining: number[]) {
    if (remaining.length > 0) {
      for (const column of remaining) compare([...columns, column], remaining.filter((c) => c !== column));
      return;
    }
    const work = [graph.initial];
    const renaming = new Map([[graph.initial, 0]]);
    const serialized: number[][] = [];
    for (let i = 0; i < work.length; i++) {
      const original = work[i]!;
      const moves = columns.map((column) => {
        const next = graph.rows[original]![column]!;
        if (!renaming.has(next)) {
          renaming.set(next, work.length);
          work.push(next);
        }
        return renaming.get(next)!;
      });
      serialized.push([Number(graph.wins[original]), ...moves]);
    }
    const candidate = JSON.stringify(serialized);
    if (canonical === undefined || candidate < canonical) canonical = candidate;
  }
  compare([], Array.from({ length: actionCount }, (_, index) => index));
  return createHash("sha256").update(canonical!).digest("hex");
}

function nodeLevel(node: RuleNode, part: string): number {
  return node.signals && Object.hasOwn(node.signals, part) ? node.signals[part]! : 0;
}

/** A winning order must make more progress than the same two controls reversed. */
function sequenceContrast(graph: Graph, fromStart: number[], toWin: number[]) {
  const columns = graph.rows[graph.initial]!.map((_, index) => index);
  // Reject a sequence that can be solved by repeating just one control.
  if (columns.some((column) => distances(graph, new Set(columns.filter((other) => other !== column)))
    .some((length, index) => Number.isFinite(length) && graph.wins[index]))) return false;

  for (const [start, row] of graph.rows.entries()) {
    if (fromStart[start]! + toWin[start]! !== toWin[graph.initial]!) continue;
    for (const [first, next] of row.entries()) {
      if (toWin[next] !== toWin[start]! - 1) continue;
      for (const [second, ordered] of graph.rows[next]!.entries()) {
        if (first === second || toWin[ordered] !== toWin[next]! - 1) continue;
        const reversed = graph.rows[row[second]!]![first]!;
        if (toWin[ordered]! < toWin[reversed]!) return true;
      }
    }
  }
  return false;
}

/** Use a controlled contrast where only one earlier lever action differs.
 * Compare the input's immediate effects, not two already different result displays.
 */
function routeContrast(spec: PuzzleSpec, graph: Graph, fromStart: number[], toWin: number[], tokenOnly: boolean) {
  const partKinds = new Map(spec.parts.map((part) => [part.id, part.kind]));
  const routes = spec.actions.flatMap((action, index) => partKinds.get(action.partId) === "lever" ? [{ index, partId: action.partId }] : []);
  const inputs = spec.actions.flatMap((action, index) => {
    const kind = partKinds.get(action.partId);
    return (tokenOnly ? kind === "slot" || kind === "token" : kind !== "lever") ? [index] : [];
  });
  if (!routes.length || !inputs.length) return false;
  // The route is required: every winning trace must use both action classes.
  const winsWithout = (columns: number[]) =>
    distances(graph, new Set(columns)).some((length, i) => Number.isFinite(length) && graph.wins[i]);
  if (winsWithout(routes.map(({ index }) => index)) || winsWithout(inputs)) return false;
  const visible = spec.parts.filter((part) => part.kind !== "lever");
  for (let start = 0; start < graph.rows.length; start++) {
    if (!Number.isFinite(fromStart[start]) || graph.wins[start]) continue;
    for (const route of routes) {
      const switched = graph.rows[start]![route.index]!;
      if (graph.wins[switched] || nodeLevel(spec.nodes[start]!, route.partId) === nodeLevel(spec.nodes[switched]!, route.partId)) continue;
      for (const input of inputs) {
        const before = graph.rows[start]![input]!;
        const after = graph.rows[switched]![input]!;
        // One route must make the input productive, not merely change a passive indicator.
        const advancesBefore = toWin[before]! < toWin[start]!;
        const advancesAfter = toWin[after]! < toWin[switched]!;
        if (advancesBefore === advancesAfter) continue;
        if (graph.wins[before] !== graph.wins[after] || visible.some(({ id }) =>
          nodeLevel(spec.nodes[before]!, id) - nodeLevel(spec.nodes[start]!, id) !==
          nodeLevel(spec.nodes[after]!, id) - nodeLevel(spec.nodes[switched]!, id),
        )) return true;
      }
    }
  }
  return false;
}

/** Both directions of the same reading must matter on a winning route. */
function balanceContrast(spec: PuzzleSpec, graph: Graph, fromStart: number[], toWin: number[]) {
  const wins = graph.wins.flatMap((win, index) => win && Number.isFinite(fromStart[index]) ? [index] : []);
  for (const gauge of spec.parts) {
    if (gauge.kind !== "light" && gauge.kind !== "slot") continue;
    const levels = spec.nodes.map((node) => nodeLevel(node, gauge.id));
    const target = levels[wins[0]!]!;
    if (target === 0 || target === LIMITS.signal || wins.some((index) => levels[index] !== target)) continue;

    const required = toWin[graph.initial]!;
    // Track the controls that already moved the gauge in each direction along a shortest path.
    const previousChanges = graph.rows.map(() => ({rising:new Set<string>(),falling:new Set<string>()}));
    const order = graph.rows.map((_, index) => index).sort((a, b) => fromStart[a]! - fromStart[b]!);
    let separateControls = false;
    for (const from of order) {
      if (fromStart[from]! + toWin[from]! !== required || graph.wins[from]) continue;
      for (const [column, to] of graph.rows[from]!.entries()) {
        if (toWin[to] !== toWin[from]! - 1) continue;
        const delta = levels[to]! - levels[from]!;
        const control = spec.actions[column]!.partId;
        const before = previousChanges[from]!;
        const after = previousChanges[to]!;
        for (const part of before.rising) after.rising.add(part);
        for (const part of before.falling) after.falling.add(part);
        if (delta > 0) {
          separateControls ||= [...before.falling].some((part) => part !== control);
          after.rising.add(control);
        } else if (delta < 0) {
          separateControls ||= [...before.rising].some((part) => part !== control);
          after.falling.add(control);
        }
      }
    }
    if (!separateControls) continue;

    const winsWithout = (direction: number) => distances(graph, undefined, (from, to) =>
      Math.sign(levels[to]! - levels[from]!) === direction).some((length, index) => Number.isFinite(length) && graph.wins[index]);
    if (!winsWithout(1) && !winsWithout(-1)) return true;
  }
  return false;
}

/** Parse untrusted JSON data and then verify its complete, bounded transition graph.
 * Findings are fixed messages; no submitted values or private path is echoed.
 */
export function validateSpec(value: unknown): Validation {
  if (!record(value) || !onlyFields(value, ["title", "goal", "mechanic", "difficulty", "hint", "parts", "actions", "initial", "nodes"])) {
    return reject("Spec must be a JSON object with only the declared top-level fields.");
  }
  try {
    if (Buffer.byteLength(JSON.stringify(value)) > LIMITS.bytes) return reject("Spec exceeds the 32 KiB JSON limit.");
  } catch {
    return reject("Spec must contain JSON data only.");
  }
  const { title, goal, hint, initial, mechanic, difficulty } = value;
  if (!safeText(title, 60) || !safeText(goal, 180) || !safeText(hint, 180) || !validId(initial) ||
      !oneOf(mechanic, MECHANICS) || !oneOf(difficulty, DIFFICULTIES)) {
    return reject("Invalid title, goal, hint, mechanic, difficulty, or initial node ID.");
  }
  if (!sizedList(value.parts, 2, LIMITS.parts) || !sizedList(value.actions, 2, LIMITS.actions) ||
      !sizedList(value.nodes, 3, LIMITS.nodes)) {
    return reject("Limits: 2–10 parts, 2–5 actions, and 3–32 nodes.");
  }
  const partIds = new Set<string>();
  const parts: Part[] = [];
  for (const part of value.parts) {
    if (!record(part) || !onlyFields(part, ["id", "label", "kind", "color", "position"]) ||
        !validId(part.id) || partIds.has(part.id) || !safeText(part.label, 36) ||
        !oneOf(part.kind, PART_KINDS) || typeof part.color !== "string" || !/^#[\da-f]{6}$/i.test(part.color)) {
      return reject("Each part must have a unique legal ID, label, supported kind, and six-digit hex color.");
    }
    const result: Part = { id: part.id, label: part.label, kind: part.kind, color: part.color };
    if (Object.hasOwn(part, "position")) {
      const p = part.position;
      if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === "number" && Number.isFinite(n)) ||
          typeof p[0] !== "number" || typeof p[1] !== "number" || Math.abs(p[0]) > 3 || Math.abs(p[1]) > 2 ||
          parts.some((other) => other.position && Math.hypot(other.position[0] - p[0], other.position[1] - p[1]) < 0.8)) {
        return reject("All explicit positions must be separate finite [x,z] pairs in [-3,3] by [-2,2].");
      }
      result.position = [p[0], p[1]];
    }
    parts.push(result);
    partIds.add(result.id);
  }
  if (parts.some((part) => part.position) && parts.some((part) => !part.position)) {
    return reject("Include positions for every part, or omit them all for automatic layout.");
  }

  const actions: Action[] = [];
  const actionIds = new Set<string>();
  const actionLabels = new Set<string>();
  for (const action of value.actions) {
    if (!record(action) || !onlyFields(action, ["id", "partId", "label"]) || !validId(action.id) ||
        actionIds.has(action.id) || !validId(action.partId) || !partIds.has(action.partId) || !safeText(action.label, 52)) {
      return reject("Every action needs a unique legal ID, label, and declared part reference.");
    }
    const labelKey = `${action.partId}:${action.label.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()}`;
    if (actionLabels.has(labelKey)) return reject("Actions on the same part must have distinct visible labels.");
    actionLabels.add(labelKey);
    actionIds.add(action.id);
    actions.push({ id: action.id, partId: action.partId, label: action.label });
  }

  const nodes: RuleNode[] = [];
  const nodeIds = new Set<string>();
  for (const node of value.nodes) {
    if (!record(node) || !onlyFields(node, ["id", "signals", "moves", "solved", "message"]) ||
        !validId(node.id) || nodeIds.has(node.id) ||
        (Object.hasOwn(node, "solved") && typeof node.solved !== "boolean") ||
        (Object.hasOwn(node, "message") && !safeText(node.message, 160))) {
      return reject("Every node needs a unique legal ID and only the declared optional fields.");
    }
    const result: RuleNode = { id: node.id };
    if (typeof node.solved === "boolean") result.solved = node.solved;
    if (typeof node.message === "string") result.message = node.message;
    if (Object.hasOwn(node, "signals")) {
      if (!record(node.signals) || Object.entries(node.signals).some(([id, level]) =>
        !partIds.has(id) || typeof level !== "number" || !Number.isInteger(level) || level < 0 || level > LIMITS.signal)) {
        return reject("Signals must use declared parts and integer levels from 0 to 3.");
      }
      result.signals = { ...node.signals } as Record<string, number>;
    }
    if (Object.hasOwn(node, "moves")) {
      if (!record(node.moves) || Object.entries(node.moves).some(([id, to]) =>
        !actionIds.has(id) || !validId(to) || (result.solved && to !== result.id))) {
        return reject("Moves must use declared actions and legal node IDs; winning nodes must be terminal.");
      }
      result.moves = { ...node.moves } as Record<string, string>;
    }
    nodes.push(result);
    nodeIds.add(result.id);
  }
  if (!nodeIds.has(initial) || nodes.some((node) => Object.values(node.moves ?? {}).some((to) => !nodeIds.has(to)))) {
    return reject("Initial and transition destinations must reference declared nodes.");
  }

  const spec: PuzzleSpec = { title, goal, hint, mechanic, difficulty, parts, actions, initial, nodes };
  const graph = graphFor(spec);
  const fromStart = distances(graph);
  const shortestPath = Math.min(...fromStart.filter((_, node) => graph.wins[node]));
  if (shortestPath === 0) return reject("The initial state must not be a win.");
  if (shortestPath === 1) return reject("Winning must require at least two actions.");
  if (!Number.isFinite(shortestPath)) return reject("A winning state must be reachable from the initial state.");
  // Every runtime state has the same explicit reset edge to this verified solvable initial node.
  const toWin = distancesToWin(graph);
  const strandedStates = fromStart.filter((distance, node) => Number.isFinite(distance) && !Number.isFinite(toWin[node])).length;
  return {
    ok: true, spec, shortestPath, strandedStates,
    signature: signatureOf(graph, actions.length),
    sequenceWitness: sequenceContrast(graph, fromStart, toWin),
    routingWitness: routeContrast(spec, graph, fromStart, toWin, false),
    hybridWitness: routeContrast(spec, graph, fromStart, toWin, true),
    balanceWitness: spec.mechanic === "balance" && balanceContrast(spec, graph, fromStart, toWin),
  };
}

export class UnknownActionError extends Error {
  constructor() {
    super("Unknown action.");
    this.name = "UnknownActionError";
  }
}

export type GameOptions = { id?: string; source?: Game["source"] };
export type GameSession = {
  inspect(): Game;
  act(actionId: string): Game;
  reset(): Game;
  hint(): Game;
};

const unchanged = "No visible change.";
const ready = "Workbench ready.";
const logLimit = 48;

function movementMessage(parts: Part[], before: RuleNode, after: RuleNode): string {
  const lines: string[] = [];
  for (const part of parts) {
    const previous = nodeLevel(before, part.id);
    const level = nodeLevel(after, part.id);
    if (level === previous) continue;
    const { label } = part;
    switch (part.kind) {
      case "light": lines.push(level === 0 ? `${label} went dark.` : `${label} lit at level ${level}.`); break;
      case "gate": lines.push(level === 0 ? `${label} shut.` : `${label} opened.`); break;
      case "slot": lines.push(level === 0 ? `${label} is empty.` : `${label} holds ${level}.`); break;
      case "lever": lines.push(`${label} moved to position ${level}.`); break;
      case "token": lines.push(level === 0 ? `${label} returned.` : `${label} shifted to position ${level}.`); break;
      case "button": lines.push(level === 0 ? `${label} released.` : `${label} engaged.`); break;
    }
  }
  return lines.join(" ") || unchanged;
}

/** Caller supplies a verified spec. No reference returned by this room can mutate its state. */
export function createGame(spec: PuzzleSpec, options: GameOptions = {}): GameSession {
  const scene: Scene = {
    id: options.id ?? randomUUID(), title: spec.title, goal: spec.goal,
    parts: spec.parts.map(({ id, label, kind, color, position }) => ({
      id, label, kind, color, ...(position ? { position: [...position] as Part["position"] } : {}),
    })),
    actions: spec.actions.map(({ id, partId, label }) => ({ id, partId, label })),
  };
  const nodes = spec.nodes.map(({ id, solved, signals, moves, message }): RuleNode => ({
    id, solved, signals: { ...signals }, moves: { ...moves }, message,
  }));
  const graph = graphFor({ ...spec, nodes, actions: scene.actions });
  const actionIndices = new Map(scene.actions.map(({ id }, index) => [id, index]));
  const difficulty = spec.difficulty;
  const source = options.source ?? "seed";
  const hintText = spec.hint;
  let current = graph.initial;
  let actionsTaken = 0;
  let hintsUsed = 0;
  let log: string[] = [];
  let message = nodes[current]!.message ?? ready;

  function inspect(): Game {
    const observation: Observation = {
      solved: graph.wins[current]!,
      signals: Object.fromEntries(scene.parts.map(({ id }) => [id, nodeLevel(nodes[current]!, id)])),
      message,
    };
    return {
      scene: structuredClone(scene), observation, actionsTaken, hintsUsed,
      log: [...log], difficulty, source,
    };
  }
  function append(text: string) {
    if (log.length >= logLimit) log.shift();
    log.push(text);
  }

  return {
    inspect,
    act(actionId: string): Game {
      const column = actionIndices.get(actionId);
      if (column === undefined) throw new UnknownActionError();
      if (graph.wins[current]) return inspect();
      const previous = current;
      current = graph.rows[current]![column]!;
      const before = nodes[previous]!;
      const after = nodes[current]!;
      message = current === previous ? unchanged : (after.message ?? movementMessage(scene.parts, before, after));
      if (graph.wins[current] && message === unchanged) message = "Objective complete.";
      actionsTaken++;
      append(`${scene.actions[column]!.label} · ${message}`);
      return inspect();
    },
    reset(): Game {
      current = graph.initial;
      actionsTaken = 0;
      hintsUsed = 0;
      log = [];
      message = nodes[current]!.message ?? ready;
      return inspect();
    },
    hint(): Game {
      if (graph.wins[current]) return inspect();
      hintsUsed++;
      message = hintText;
      append(`Hint · ${hintText}`);
      return inspect();
    },
  };
}
