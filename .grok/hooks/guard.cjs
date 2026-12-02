// PreToolUse: nothing destructive, nothing that silences a gate.
const path = require("node:path");
const { readInput, deny, allow, isCode, isEnvFile, textOf } = require("./lib.cjs");

const SHELL = new Set(["run_terminal_command", "Shell"]);
const EDIT = new Set(["search_replace", "hashline_edit", "write", "StrReplace", "EditNotebook"]);

const DESTRUCTIVE = [
  [/\brm\s+-(?:[a-zA-Z]*r[a-zA-Z]*f|[a-zA-Z]*f[a-zA-Z]*r)[a-zA-Z]*/, "rm -rf"],
  [/\bgit\s+push\b[^\n]*(?:--force(?!-)|(?<![\w-])-f(?![\w-]))/, "git push --force (use --force-with-lease)"],
  [/\bgit\s+reset\s+--hard\b/, "git reset --hard"],
  [/\bgit\s+clean\s+-[a-zA-Z]*f/, "git clean -f"],
  [/\bgit\s+checkout\s+--\s+\./, "git checkout -- ."],
  [/\bdrop\s+(?:table|database|schema)\b/i, "DROP table/database"],
  [/(?:^|[^0-9&>])>{1,2}\s*["']?[^\s"' ]*\.env(?:\.[\w-]+)?\b/, "redirect into .env"],
];

const SUPPRESSION = [
  [/--no-verify\b/, "--no-verify (skipping hooks)"],
  [/\b(?:it|test|describe|xit|xdescribe|xtest)\.(?:skip|only)\b/, "test.skip / test.only"],
  [/\b(?:pytest\.)?(?:skip|xfail)\(/, "skip() / xfail()"],
  [/@ts-(?:ignore|nocheck)\b/, "@ts-ignore / @ts-nocheck"],
  [/\beslint-disable(?:-next-line|-line)?\b/, "eslint-disable"],
  [/#!?\[allow\(/, "#[allow(..)]"],
  [/\b(?:todo|unimplemented)!\s*\(/, "todo!()/unimplemented!()"],
];

const hit = (s, table) => {
  for (const [re, why] of table) if (re.test(s)) return why;
  return null;
};

const input = readInput();
const tool = String(input.toolName || "");
const text = textOf(input);

if (SHELL.has(tool)) {
  if (text === null) return deny("Blocked by project hook: command was truncated before it could be scanned");
  const bad = hit(text, DESTRUCTIVE);
  if (bad) return deny("Blocked by project hook: " + bad);
  const quiet = hit(text, SUPPRESSION);
  if (quiet) return deny("Gate suppression blocked: " + quiet + " - fix the root cause instead");
  return allow();
}

if (EDIT.has(tool)) {
  const ti = input.toolInput || {};
  const file = String(ti.file_path || ti.path || ti.target_notebook || "");
  if (isEnvFile(file)) return deny("Blocked by project hook: .env files are off-limits (use .env.example)");
  if (!isCode(file)) return allow();
  if (text === null) return deny("Gate suppression scan skipped: edit was truncated; retry with a smaller change");
  const quiet = hit(text, SUPPRESSION);
  if (quiet) return deny("Gate suppression blocked in " + path.basename(file) + ": " + quiet + " - fix the root cause instead");
  return allow();
}

// Other tools (read_file, grep, MCP, subagents) are not ours to police.
return allow();
