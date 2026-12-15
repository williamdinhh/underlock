import { createHash } from "node:crypto";
import { link, lstat, mkdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { checkCandidateDraft, playtest, runCandidate } from "../server/agents.ts";
import type { Brief, CandidateDiagnostic, CandidateResult, PlaytestSettings } from "../server/agents.ts";
import { validateSpec } from "../server/engine.ts";
import { seeds, switchboard, tokenMachine } from "../server/seeds.ts";
import { profileStarters } from "../server/starters.ts";
import { acquireLiveLease, configuredConcurrency, configuredModelRouting, configuredTransport, ModelBudget, ModelFailure, ModelPool } from "../server/model.ts";
import type { ModelResponse, ModelRouting, ModelTransport, ModelStats } from "../server/model.ts";
import { DESIGNER_SCHEMA, DIFFICULTIES, MECHANICS } from "../server/schema.ts";

type CaseBrief = Brief & { id: string; theme: string };
type Mode = "fixture" | "live" | "smoke" | "rubric";
type BudgetLimits = { maxCalls: number; maxReservedTokens: number; timeoutMs: number };

const HELD_OUT = new URL("../evaluation/held-out-v1.json", import.meta.url);
const FROZEN_SOURCES = [
  "scripts/eval.ts", "server/agents.ts", "server/engine.ts", "server/model.ts", "server/schema.ts", "server/seeds.ts",
] as const;
const PLAY: Readonly<PlaytestSettings> = Object.freeze({ maxActions: 12, maxTurns: 14, maxResets: 2 });
const SMOKE_PLAY: Readonly<PlaytestSettings> = Object.freeze({ maxActions: 12, maxTurns: 14, maxResets: 2 });
const GENERATION: BudgetLimits = { maxCalls: 30, maxReservedTokens: 280_000, timeoutMs: 120_000 };
const SCORING: BudgetLimits = { maxCalls: 14, maxReservedTokens: 150_000, timeoutMs: 60_000 };
const RUBRIC_GENERATION: BudgetLimits = { maxCalls: 30, maxReservedTokens: 160_000, timeoutMs: 85_000 };
const RUBRIC_CHAT: BudgetLimits = { maxCalls: 1, maxReservedTokens: 16_000, timeoutMs: 60_000 };
const RUBRIC_CASES: readonly CaseBrief[] = [
  { id: "R01", mechanic: "sequence", difficulty: "medium", theme: "A darkroom print dryer with a tray latch and a warming switch" },
  { id: "R02", mechanic: "routing", difficulty: "medium", theme: "A small postal sorting table with a parcel delivery gate" },
  { id: "R03", mechanic: "hybrid", difficulty: "medium", theme: "A tea workshop where a rail routes cups to different infusers" },
];
const SMOKE_GENERATION: BudgetLimits = { maxCalls: 30, maxReservedTokens: 280_000, timeoutMs: 100_000 };
const SMOKE_BRIEFS: readonly CaseBrief[] = [
  { id: "S01", mechanic: "hybrid", difficulty: "medium", theme: "A lighthouse lens carousel with a retractable outlet gate" },
  { id: "S02", mechanic: "hybrid", difficulty: "medium", theme: "A clockmaker's chute for irregular weights" },
];

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const excluded = (starters = seeds) => new Set(starters.flatMap((seed) => {
  const result = validateSpec(seed);
  return result.ok ? [result.signature] : [];
}));

export async function loadCases(): Promise<CaseBrief[]> {
  const cases: unknown = JSON.parse(await readFile(HELD_OUT, "utf8"));
  if (!Array.isArray(cases) || cases.length !== 3) throw Error("Invalid held-out manifest.");
  const result = cases.map((entry: unknown): CaseBrief => {
    if (!entry || typeof entry !== "object") throw Error("Invalid held-out case.");
    const { id, theme, mechanic, difficulty } = entry as Partial<CaseBrief>;
    if (typeof id !== "string" || !/^E[0-9]{2}$/.test(id) ||
        typeof theme !== "string" || theme.length < 1 || theme.length > 100 ||
        !mechanic || !MECHANICS.includes(mechanic) || !difficulty || !DIFFICULTIES.includes(difficulty)) {
      throw Error("Invalid held-out case.");
    }
    return { id, mechanic, difficulty, theme };
  });
  if (new Set(result.map(({ id }) => id)).size !== 3 || new Set(result.map(({ mechanic }) => mechanic)).size !== 3) {
    throw Error("Manifest must have distinct case IDs and one case per mechanic.");
  }
  return result;
}

export interface ArmOutcome {
  validation: "valid" | "invalid" | "missing";
  validationReason?: CandidateDiagnostic["code"];
  solved: boolean;
  actions?: number;
  evaluatorOutcome?: string;
  specDigest?: string;
}

interface PairOutcome {
  id: string;
  mechanic: Brief["mechanic"];
  difficulty: Brief["difficulty"];
  baseline: ArmOutcome;
  treatment: ArmOutcome;
  revised: boolean;
  carriedForward: boolean;
  productionOutcome: CandidateResult["status"];
}

export function summarize(arm: readonly ArmOutcome[]) {
  const attempted = arm.length;
  const valid = arm.filter(({ validation }) => validation === "valid").length;
  const invalid = arm.filter(({ validation }) => validation === "invalid").length;
  const missing = attempted - valid - invalid;
  const solved = arm.filter((result) => result.validation === "valid" && result.solved).length;
  return {
    attempted, valid, invalid, missing, solved,
    solvedOfAttempted: attempted > 0 ? solved / attempted : null,
    invalidOrMissingOfAttempted: attempted > 0 ? (invalid + missing) / attempted : null,
    solvedOfValid: valid > 0 ? solved / valid : null,
  };
}

function usageSummary(budgets: readonly ModelBudget[]) {
  const total: ModelStats = {
    calls: 0, dispatched: 0, reservedTokens: 0, promptTokens: 0, completionTokens: 0,
    unreportedUsage: 0, reportedCost: 0, unreportedCost: 0,
  };
  for (const budget of budgets) {
    const stats = budget.stats;
    for (const key of Object.keys(total) as (keyof ModelStats)[]) total[key] += stats[key];
  }
  return {
    ...total,
    allTokensReported: total.dispatched > 0 && total.unreportedUsage === 0,
    allCostsReported: total.dispatched > 0 && total.unreportedCost === 0,
    totalCostUsd: total.dispatched > 0 && total.unreportedCost === 0 ? total.reportedCost : null,
  };
}

async function drain(pool: ModelPool) {
  // A canceled outer promise does not release a transport permit; wait for actual settlement.
  const deadline = Date.now() + 5_000;
  while ((pool.inFlight || pool.queued) && Date.now() < deadline) await delay(20);
  if (pool.inFlight || pool.queued) throw Error("Model transport did not settle after cancellation.");
}

async function frozen(mode: Mode, model: string, cases: readonly CaseBrief[], concurrency: number, routing?: ModelRouting) {
  const sources = mode === "rubric" ? [...FROZEN_SOURCES, "server/starters.ts", "server/workshop.ts"] : FROZEN_SOURCES;
  const sourceSha256 = Object.fromEntries(await Promise.all(sources.map(async (name) => {
    const bytes = await readFile(new URL(`../${name}`, import.meta.url));
    return [name, createHash("sha256").update(bytes).digest("hex")] as const;
  })));
  const settings = {
    protocol: mode === "rubric" ? "underlock-vs-chat-v1" : "underlock-paired-v1",
    mode,
    model,
    providerSeed: null,
    maximumConcurrentCalls: concurrency,
    attemptsPerCase: 1,
    maximumDesignerRevisions: 1,
    generationBudget: mode === "rubric" ? RUBRIC_GENERATION : mode === "smoke" ? SMOKE_GENERATION : GENERATION,
    scoringBudget: mode === "smoke" ? null : SCORING,
    blindSettings: mode === "smoke" ? SMOKE_PLAY : PLAY,
    ...(mode === "rubric" ? { chatBudget: RUBRIC_CHAT, roleModels: {
      designer: model, blindPlaytester: routing?.playtestTransport?.model ?? model,
      complexRevision: routing?.complexRevisionTransport?.model ?? model, independentEvaluator: model,
    } } : {}),
    cases,
    sourceSha256,
  };
  const commitment = digest(settings);
  return {
    commitment,
    metadata: {
      protocol: settings.protocol, mode, model, providerSeed: settings.providerSeed,
      maximumConcurrentCalls: settings.maximumConcurrentCalls,
      attemptsPerCase: settings.attemptsPerCase, maximumDesignerRevisions: settings.maximumDesignerRevisions,
      generationBudget: settings.generationBudget, scoringBudget: settings.scoringBudget, blindSettings: settings.blindSettings,
      ...(settings.chatBudget ? {chatBudget:settings.chatBudget,roleModels:settings.roleModels} : {}),
      caseCount: cases.length, sourceSha256,
    },
  };
}

async function score(
  draft: unknown, brief: Brief, exclusions: ReadonlySet<string>,
  transport: ModelTransport, pool: ModelPool, budgets: ModelBudget[],
): Promise<ArmOutcome> {
  if (draft === undefined || draft === null) return { validation: "missing", solved: false };
  const eligibility = checkCandidateDraft(draft, brief, exclusions);
  if (!eligibility.ok) return { validation: "invalid", validationReason: eligibility.code, solved: false };
  const { checked: verified } = eligibility;
  const budget = new ModelBudget(SCORING);
  budgets.push(budget);
  try {
    // No publication or designer-history input: even unchanged pairs receive two fresh playtest sessions.
    const result = await playtest({ transport, pool, budget }, verified.spec, PLAY);
    return {
      validation: "valid",
      solved: result.solved,
      actions: result.actions,
      evaluatorOutcome: result.reason,
      specDigest: digest(verified.spec),
    };
  } finally {
    budget.dispose();
  }
}

export async function runEvaluation(
  mode: "fixture" | "live" | "rubric",
  transport: ModelTransport,
  cases: readonly CaseBrief[],
  onFreeze?: (commitment: string) => void,
  routing?: ModelRouting,
) {
  const concurrency = configuredConcurrency();
  const rubric = mode === "rubric";
  const plan = await frozen(mode, transport.model, cases, concurrency, routing);
  onFreeze?.(plan.commitment);
  const pool = new ModelPool({ concurrency });
  const budgets: ModelBudget[] = [];
  const startedAt = new Date().toISOString();
  const exclusions = excluded(rubric ? [...seeds, ...profileStarters] : seeds);
  const outcomes = await Promise.all(cases.map(async ({ id, mechanic, difficulty, theme }): Promise<PairOutcome> => {
    const brief = { mechanic, difficulty, theme };
    const budget = new ModelBudget(rubric ? RUBRIC_GENERATION : GENERATION);
    budgets.push(budget);
    const plainChatDraft = rubric ? oneShotChat(brief, transport, pool, budgets) : undefined;
    let candidate: CandidateResult;
    try {
      candidate = await runCandidate({ transport, pool, budget }, brief, rubric ? {
        excludedSignatures: exclusions, routing,
      } : { excludedSignatures: exclusions, playtestSettings: PLAY });
    } finally {
      budget.dispose();
    }
    const [baseline, treatment] = await Promise.all([
      score(rubric ? await plainChatDraft : candidate.original, brief, exclusions, transport, pool, budgets),
      score(rubric ? candidate.accepted?.spec : candidate.final, brief, exclusions, transport, pool, budgets),
    ]);
    return {
      id, mechanic, difficulty, baseline, treatment, revised: candidate.revised,
      carriedForward: !rubric && !candidate.revised && candidate.original != null,
      productionOutcome: candidate.status,
    };
  }));
  await drain(pool);
  outcomes.sort((a, b) => a.id.localeCompare(b.id));
  return {
    ...plan, startedAt, completedAt: new Date().toISOString(),
    comparison: rubric ? "Plain one-shot chat vs. a puzzle accepted by Underlock" : "First designer draft vs. final draft under production revision policy",
    baseline: summarize(outcomes.map(({ baseline }) => baseline)),
    treatment: summarize(outcomes.map(({ treatment }) => treatment)),
    revisedPairs: outcomes.filter(({ revised }) => revised).length,
    carriedForwardPairs: outcomes.filter(({ carriedForward }) => carriedForward).length,
    outcomes,
    usage: usageSummary(budgets),
  };
}

async function oneShotChat(brief: Brief, transport: ModelTransport, pool: ModelPool, budgets: ModelBudget[]): Promise<unknown> {
  const budget = new ModelBudget(RUBRIC_CHAT);
  budgets.push(budget);
  try {
    const result = await pool.complete(transport, {
      messages: [{ role: "user", content: JSON.stringify({
        task: "Design one original, playable 3D workshop puzzle with a hidden rule. Match the brief and return a single puzzle in the required format.",
        brief,
        outputFormat: DESIGNER_SCHEMA,
      }) }],
      maxTokens: 3_800,
    }, budget);
    const text = result.message.content?.trim();
    if (!text) return undefined;
    const block = /^\x60\x60\x60(?:json)?\s+([\s\S]*?)\s*\x60\x60\x60$/i.exec(text);
    try { return JSON.parse(block?.[1] ?? text) ?? text; }
    catch { return text; }
  } catch (error) {
    if (error instanceof ModelFailure) return undefined;
    throw error;
  } finally {
    budget.dispose();
  }
}

async function liveHybrid(transport: ModelTransport, onFreeze: (commitment: string) => void) {
  const concurrency = configuredConcurrency();
  const plan = await frozen("smoke", transport.model, SMOKE_BRIEFS, concurrency);
  onFreeze(plan.commitment);
  const pool = new ModelPool({ concurrency });
  const budgets: ModelBudget[] = [];
  const attempts = [];
  const startedAt = new Date().toISOString();
  let accepted = false;
  for (const { id, mechanic, difficulty, theme } of SMOKE_BRIEFS) {
    const budget = new ModelBudget(SMOKE_GENERATION);
    budgets.push(budget);
    try {
      const candidate = await runCandidate({ transport, pool, budget }, { mechanic, difficulty, theme }, {
        excludedSignatures: excluded(), playtestSettings: SMOKE_PLAY,
      });
      const verified = candidate.accepted;
      accepted = candidate.status === "accepted" && verified?.hybridWitness === true;
      attempts.push({
        id,
        productionOutcome: candidate.status,
        revised: candidate.revised,
        diagnostics: candidate.diagnostics.map(({ stage, code, findings }) => ({
          stage, code,
          // Only the engine's static schema/ref/graph errors are safe to show here.
          ...(stage === "validation" && code === "invalid" && findings?.[0] ? { detail: findings[0] } : {}),
        })),
        ...(verified ? {
          modelCandidateVerified: true,
          freshBlindPlaytestPassed: candidate.status === "accepted",
          sameTokenDifferentRouteEffect: verified.hybridWitness,
          blindActions: verified.blindActions,
          specDigest: digest(verified.spec),
        } : {}),
      });
    } finally {
      budget.dispose();
    }
    if (accepted) break;
  }
  await drain(pool);
  return { ...plan, startedAt, completedAt: new Date().toISOString(), accepted, attempts, usage: usageSummary(budgets) };
}

/** Scripted transport for testing paired accounting only. Never offered in a live run. */
export function fixtureTransport(): ModelTransport {
  const fixtureSequence = structuredClone(tokenMachine);
  // Add a genuine transition so the production policy does not mistake this fixture for a stock reskin.
  fixtureSequence.nodes[0]!.moves!.press = "ejected";
  const fixtureRouting = structuredClone(switchboard);
  fixtureRouting.nodes[0]!.moves!.send = "buffer";
  const choices = {
    sequence: ["seat-amber", "seat-cobalt", "press", "seat-cobalt", "press"],
    routing: ["route-west", "send", "route-east", "send"],
  } as const;
  const answer = (content: string): ModelResponse => ({
    message: { role: "assistant", content },
    usage: { prompt_tokens: 15, completion_tokens: 5 },
  });
  return {
    model: "fixture-scripted-no-network",
    async complete(request) {
      const user = request.messages[1];
      if (user?.role !== "user") throw new ModelFailure("protocol");
      const input = JSON.parse(user.content);
      if (input.brief) {
        const { mechanic } = input.brief;
        if (mechanic === "hybrid") throw new ModelFailure("provider");
        const draft = structuredClone(mechanic === "sequence" ? fixtureSequence : fixtureRouting);
        if (mechanic === "sequence" && !("ownDraft" in input)) draft.nodes[0]!.moves!.press = "open";
        return answer(JSON.stringify(draft));
      }
      const actionIds = (input.scene?.actions ?? []).map((item: { id: string }) => item.id);
      const controls = actionIds.includes("seat-amber") ? choices.sequence : choices.routing;
      const toolResults = request.messages.filter((message) => message.role === "tool");
      const next = controls[toolResults.length];
      if (!request.tools || !next) {
        const latest = toolResults.at(-1);
        const observation = latest ? JSON.parse(latest.content).observation : undefined;
        return answer(JSON.stringify({
          inference: "Earlier actions change the outcome of the final control.",
          evidence: observation?.message ? [observation.message] : [],
          ambiguities: [],
        }));
      }
      return { ...answer(""), message: { role: "assistant", content: null, tool_calls: [{
        id: `call-${request.messages.length}`, type: "function", function: { name: "act", arguments: JSON.stringify({ actionId: next }) },
      }] } };
    },
  };
}

function cliArgs(args: string[]): { mode: Mode; out?: string } {
  const [flag, pathFlag, out, ...rest] = args;
  if (!["--fixture", "--live", "--smoke", "--rubric"].includes(flag ?? "") ||
      rest.length || (pathFlag && (pathFlag !== "--out" || !out))) {
    throw Error("Usage: node scripts/eval.ts --fixture|--live|--smoke|--rubric [--out destination.json]");
  }
  return { mode: flag!.slice(2) as Mode, out };
}

async function reserveOutput(target: string) {
  const taken = "Output path already exists or is reserved; choose a new path.";
  async function assertFree() {
    try { await lstat(target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; else throw error; }
    throw Error(taken);
  }
  await mkdir(dirname(target), { recursive: true });
  await assertFree();
  const pending = join(dirname(target), `.${basename(target)}.underlock-eval-pending`);
  try { await mkdir(pending, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw Error(taken); else throw error; }

  const scratch = join(pending, "result.json");
  async function release() {
    try { await unlink(scratch); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await rmdir(pending);
  }
  try {
    await assertFree();
    await writeFile(scratch, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    await release();
    throw error;
  }
  return {
    async publish(contents: string) {
      await writeFile(scratch, contents);
      // Same filesystem: link publishes complete data atomically and never overwrites a racing writer.
      try { await link(scratch, target); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw Error(taken); else throw error; }
    },
    release,
  };
}

async function main() {
  const { mode, out } = cliArgs(process.argv.slice(2));
  const reservation = out ? await reserveOutput(resolve(out)) : undefined;
  let lease: Awaited<ReturnType<typeof acquireLiveLease>>;
  let mayCloseLease = false;
  try {
    try { process.loadEnvFile(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw Error("Could not read .env."); }
    const transport = mode === "fixture" ? fixtureTransport() : configuredTransport();
    if (!transport) throw Error("Live LiteLLM is not configured. No model calls were made.");
    if (mode !== "fixture") {
      lease = await acquireLiveLease();
      if (!lease) throw Error("Stop the active live workshop/evaluation before using this shared gateway.");
    }
    const onFreeze = (value: string) => console.error(`Frozen ${mode} settings SHA-256: ${value}`);
    const result = mode === "smoke"
      ? await liveHybrid(transport, onFreeze)
      : await runEvaluation(mode, transport, mode === "rubric" ? RUBRIC_CASES : await loadCases(), onFreeze,
        mode === "rubric" ? configuredModelRouting(transport) : undefined);
    mayCloseLease = true;
    const content = JSON.stringify(result, null, 2) + "\n";
    await reservation?.publish(content);
    process.stdout.write(content);
    if ("accepted" in result ? !result.accepted : mode === "live" && result.baseline.valid + result.treatment.valid === 0) {
      process.exitCode = 1;
    }
  } finally {
    try {
      await reservation?.release();
    } finally {
      // An unexpected mid-flight failure releases the lease only when the process exits.
      if (lease && !mayCloseLease) {
        console.error("Evaluation ended before lease drain. No partial result was published.");
        process.exit(1);
      }
      await lease?.close();
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error: unknown) => {
    // Never print provider URLs, responses, request data, or stack traces.
    console.error(error instanceof Error && /^(Usage:|Output path|Could not read|Live LiteLLM|Stop the active)/.test(error.message)
      ? error.message : "Evaluation could not run or write its result. Check local configuration, lease, or output path.");
    process.exitCode = 1;
  });
}
