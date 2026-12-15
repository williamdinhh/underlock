import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFile as command } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fixtureTransport, loadCases, runEvaluation, summarize } from "../scripts/eval.ts";
import { switchboard, tokenMachine } from "../server/seeds.ts";

test("missing and invalid attempts are failures; zero valid denominator is unavailable", () => {
  assert.deepEqual(summarize([
    { validation: "missing", solved: false },
    { validation: "invalid", solved: true }, // a claimed win on an invalid draft is not counted
  ]), {
    attempted: 2, valid: 0, invalid: 1, missing: 1, solved: 0,
    solvedOfAttempted: 0, invalidOrMissingOfAttempted: 1, solvedOfValid: null,
  });
  assert.equal(summarize([]).solvedOfAttempted, null);
});

test("the evaluator freezes and honors the configured model concurrency", async () => {
  const previous = process.env.LITELLM_CONCURRENCY;
  process.env.LITELLM_CONCURRENCY = "1";
  const fixture = fixtureTransport();
  let active = 0;
  let peak = 0;
  try {
    const result = await runEvaluation("fixture", {
      model: fixture.model,
      async complete(request, signal) {
        peak = Math.max(peak, ++active);
        try {
          await setImmediate();
          return await fixture.complete(request, signal);
        } finally { active--; }
      },
    }, await loadCases());
    assert.equal(result.metadata.maximumConcurrentCalls, 1);
    assert.equal(peak, 1);
  } finally {
    if (previous === undefined) delete process.env.LITELLM_CONCURRENCY;
    else process.env.LITELLM_CONCURRENCY = previous;
  }
});

test("paired fixture freezes before model use, scores unchanged drafts separately, and sorts results", async () => {
  const fixture = fixtureTransport();
  let commitment: string | undefined;
  const viewsByTitle = new Map<string, Set<string>>();
  const output = await runEvaluation("fixture", {
    model: fixture.model,
    async complete(request, signal) {
      assert.match(commitment ?? "", /^[a-f0-9]{64}$/, "freeze must happen before model requests");
      const initial = request.messages[1];
      assert.equal(initial?.role, "user");
      if (initial?.role === "user") {
        const { scene, brief } = JSON.parse(initial.content);
        if (scene) {
          const ids = viewsByTitle.get(scene.title) ?? new Set();
          ids.add(scene.id);
          viewsByTitle.set(scene.title, ids);
          assert(!initial.content.includes("A tidal observatory"));
          assert(!initial.content.includes("\"nodes\""));
        }
        if (brief) {
          assert.equal(typeof brief.theme, "string");
          const count = ["A meteorite assay desk", "A tidal observatory", "A kiln dispatch bench"]
            .filter((theme) => initial.content.includes(theme)).length;
          assert.equal(count, 1, "designer must not see other held-out briefs");
        }
      }
      return fixture.complete(request, signal);
    },
  }, (await loadCases()).reverse(), (value) => { commitment = value; });
  assert.equal(output.commitment, commitment);
  for (const path of ["scripts/eval.ts", "server/agents.ts", "server/engine.ts", "server/model.ts", "server/schema.ts", "server/seeds.ts"]) {
    const bytes = await readFile(new URL(`../${path}`, import.meta.url));
    assert.equal(output.metadata.sourceSha256[path], createHash("sha256").update(bytes).digest("hex"), path);
  }
  assert.deepEqual(output.outcomes.map(({ id }) => id), ["E01", "E02", "E03"]);
  assert.equal(output.baseline.solvedOfAttempted, 1 / 3);
  assert.equal(output.treatment.solvedOfAttempted, 2 / 3);
  assert.equal(output.baseline.invalid, 1);
  assert.equal(output.baseline.missing, 1);
  assert.equal(output.treatment.invalid, 0);
  assert.equal(output.treatment.missing, 1);
  assert.equal(output.revisedPairs, 1);
  assert.equal(output.carriedForwardPairs, 1);
  assert.equal(output.usage.totalCostUsd, null);
  assert.equal(viewsByTitle.get("Signal Switchyard")?.size, 3, "one production playtest and two distinct evaluation sessions");
  assert(!JSON.stringify(output).includes("A tidal observatory"), "report exposes no held-out prompt text");
});

test("wrong-brief, seed reskin, and fake hybrid drafts fail both arms before evaluator calls", async () => {
  const cases = await loadCases();
  for (const [mechanic, reason] of [
    ["routing", "brief-mismatch"], ["sequence", "duplicate"], ["hybrid", "hybrid-missing"],
  ] as const) {
    let calls = 0;
    let blindCalls = 0;
    const brief = cases.find((candidate) => candidate.mechanic === mechanic)!;
    const draft = { ...tokenMachine, ...(mechanic === "hybrid" ? { mechanic } : {}), title: "Reskinned prototype" };
    const result = await runEvaluation("fixture", {
      model: "mismatched-draft-fixture",
      async complete(request) {
        calls++;
        if (request.tools || (request.messages[1]?.role === "user" && JSON.parse(request.messages[1].content).scene)) blindCalls++;
        return { message: { role: "assistant", content: JSON.stringify(draft) } };
      },
    }, [brief]);
    assert.equal(calls, 2, "only original and revision designer requests");
    assert.equal(blindCalls, 0);
    assert.deepEqual(result.outcomes[0]!.baseline, { validation: "invalid", validationReason: reason, solved: false });
    assert.deepEqual(result.outcomes[0]!.treatment, { validation: "invalid", validationReason: reason, solved: false });
  }
});

test("rubric compares one user-only request with an accepted production puzzle and keeps scoring blind", async () => {
  const [brief] = (await loadCases()).filter(testCase => testCase.mechanic === "routing");
  assert(brief);
  const fixture = fixtureTransport();
  const baseline = structuredClone(switchboard);
  baseline.nodes[0]!.moves!.send = "buffer";
  baseline.title = "Plain chat output";
  const production = { ...baseline, title: "Production output" };
  let chatCalls = 0;
  let productionDrafts = 0;
  const result = await runEvaluation("rubric", {
    model: fixture.model,
    async complete(request, signal) {
      if (request.messages.length === 1) {
        chatCalls++;
        assert.equal(request.messages[0]?.role, "user");
        assert.equal(request.tools, undefined);
        const input = JSON.parse(request.messages[0]!.content!);
        assert.deepEqual(input.brief, { mechanic: brief.mechanic, difficulty: brief.difficulty, theme: brief.theme });
        assert(Object.hasOwn(input, "outputFormat"));
        assert(!Object.hasOwn(input, "publicExampleSummaries"));
        return { message: { role: "assistant", content: JSON.stringify(baseline) } };
      }
      const input = JSON.parse(request.messages[1]!.content!);
      if (input.brief) {
        productionDrafts++;
        return { message: { role: "assistant", content: JSON.stringify(production) } };
      }
      assert.equal(input.brief, undefined);
      assert(!request.messages[1]!.content!.includes("\"nodes\""));
      if (input.scene.title === production.title) {
        return { message: { role: "assistant", content: JSON.stringify({ inference: "I am stuck", evidence: [], ambiguities: [] }) } };
      }
      return fixture.complete(request, signal);
    },
  }, [brief]);
  assert.equal(chatCalls, 1);
  assert.equal(productionDrafts, 2);
  assert.equal(result.metadata.chatBudget?.maxCalls, 1);
  assert.equal(result.metadata.roleModels?.independentEvaluator, fixture.model);
  assert.equal(result.baseline.solvedOfAttempted, 1);
  assert.equal(result.treatment.missing, 1, "a valid but unpublished production draft cannot count");
  assert.equal(result.treatment.solvedOfAttempted, 0);
  assert(!JSON.stringify(result).includes(brief.theme));
  assert(!JSON.stringify(result).includes(baseline.title));
});

test("evaluation CLI rejects occupied output before live setup and atomically publishes complete artifacts", async () => {
  const exec = promisify(command);
  const program = fileURLToPath(new URL("../scripts/eval.ts", import.meta.url));
  const temp = await mkdtemp(join(tmpdir(), "underlock-evaluation-test-"));
  const output = join(temp, "result.json");
  const canRun = { env: { ...process.env, UNDERLOCK_OFFLINE: "1" } };
  try {
    await writeFile(output, "original evidence");
    await assert.rejects(exec(process.execPath, [program, "--live", "--out", output], canRun), {
      stderr: /Output path already exists or is reserved/,
    });
    assert.equal(await readFile(output, "utf8"), "original evidence");
    const newPath = join(temp, "new-result.json");
    await assert.rejects(exec(process.execPath, [program, "--live", "--out", newPath], canRun), {
      stderr: /Live LiteLLM is not configured/,
    });
    assert.deepEqual(await readdir(temp), ["result.json"], "failed reservation leaves no scratch");
    const response = await exec(process.execPath, [program, "--fixture", "--out", newPath], canRun);
    const published = await readFile(newPath, "utf8");
    assert.equal(published, response.stdout);
    assert.equal(JSON.parse(published).metadata.mode, "fixture");
    assert.deepEqual((await readdir(temp)).sort(), ["new-result.json", "result.json"]);
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
});
