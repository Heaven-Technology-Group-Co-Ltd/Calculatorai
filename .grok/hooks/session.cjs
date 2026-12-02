// SessionStart only: Grok forwards a SessionStart handler's context to the
// model, so print the protocol here. Passive events read stdout for a JSON
// systemMessage only, and PostToolUse only reads JSON from a reply event -
// the Claude-side "remind about Log.txt on dirty Stop" hook has no Grok
// equivalent and is intentionally absent.
process.stdout.write(
  "Project protocol: read CLAUDE.md, RULE.md, then the last ~40 lines of Log.txt before coding. " +
    "Log mid-task. Next.js and vinext/Cloudflare builds are both live during the migration: " +
    "after editing src/, run `pnpm run type-check` for Next and `pnpm run type-check:vinext` for the Worker. " +
    "The Stop gate at .grok/hooks/gates.cjs block completion until those pass."
);
process.exit(0);
