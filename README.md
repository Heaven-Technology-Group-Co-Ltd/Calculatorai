# CalculatorAI

CalculatorAI is a multilingual web calculator and formula library for school,
university, and applied mathematics. This repository contains the website and
its server-side APIs.

**[Open CalculatorAI](https://calculatorai.click/)** · [Service status](https://calculatorai.click/status) · [Contributors](CONTRIBUTORS.md) · [MIT License](LICENSE)

> CalculatorAI คือเว็บรวมสูตรคณิตศาสตร์และเครื่องมือคำนวณ รองรับหลายภาษา
> พร้อมประวัติการคำนวณสำหรับผู้ใช้ที่เข้าสู่ระบบ

## Features

- Browse formulas by education level or subject, or search by formula name,
  category, or expression.
- Use the calculator interface in Thai, English, Japanese, Chinese, or Korean.
- Sign in to use account history. Administrative tools and billing integrations
  are separate, permission-controlled parts of the web application.

## Repository layout

| Path | Purpose |
| --- | --- |
| `src/app/` | Web pages and API routes |
| `src/components/`, `src/lib/` | Interface, formula catalog, calculation logic, and tests |
| `public/` | Static website assets |
| `supabase/` | Database migrations for the web application |
| `.github/workflows/`, `wrangler.*.toml` | CI and Cloudflare build/deployment configuration |

The standalone Desktop app, Discord bot, and local working notes are outside
the scope of this public web repository. See [repository scope](docs/public-web-repo-scope.md).

## Install and check

Use Node.js **24** and **pnpm 11.0.9**, as pinned in [.nvmrc](.nvmrc) and [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm type-check
pnpm lint
pnpm test
pnpm build:cloudflare-production
```

The last command builds the production Worker; it does not deploy it. Real
accounts, payments, and email require separately configured services. Keep
credentials out of Git and use test environments for integration checks.

See [Cloudflare deployment](docs/cloudflare-auto-deploy.md) and
[billing rollout](docs/RECURRING-BILLING-ROLLOUT.md) for operational guidance.

## License

CalculatorAI's own source code is licensed under the [MIT License](LICENSE).
Third-party packages and assets retain their own terms. The license does not
grant permission to use third-party trademarks or branding.
