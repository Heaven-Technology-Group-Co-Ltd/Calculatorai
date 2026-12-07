# Public web repository scope

| Keep in the public tree | Why |
|---|---|
| `src/`, `public/`, `supabase/` | Website, server-side APIs, web assets and database migrations. |
| Package manifests, lockfile, compiler/lint/test settings and CI | A fresh checkout can install and validate the web app independently. |
| Cloudflare, Next.js/Vinext, Netlify and PM2 configuration | Existing web build/hosting paths; no live configuration changed by this proposal. |
| Operational deployment and billing docs, coding standards, Log and contributors | Necessary maintenance context, project history and attribution. |

| Exclude from the public working tree | Reason |
|---|---|
| `desktop/`, `discord-bot/` | Standalone clients/services, not needed to build the website. Keep their source outside the public web tree. |
| `math-calculator-vault/`, `Report/`, `reports/`, `verify-evidence/` | Prior work logs, reviews and generated proof; retain as local history. This change is not a deletion of active PR #25 or #26. |
| `scripts/v3/measure.py` and `audit-data/` | Retired audit helper and its input/output material are kept together outside the web build. |
| `.mcp.json`, old root plans and superseded review/incident/spec documents | Local tooling and historical planning, not a web runtime dependency. |

Web API routes for Discord reporting/admin integration and their payloads remain
unchanged. Web CI still checks types, lint, unit tests and the web build. It no
longer builds the separate Desktop or Discord bot. The web signing test keeps its
canonical bytes and digest checks; any later shared contract change must be
validated against the standalone bot as well.

Before merging: preserve the reviewed removed paths in the local repo's ignored
archive and confirm where to run any active standalone workload. Existing Git
history, tags and open branches are not purged by this change. Do not merge or
deploy until the owner has reviewed the proposed removals.
