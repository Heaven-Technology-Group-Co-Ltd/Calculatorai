// ponytail: answers "are the hooks wired right" - nothing more.
const { spawnSync } = require("node:child_process");
const assert = require("node:assert");
const path = require("node:path");

const HERE = __dirname;
const fire = (file, args = []) => (payload) =>
  spawnSync(process.execPath, [path.join(HERE, file), ...args], {
    input: JSON.stringify(payload || {}),
    encoding: "utf8",
    cwd: path.join(HERE, "..", ".."),
  });

const guard = fire("guard.cjs");
const denied = (r) => r.status === 0 && String(r.stdout).includes('"deny"');
const allowed = (r) => r.status === 0 && String(r.stdout).includes('"allow"');

// Grok input shape: toolName + toolInput.
const shell = (command, extra = {}) => ({ toolName: "run_terminal_command", toolInput: { command }, ...extra });
const edit = (file_path, field, extra = {}) =>
  ({ toolName: "search_replace", toolInput: { file_path, [field]: extra.text || "" }, ...extra });

// guard.cjs - destructive
assert(denied(guard(shell("rm -rf src"))), "rm -rf must be denied");
assert(denied(guard(shell("git push origin main --force"))), "force push must be denied");
assert(allowed(guard(shell("git push --force-with-lease"))), "force-with-lease must pass");
assert(allowed(guard(shell("pnpm test"))), "normal command must pass");

// guard.cjs - truncated shell command must be denied
assert(denied(guard({ toolName: "run_terminal_command", toolInput: { command: "rm -rf xx" }, toolInputTruncated: true })), "truncated command must be denied");

// guard.cjs - secrets
assert(denied(guard(edit(".env.local", "new_string"))), ".env write must be denied");
assert(denied(guard(edit("discord-bot/.env", "new_string"))), "nested .env edit must be denied");
assert(allowed(guard(edit(".env.example", "new_string"))), ".env.example must pass");
// Cursor preset naming uses `path` instead of `file_path`.
assert(denied(guard({ toolName: "StrReplace", toolInput: { path: ".env" } })), "Cursor `path` field must resolve");

// guard.cjs - gate suppression
assert(denied(guard(edit("src/a.ts", "content", { text: "// @ts-ignore\nconst x = 1" }))), "@ts-ignore in code must be denied");
assert(denied(guard(edit("src/a.ts", "new_string", { text: "/* eslint-disable */" }))), "eslint-disable must be denied");
assert(denied(guard(shell("git commit --no-verify -m x"))), "--no-verify must be denied");
assert(allowed(guard(edit("docs/notes.md", "content", { text: "never use @ts-ignore" }))), "docs may mention @ts-ignore");

// guard.cjs - untouched tools
assert(allowed(guard({ toolName: "read_file", toolInput: { target_file: ".env" } })), "reads are not policed");
assert(allowed(guard({ toolName: "grep", toolInput: { pattern: "rm -rf" } })), "grep patterns are not commands");
assert(allowed(guard({ toolName: "mcp__x__y", toolInput: {} })), "MCP tools get an allow");

// session.cjs - always exits 0
for (const ev of [[], ["SessionStart"], ["Unknown"]]) {
  assert.strictEqual(fire("session.cjs", ev)({}).status, 0, "session.cjs " + ev.join(",") + " must exit 0");
}

// gates.cjs - --list exits 0 and names the vinext gate when it is wired
const list = fire("gates.cjs", ["--list"])({});
assert.strictEqual(list.status, 0, "gates --list must exit 0");
assert(String(list.stdout).includes("typecheck"), "gates --list must name the typecheck gate");

console.log("grok hooks: ok");
