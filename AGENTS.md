# Shared CalculatorAI memory

- At startup, keep this checkout as the active worktree. Read each instruction file once per task, including any local startup steps below. Follow this branch’s rules for its scope, priorities and checks.
- Before work, read and follow [Main’s shared rules](../Calculatorai/AGENTS.md) for project memory. Resolve the hub from the first checkout in `git worktree list --porcelain` and verify it is on `main`. If the sibling path differs, use that verified root.
- In the hub, read [Architecture](../Calculatorai/.wiki/ARCHITECTURE.md), only the state matching the active checkout under [states](../Calculatorai/.wiki/states/), and the last 20 lines of [Experiments](../Calculatorai/.wiki/EXPERIMENTS.md). Use the exact suffix after `Calculatorai-` from `git rev-parse --show-toplevel` plus `.md`. Verify the recorded path.
- Follow Main’s shared logging rules. At handoff, update only that state file. If the hub or mapping cannot be verified, report the issue without creating a local wiki or writing to another state.

# Calculatorai public web repository

This repository contains the Calculatorai web application and the files needed
to build, test, and deploy it. Do not commit local notes, secrets, generated
evidence, or the standalone Desktop and Discord bot projects.

- See [RULE.md](RULE.md) for web coding standards. Keep change history in the local `Log.md`; do not commit it.
- Build and test the web app before proposing changes. Do not deploy from a review branch.
- Keep server-side routes and integration contracts compatible with their clients.
  If the external Discord bot contract changes, validate both sides in their own projects.
- Keep credentials and local archives out of Git. Never copy them into examples or logs.

- **Context Guard:** After every ~8–10 tool calls or when context feels long (roughly >40% of your window), do NOT keep expanding the session. Immediately write progress and the exact next step to `.wiki/states/<Worktree>.md`, log results to `.wiki/EXPERIMENTS.md`, output `[HANDOFF_READY]`, and stop.