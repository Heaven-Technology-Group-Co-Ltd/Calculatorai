// Shared plumbing for the Grok Build hooks. CommonJS on purpose: the repo is
// "type": "module", so a bare .js hook would load as ESM.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const PROJECT = process.env.CLAUDE_PROJECT_DIR || process.env.GROK_WORKSPACE_ROOT || process.cwd();

const readInput = () => {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
};

// PreToolUse reply. Grok reads top-level `decision` and `hookSpecificOutput.permissionDecision`.
const reply = (obj) => {
  process.stdout.write(JSON.stringify(obj) + "\n");
  return obj;
};

const allow = () => reply({ decision: "allow" });
const deny = (reason) => reply({ decision: "deny", reason });

const run = (cmd, args, timeout) =>
  spawnSync(cmd, args, { cwd: PROJECT, shell: true, encoding: "utf8", timeout });

const isCode = (p) => /\.(?:[cm]?[jt]sx?|rs|py|go)$/.test(p);

const isEnvFile = (p) => {
  const base = path.basename(p).toLowerCase();
  return base.startsWith(".env") && !/\.(example|sample|template|dist)$/.test(base);
};

// Grok names the tool; a shell call's text lives in toolInput.command.
// `toolInputTruncated: true` means the text was cut, so a text scan cannot vouch for it.
const textOf = (input) => {
  const ti = input.toolInput || {};
  if (input.toolInputTruncated) return null;
  return [ti.command, ti.content, ti.new_string].filter((s) => typeof s === "string").join("\n");
};

module.exports = { PROJECT, readInput, reply, allow, deny, run, isCode, isEnvFile, textOf };
