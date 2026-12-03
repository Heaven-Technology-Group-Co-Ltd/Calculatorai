# Calculatorai Cloudflare auto-deploy

GitHub Actions can build and deploy the `calculatorai` Worker at
`https://calculatorai.click` after a push to `main` (including merges). A local
commit, feature branch, pull request, or manual Verify workflow run never
publishes production. This does not start a local server.

## One-time setup

1. In GitHub **Settings → Environments**, create or review the `production`
   environment. Restrict deployment branches to `main`. Leave required reviewers
   off if deployment should be fully automatic; enable them for a manual gate.
2. Add environment secrets `CLOUDFLARE_ACCOUNT_ID` and
   `CLOUDFLARE_API_TOKEN`. Scope the token to the Cloudflare account and zone for
   `calculatorai.click` using Cloudflare's **Edit Cloudflare Workers** template.
   Do not commit the token or put it in a repository variable.
3. Review and merge the workflow, then set the **repository Actions variable**
   `CLOUDFLARE_AUTO_DEPLOY` to `true`. The next push to `main` starts the automated
   deploy. If you set it before merging, the merge itself can deploy. Set it to
   `false` (or remove it) to stop new automatic deploys; it does not cancel a run
   that is already deploying.

## What the workflow checks

The existing **Verify Cloudflare build** job must pass. The production job then
builds with `wrangler.production.toml`, checks the generated Worker name and
custom domain, and dry-runs Wrangler before exposing the deployment credentials.
Only one production deploy runs at a time. A queued or re-run revision is
skipped if it is no longer the head of `main` at the deploy step.

Check progress in **Actions → Verify Cloudflare build**. After the deploy step
succeeds, check the Worker in the Cloudflare dashboard before testing the live
site. If a release needs a rollback, use the Worker deployment history and
pause auto-deploy before pushing another release.

References: [Cloudflare Workers on GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
and [GitHub deployment environments](https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments).

## Footer version

Vinext builds show a label such as `Release v0.1.0+build.26.a1b2c3d`. The
base release is read from `package.json`. The build number is the number of
first-parent commits through the source revision, followed by its short Git
SHA. A new main revision gets a new label. Retries and rollbacks display the
label of the revision actually built; they do not create a new release.

The Cloudflare workflow fetches full history and verifies the expected label
in the compiled client assets before deployment. Manual Vinext builds from a
shallow checkout show the SHA without a build number; builds without Git
metadata and Next.js fallback builds show the base release. This does not
modify `package.json`, create Git tags, or change Desktop versioning.
