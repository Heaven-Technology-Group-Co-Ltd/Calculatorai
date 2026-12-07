# CalculatorAI

CalculatorAI is a web calculator and formula library, with account history and
an administration dashboard. This repository contains the public web application
and its server-side APIs.

## Repository map

- `src/`: web pages, UI, API routes, business logic and tests.
- `public/`: static web assets.
- `supabase/`: database migrations required by the web application.
- `.github/workflows/` and `wrangler.*.toml`: validation and deployment.
- [Web repository scope](docs/public-web-repo-scope.md): what belongs here.
- [Operational deployment notes](docs/cloudflare-auto-deploy.md),
  [billing rollout](docs/RECURRING-BILLING-ROLLOUT.md) and [Log](Log.md).
- [Contributors](CONTRIBUTORS.md).

## Validation

Use the Node version in `.nvmrc` and the pnpm version in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm type-check
pnpm lint
pnpm test
pnpm build:cloudflare-production
```

A build does not deploy the site. Do not commit credentials or start a production
deployment from a review branch.
