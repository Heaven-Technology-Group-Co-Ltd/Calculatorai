// PostToolUse: lint-fix the edited file, then typecheck it. Failures exit 2 so
// Grok hands the message to the model.
const path = require("node:path");
const { PROJECT, readInput, run } = require("./lib.cjs");

const silence = () => process.exit(0);

const input = readInput();
const tool = String(input.toolName || "");
if (!["search_replace", "hashline_edit", "write", "StrReplace"].includes(tool)) silence();

const ti = input.toolInput || {};
const file = String(ti.file_path || ti.path || "");
if (!file || file.includes("node_modules") || file.includes(".next")) silence();
if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) silence();

const rel = path.relative(PROJECT, file) || file;
if (rel.startsWith("..")) silence(); // outside the repo: not ours to lint

const lint = run("pnpm", ["exec", "eslint", "--fix", JSON.stringify(rel)], 120000);
if (lint.status !== 0 && lint.status !== null) {
  process.stderr.write("eslint failed for " + rel + ":\n" + (lint.stdout || "") + (lint.stderr || "") + "\n");
  process.exit(2);
}

// tsc is a whole-project run; only a failure naming this file is this edit's.
const inSrc = rel.startsWith("src");
if (/\.tsx?$/.test(file) && inSrc && !process.env.HOOK_SKIP_TSC) {
  const tsc = run("pnpm", ["exec", "tsc", "--noEmit"], 240000);
  if (tsc.status !== 0 && tsc.status !== null) {
    const base = path.basename(file);
    const lines = ((tsc.stdout || "") + (tsc.stderr || ""))
      .split(/\r?\n/)
      .filter((l) => l && (l.includes(base) || /error TS/.test(l)));
    if (lines.some((l) => l.includes(base))) {
      process.stderr.write("tsc errors touching " + rel + ":\n" + lines.join("\n") + "\n");
      process.exit(2);
    }
  }
}

silence();
