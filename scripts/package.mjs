import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(process.argv[2] ?? join(root, "submission", "underlock-current.zip"));
const core = [
  ".env.example", ".gitignore", "AGENTS.md", "ASSIGNMENT.md", "DESIGN.md", "README.md", "ARCHITECTURE.md", "CLAUDE.md",
  "index.html", "package.json", "package-lock.json", "tsconfig.json", "vite.config.ts",
  "evaluation/held-out-v1.json",
];
const optional = [
  "playwright.config.ts", "evaluation/results/live-hybrid.json", "evaluation/results/live-hybrid-final.json",
  "evaluation/results/live-hybrid-verified.json", "evaluation/results/live-hybrid-diagnostics.json",
  "evaluation/results/live-hybrid-stronger.json", "evaluation/results/live-hybrid-release.json",
  "evaluation/results/live-hybrid-current.json", "evaluation/results/live-hybrid-review-fixes.json",
  "evaluation/results/live-paired.json", "evaluation/results/live-rubric.json",
  "evaluation/results/live-riddle-stress.json", "evaluation/results/live-riddle-baseline.json", "evaluation/results/live-riddle-yield-after-repair.json",
];
const folders = ["client", "public", "server", "shared", "tests", "scripts", "docs"];
const source = /\.(?:ts|tsx|js|mjs|cjs|css|html|svg|json|md|png|webp|woff2)$/;
const credentialLike = /(?:sk-[A-Za-z0-9_-]{20,}|gh[opusr]_[A-Za-z0-9]{18,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

async function children(directory) {
  if (!(await lstat(join(root, directory))).isDirectory()) throw Error(`Not a regular source directory: ${directory}`);
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || !/^[\w.-]+$/.test(entry.name)) continue;
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) result.push(...await children(path));
    else if (entry.isFile() && source.test(entry.name)) result.push(path);
  }
  return result;
}

async function localCredentialValues() {
  let envFile = {};
  try {
    envFile = parseEnv(await readFile(join(root, ".env"), "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw Error("Could not safely check local .env.");
  }
  return [...new Set([...Object.entries(envFile), ...Object.entries(process.env)]
    .filter(([name, value]) => /(?:key|token|password|secret)/i.test(name) && typeof value === "string" && value.length >= 12)
    .map(([, value]) => value))];
}

function archiveTool(cwd, file, args) {
  const result = spawnSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0) throw Error(`${file} failed (is the standard ZIP utility installed?).`);
  return result.stdout;
}

async function main() {
  const optionalFiles = [];
  for (const file of optional) {
    try { await lstat(join(root, file)); optionalFiles.push(file); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  // The voice-over script is a personal recording aid, not part of the source package.
  const leftOut = new Set(["docs/DEMO.md"]);
  const paths = [...core, ...optionalFiles, ...(await Promise.all(folders.map(children))).flat()].filter((file) => !leftOut.has(file)).sort();
  const values = await localCredentialValues();
  const temporary = await mkdtemp(join(tmpdir(), "underlock-package-"));
  try {
    const staging = join(temporary, "source");
    for (const file of paths) {
      if (!(await lstat(join(root, file))).isFile()) throw Error(`Not a regular source file: ${file}`);
      const data = await readFile(join(root, file));
      const text = data.toString("utf8");
      if (credentialLike.test(text) || values.some((value) => text.includes(value))) {
        throw Error(`Potential credential found in ${file}; no archive was created.`);
      }
      // ZIP exactly the bytes we scanned, even if a source file changes during packaging.
      const target = join(staging, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data);
    }

    const archive = join(temporary, "underlock.zip");
    archiveTool(staging, "zip", ["-q", "-X", archive, ...paths]);
    const listed = archiveTool(staging, "unzip", ["-Z1", archive]).trimEnd().split("\n").sort();
    if (JSON.stringify(listed) !== JSON.stringify(paths)) throw Error("Archive entries did not match the checked allowlist.");
    // Test integrity before copying; never overwrite an existing deliverable.
    archiveTool(staging, "unzip", ["-tq", archive]);
    await mkdir(dirname(output), { recursive: true });
    await copyFile(archive, output, constants.COPYFILE_EXCL);
    const hash = createHash("sha256").update(await readFile(output)).digest("hex");
    console.log(`Archived ${paths.length} checked source files: ${output}\nSHA-256 ${hash}`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.code === "EEXIST" ? "Archive already exists; choose another output path." : error.message);
  process.exitCode = 1;
});
