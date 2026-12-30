# Deploy environment gate

Three checks that run in `.github/workflows/deploy.yml`, on every PR (preview) and every promotion
to production. Together they answer: **is this environment correctly configured, can those
credentials actually reach each service, and does the deployed app work?**

They exist because of a specific failure. Every fault in the 2026-08-03 R2/Google-OAuth session was
**a value that was present, non-empty, and wrong** — `R2_ENDPOINT` holding the whole
`R2_ENDPOINT=https://…` line pasted into Vercel's value field, a literal `<account-id>` on Railway,
`replace-me` credentials. `isR2Available()` is a presence check, so it returned true, the app
reported storage as available, and every upload threw 500 instead of degrading to the designed 503.
`npm run env:check` could not have caught any of it either: `getRuntimeEnvValidation` records a key
as missing only when it is **falsy**.

Closes **OBS-D1** and **OBS-D3**, and the probe half of **INCIDENT-2026-07-16**.

## The three layers

Each catches something the others structurally cannot. That separation is the whole design — do
not collapse them.

| Layer              | Command                               | Runs                                               | Catches                                   |
| ------------------ | ------------------------------------- | -------------------------------------------------- | ----------------------------------------- |
| 1. Shape           | `npm run verify:deploy-env`           | runner, after `vercel pull`, before `vercel build` | present-but-wrong values. No network.     |
| 2. Live connectors | `npm run connectors:status:live`      | same spot, same pulled env                         | credentials that do not reach the service |
| 3. Smoke           | `node scripts/deploy/smoke.mjs <url>` | after deploy                                       | anything only the deployed runtime shows  |

The smoke makes three checks: `/api/health` with each connector it reports, the home page, and the
English home page. The third one opens `/en` without a cookie and must end at `/en`, on the origin of
the base address, on a page whose `<html>` tag says `lang="en"`, so a deployment that leads `/en`
back to Indonesian or away to another origin is red.

Layers 1 and 2 **prevent** a bad config — they run before anything is built, so production keeps
serving the previous deployment. Layer 3 **detects** a bad deploy: nothing can test a deployment
that does not exist yet. A red smoke means roll back with
`gh workflow run deploy.yml --ref <last-good-sha>`.

On production the smoke runs **last**, after the Railway worker step, so web and worker promote in
lockstep and the check sees the whole promoted system rather than half of one.

## The Railway worker step

`railway-worker-deploy.mjs` deploys the worker and reports the **build's** outcome. It replaced
`railway up --ci`, which derives its exit code from the build-LOG STREAM and therefore exits 1 when
it merely loses that connection — as it did on run #30923921869, where the build went on to succeed
and the worker booted correctly while CI reported failure. **That is not cosmetic: because the step
is upstream of the smoke, a false failure SKIPS the production smoke test entirely**, so a deploy
ships unverified. It also trains an operator to wave through a red worker step, which is exactly
when a real failure gets missed.

The script detaches (`railway up --detach`) and polls `railway status --json`. Two details are
load-bearing:

- **The new deployment is identified by its id CHANGING**, never by reading "the latest one". A
  poll issued before Railway registers the new deployment would otherwise read the PREVIOUS
  deployment's terminal `SUCCESS` and report a deploy that never happened — the same
  reports-success-does-nothing failure the rest of this gate exists to prevent.
- **Every environment is walked**, rather than assuming which one the token is scoped to. A
  project token may expose one environment or several; guessing would poll the wrong worker.

A transient `railway status` failure is not treated as a deploy failure — it keeps polling to the
15-minute deadline. On timeout it says the build may still be running and tells you to check the
build-logs URL before redeploying, because a redeploy on top of a live build is how you get two.

Build logs are still reachable at the URL `railway up` prints; only the streaming is gone.

## What the worker checks at its start

The gate reads what Vercel holds, so the worker checks its own settings after it has started
(`src/worker/worker-self-check.ts`). It checks that the database, Redis, Meilisearch and R2 answer,
and that the database connection is the expected database and role for `APP_ENV`. Resend and
Anthropic are not asked. The database and role are asked only after the database has answered.
Local and test run no check.

A failed check does not stop the worker or turn the deploy red. The Railway worker log carries it as
`worker.self_check.failed` with the check and the kind of failure. With `SENTRY_DSN` set, Sentry also
gets `worker_self_check_<check>`. Three kinds of failure read as words:

- `not configured`: a setting the service needs is absent, so nothing was asked
- `no answer`: the service did not answer within 30 seconds
- `database: observed ...` or `role: observed ...`: the database or role mismatch, with the value
  found and the value expected

Once every check has ended, the log has one `worker.self_check.completed` line that names the failed
checks, or none.

The checks run only after `runtime.start()` has succeeded, so a `REDIS_URL` that stops the start is
not reported by them.

## Running them by hand

Against whatever is in `.env.local`:

```bash
npm run verify:deploy-env -- --environment=production
npm run connectors:status:live
node scripts/deploy/smoke.mjs https://lombakita.com
```

Against a real deployed environment, without touching your local `.vercel/`:

```bash
vercel env pull --environment=preview /tmp/.env.preview
npm run verify:deploy-env -- --environment=preview --env-path=/tmp/.env.preview --require-env-file
npm run connectors:status:live -- --environment=preview --env-path=/tmp/.env.preview --require-env-file
rm /tmp/.env.preview   # it holds live credentials
```

`--require-env-file` is the anti-silent-no-op guard: without it, a Vercel CLI change that moves the
pulled file would leave the checks running against an empty environment and reporting whatever that
produces.

## Extending it

**Adding a connector or a required environment variable means editing two places**, or the gate
silently covers less than it appears to:

1. `src/config/env-shape.ts` — add a `DEPLOY_ENV_KEY_SPECS` entry with `requiredIn` and, where the
   value has a recognisable form, a `rule`. The `inspects every key…` test in `env-shape.test.ts`
   pins the full list, so a forgotten entry fails there rather than quietly narrowing the gate.
2. `src/server/connectors/status.ts` — add a `runConnectorProbe` call, with an
   `is<X>Configured()` / `probe<X>()` pair next to the client it probes.

**A probe must be able to fail on the most likely misconfiguration.** `probeMeilisearch` originally
called the unauthenticated `/health`, which answers `available` to anyone who can reach the host
whatever key they supply — so it reported ok throughout the weeks the preview key was dead. It now
runs the same query the public listing runs. A probe that cannot fail is worse than no probe,
because it reports success.

## Things that will bite you again

- **`--env-file` is a reserved Node CLI flag.** Node parses it even when it appears after the
  script path and exits before the script runs. The flag here is `--env-path`.
- **Vercel Deployment Protection does not answer 401.** It answers 302 to `vercel.com/sso-api`, and
  `fetch` follows that to a **200** HTML login page. The smoke detects it by where the redirect
  chain ended, and asserts the homepage body carries the app's own marker — a 200 alone proves
  nothing. Preview needs `VERCEL_AUTOMATION_BYPASS_SECRET` set in **both** Vercel (Deployment
  Protection → Protection Bypass for Automation) and the GitHub repo secrets; nothing enforces that
  the two match.
- **Do not send `x-vercel-set-bypass-cookie`.** It asks Vercel to set a cookie for later browser
  requests, which a one-shot script has no use for, and it broke the request outright as a bare
  `TypeError: fetch failed`.
- **Preview genuinely has no `APP_BASE_URL`** (Vercel injects it per deployment from `VERCEL_URL`),
  and `assertRuntimeEnv("web")` runs at module load in the probe import chain. Layer 2 therefore
  gets a placeholder base URL on preview, for the same reason `vercel build` already does. Layer 1
  deliberately does **not** — it must see the real, absent value rather than a placeholder that
  would satisfy its https rule.
- **`connectors-status.ts` imports `@/server/connectors/status` dynamically.** `serverEnv` snapshots
  `process.env` at module load (`env.server.ts:153`), so a static import would bind the environment
  as it stood _before_ the pulled file was read, and every probe would run against the wrong values.

## Deliberately not in the gate

Worker liveness (`npm run connectors:status:worker`) enqueues a real job and waits up to 20s for a
worker to consume it. The production gate runs in the same job that is about to redeploy the
worker, so a redeploy in flight would fail a check measuring the outgoing process. It is wired into
`getConnectorStatusPayload` and available on demand.
