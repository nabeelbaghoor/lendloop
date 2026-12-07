# LendLoop

**Borrow what you need. Lend what you don't.**

LendLoop is a neighborhood tool-lending board. Neighbors list tools they are willing to lend, request to borrow them for a date range, and n8n takes care of the notifications and the overdue reminders.

Stack: Next.js 16 (App Router), TypeScript, Tailwind, Clerk (auth), Convex (data and backend logic), n8n (workflow automation, self-hosted with Docker).

- [What it does](#what-it-does)
- [Architecture](#architecture)
- [Local setup](#local-setup)
- [Environment variables](#environment-variables)
- [Roles and access control](#roles-and-access-control)
- [Automation with n8n](#automation-with-n8n)
- [Security and data minimization](#security-and-data-minimization)
- [Tests and verification](#tests-and-verification)
- [Project structure](#project-structure)
- [What I'd change for production](#what-id-change-for-production)

## What it does

**Public page (`/`)**: the LendLoop name and tagline, a read-only list of tools that are available right now (name and category only, no owner details), and a "Sign in to lend or borrow" button that opens Clerk's sign-in.

**Signed-in dashboard (`/dashboard`)**

| View | What you can do |
| --- | --- |
| Browse tools | See every tool with its availability ("Available" or "On loan until Dec 9"), the lender's name and Trusted Lender badge, and already booked dates. Filter by category. Request a tool for a date range. |
| My listings | List a tool (name, category, condition, short description), edit it or delete it. |
| My requests | Track your requests, cancel pending ones, and see automation activity such as "Lender notified 3 minutes ago" or "Overdue reminder sent 2 days ago". |
| Incoming requests | Approve or decline requests for your tools and mark loans as returned. |

**Admin (`/admin`)**: mark lenders as Trusted Lender, view every loan, and see failed notifications and failed n8n runs. Admins also get a "Remove listing" button on every tool in Browse.

Rules worth knowing:

- Dates are calendar days. A request must start no earlier than today (with one day of slack for time zones), end on or after its start, last at most 30 days and start within 180 days.
- A request cannot overlap an approved loan. Approval re-checks this inside the same transaction, and approving one request automatically declines other pending requests for overlapping dates.
- You cannot borrow your own tool, and you can have one pending request per tool (10 pending in total).
- Owners cannot delete a tool while it has an approved loan; admins can remove any listing. Removing a listing cancels its pending requests and notifies those borrowers.
- The lender marks a loan as returned. Overdue means approved and past its end date.

## Architecture

```mermaid
flowchart LR
  Browser["Browser<br/>Next.js + Clerk"] -- "queries and mutations<br/>(Clerk JWT)" --> Convex[("Convex<br/>functions + database")]
  Convex -- "scheduled action<br/>signed POST, retries" --> Notify["n8n<br/>Request notifications"]
  Reminders["n8n<br/>Overdue reminders (daily)"] -- "signed POST<br/>/n8n/overdue-loans" --> Convex
  Reminders -- "signed POST<br/>/n8n/reminder-result" --> Convex
  Notify -. "on failure" .-> Errors["n8n<br/>Error handler"]
  Reminders -. "on failure" .-> Errors
  Errors -- "signed POST<br/>/n8n/workflow-error" --> Convex
```

- **Next.js** renders the pages. All data comes from Convex through live queries, so lists update instantly when someone approves a request or a reminder is recorded. `src/proxy.ts` runs Clerk's middleware; it is not used for access control.
- **Clerk** signs users in. Convex verifies the Clerk JWT (`convex/auth.config.ts`), and every Convex function reads the caller from `ctx.auth.getUserIdentity()`.
- **Convex** owns the data model (`convex/schema.ts`), the business rules and access control (`tools.ts`, `loans.ts`, `users.ts`), the outbound integration (`automation.ts`) and the HTTP endpoints n8n calls (`http.ts`).
- **n8n** runs three workflows (`n8n/workflows/*.json`): request notifications, daily overdue reminders and a shared error handler.

The request notification flow, step by step:

1. A mutation changes a request (created, approved, declined, cancelled, returned).
2. In the same transaction it inserts an `automationEvents` row (ids only) and schedules `automation.deliverRequestEvent`. This is a transactional outbox: if the mutation rolls back nothing is sent, if it commits delivery is guaranteed to be attempted.
3. The action builds the minimal payload, signs it and POSTs it to the n8n webhook. It needs an explicit `{"ok": true, "eventId": ...}` acknowledgement to count the event as sent.
4. Failures are retried with exponential backoff and jitter (10s, 30s, 90s, 270s; 5 attempts). After the last attempt, or on a non-retryable answer such as 401, the event is marked `failed` and shows up in the app.

## Local setup

### Prerequisites

- Node.js 22 or newer (the Convex CLI requires it; there is an `.nvmrc`).
- Docker, for n8n.
- A Clerk application. A free development instance works, or run `npx clerk@latest init` for temporary development keys without an account.

### 1. App and Convex

```bash
npm install
cp .env.example .env.local
npx convex dev          # creates a dev deployment, writes CONVEX_DEPLOYMENT and NEXT_PUBLIC_CONVEX_URL
```

Prefer not to create a Convex account? `CONVEX_AGENT_MODE=anonymous npx convex dev` runs a local Convex backend (client on `http://127.0.0.1:3210`, HTTP actions on `http://127.0.0.1:3211`).

Keep `npx convex dev` running in its own terminal.

### 2. Clerk

1. Put `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` in `.env.local`.
2. Connect Clerk to Convex: in the Clerk dashboard enable the Convex integration, or create a JWT template named `convex` (audience `convex`). The template should include `name`, `email` and `email_verified` (the default Convex template does). Without them, names fall back to "Neighbor" and notifications have no address.
3. Copy your Clerk Frontend API URL (for example `https://your-app.clerk.accounts.dev`); it becomes `CLERK_JWT_ISSUER_DOMAIN` below.

### 3. Convex deployment variables

These live on the Convex deployment, not in `.env.local`:

```bash
cp .env.convex.example .env.convex      # fill it in
npx convex env set --from-file .env.convex
```

To make yourself admin, sign in once, copy your Clerk user id (`user_...`) from the Clerk dashboard and put it in `ADMIN_USER_IDS`. Role changes apply on the next request; no redeploy needed.

### 4. Run the app

```bash
npm run dev        # http://localhost:3000
```

### 5. n8n

```bash
cp n8n/.env.example n8n/.env        # set N8N_ENCRYPTION_KEY, LENDLOOP_WEBHOOK_SECRET, CONVEX_SITE_URL
docker compose up -d
docker compose exec n8n n8n import:workflow --separate --input=/workflows
docker compose exec n8n n8n update:workflow --id=LLreqNotify00001 --active=true
docker compose exec n8n n8n update:workflow --id=LLoverdueRemind1 --active=true
docker compose restart n8n
```

Then open http://localhost:5678, create the local owner account, and check that "LendLoop: Request notifications" and "LendLoop: Overdue reminders" are active.

Importing through the CLI keeps the workflow ids from the files, which is what `settings.errorWorkflow` refers to. If you import through the editor instead, open each workflow's settings and pick "LendLoop: Error handler" as the error workflow.

**Connecting the two sides**

| Convex runs... | `N8N_REQUEST_WEBHOOK_URL` (Convex) | `CONVEX_SITE_URL` (n8n/.env) |
| --- | --- | --- |
| Locally (anonymous mode) | `http://127.0.0.1:5678/webhook/lendloop-request-events` | `http://host.docker.internal:3211` |
| In the cloud | a public HTTPS URL for n8n, e.g. a tunnel: `cloudflared tunnel --url http://localhost:5678`, then `https://<tunnel>/webhook/lendloop-request-events` | `https://<deployment>.convex.site` |

**Trying it out**

- Request a tool as one user, approve it as another, and watch `docker compose logs -f n8n`: each event logs a mock notification with a masked address. The request shows "Lender notified ..." in the app.
- The reminder workflow has a "Run now (manual test)" trigger next to the daily schedule; click "Execute workflow" in the editor. Overdue loans get a mock reminder, and "Overdue reminder sent ..." appears on the loan.
- To see the failure path, stop n8n and make a request: the event retries with backoff and ends up under Admin, Automation failures.

## Environment variables

| Where | Variable | Purpose |
| --- | --- | --- |
| `.env.local` (Next.js) | `NEXT_PUBLIC_CONVEX_URL` | Convex client URL (written by `convex dev`). |
| | `CONVEX_DEPLOYMENT` | Which deployment `convex dev` targets (written by `convex dev`). |
| | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key. |
| | `CLERK_SECRET_KEY` | Clerk secret key (server only). |
| Convex deployment | `CLERK_JWT_ISSUER_DOMAIN` | Clerk issuer that Convex trusts. |
| | `ADMIN_USER_IDS` | Comma separated Clerk user ids with the admin role. |
| | `ADMIN_EMAILS` | Comma separated admin emails, honoured only if verified. |
| | `N8N_REQUEST_WEBHOOK_URL` | n8n webhook for request notifications. |
| | `LENDLOOP_WEBHOOK_SECRET` | Shared HMAC secret (32+ characters). |
| `n8n/.env` (Docker) | `LENDLOOP_WEBHOOK_SECRET` | Same value as on Convex. |
| | `CONVEX_SITE_URL` | Base URL of the Convex HTTP actions. |
| | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials. |
| | `GENERIC_TIMEZONE`, `TZ` | Time zone for the daily schedule. |

Only the `.env*.example` files are committed. If the Next.js build is missing `NEXT_PUBLIC_CONVEX_URL` or the Clerk publishable key, it still builds and every page shows a "Configuration needed" notice listing the missing variables instead of crashing.

## Roles and access control

There are two roles: **user** (everyone who signs in) and **admin**.

The admin role is derived on every call from server-side configuration on the Convex deployment: `ADMIN_USER_IDS` (Clerk user ids, matched against the JWT `sub`) or `ADMIN_EMAILS` (matched only when the token says `email_verified: true`). It is never stored in the database and never accepted from the client, so a user cannot promote themselves, and removing an id from the env var revokes access immediately.

All rules are enforced inside Convex functions (`convex/lib/auth.ts` has the helpers). The UI hides buttons you cannot use, but that is only convenience.

| Action | Who |
| --- | --- |
| See the public list (name and category) | Anyone |
| Browse tools, request a loan | Signed-in users |
| Edit a listing | Its owner |
| Delete a listing | Its owner (not while on loan), or an admin |
| Approve, decline, mark returned | The owner of the tool |
| Cancel a pending request | The borrower who made it |
| View all loans, mark Trusted Lender, view automation failures | Admins |

Every argument is validated with Convex validators (ids, literal unions for categories, conditions and statuses), and the handlers add the checks validators cannot express: text lengths, real calendar dates, date range limits and overlap. Errors are thrown as `ConvexError` with a stable code and a message that is safe to show in the UI.

## Automation with n8n

### Workflows

| File | Trigger | What it does |
| --- | --- | --- |
| `01-request-notifications.json` | Webhook (POST) | Verifies the signature against the raw body, composes the message, "sends" it (logs a masked address and the subject), and answers `{"ok": true, "eventId": ...}`. Invalid signatures get a 401. |
| `02-overdue-reminders.json` | Daily at 09:00, or manually | Signs a request to `/n8n/overdue-loans`, sends one reminder per loan, and writes each result back to `/n8n/reminder-result`. |
| `00-error-handler.json` | Error Trigger | Logs the failure and reports workflow name, node, execution id and message to `/n8n/workflow-error`. Both other workflows point at it through `settings.errorWorkflow`. |

The "send" steps are mocks (they log instead of emailing), so the workflows run without any email account. In a real setup you would swap the Code node for an Email or Slack node; its retry settings and the error routing stay the same.

### Signing in both directions

Both sides use the same scheme (`convex/lib/hmac.ts`, and the Code nodes in n8n):

- `x-lendloop-timestamp`: Unix seconds.
- `x-lendloop-signature`: `v1=` + hex HMAC-SHA256 of `"<timestamp>.<raw body>"` with `LENDLOOP_WEBHOOK_SECRET`.

The receiver recomputes the HMAC over the exact bytes it received, compares in constant time (`timingSafeEqual` in n8n, an XOR loop in Convex), and rejects timestamps more than 5 minutes old or in the future. Every body carries a `type` (`request.notification`, `overdue.fetch`, `reminder.result`, `workflow.error`), and each endpoint accepts only its own type, so a captured signed body cannot be replayed against a different endpoint. If the secret is missing or shorter than 32 characters, Convex answers 503 and n8n rejects the call: both fail closed.

### Reliability

- **Outbound (Convex to n8n)**: transactional outbox, exponential backoff with jitter, 10 second timeout, explicit acknowledgement required. 5xx, 404 (workflow inactive), 408, 425, 429 and network errors are retried; other 4xx are not. Failed deliveries are stored with the last error and attempt count.
- **Duplicates**: Convex may retry after n8n already sent a message but the response was lost, so the notification workflow remembers delivered `eventId`s (workflow static data, 7 days) and answers duplicates without sending again.
- **Idempotent write-back**: each reminder has an idempotency key `<loanId>:<YYYY-MM-DD>`, looked up through a unique index. Repeating a call returns `duplicate`; a `failed` result can later be upgraded to `sent` without a second record. Loans already reminded today are not handed out again, so re-running the whole workflow does not double-remind anyone.
- **n8n side**: HTTP Request nodes retry 3 times, 5 seconds apart; the send nodes retry 3 times. A reminder that still fails goes down the node's error output and is reported to Convex as `failed`. Anything that fails a whole run triggers the error workflow, which records it in Convex. Failed executions are kept in n8n for 7 days.
- **Visibility**: each loan shows its last automation events ("Borrower notified 5 minutes ago", "Overdue reminder sent 2 days ago", "Notification retrying (attempt 3)", "Borrower notification failed"). Admins see failed deliveries with their error and failed n8n runs on the admin page.

### Why `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`

The Code nodes that sign and verify requests need the shared secret and the Convex URL. Code nodes cannot read n8n credentials, and a constant-time comparison needs a Code node, so the values come from the container environment through `$env`. n8n 2.x blocks `$env` in nodes by default (1.x does not); `docker-compose.yml` sets it explicitly, together with `NODE_FUNCTION_ALLOW_BUILTIN=crypto` for HMAC. The trade-off is that anyone with editor access to this n8n instance can read those variables, so editor access must be limited to trusted people. Nothing secret is stored in the workflow files (`npm run validate:n8n` checks this).

## Security and data minimization

- **Identity and roles on the server.** Every Convex function derives the caller from the verified Clerk JWT. Ownership is checked against the stored document, never against ids sent by the client. Admin comes from deployment env vars only.
- **Least data on the public page.** `tools.listPublic` returns tool name and category and nothing else: no owner, no ids, no description.
- **Least data to n8n.** The notification payload contains the event, request id, status, tool name, dates, and the recipient's role, display name and email. No user ids, no counterpart contact details, no descriptions. The reminder feed contains loan id, tool name, due date, days overdue and the borrower's name and email.
- **Ids in the outbox.** `automationEvents` stores ids; names and emails are read at send time, so the audit trail does not copy personal data.
- **Contact details stay private.** Emails are never returned to other users, not even to admins. Lenders and borrowers see each other's display names only.
- **Quiet logs.** n8n logs a masked address (`b***@example.com`) and the subject, never the body. Successful n8n executions are not stored (`saveDataSuccessExecution: none`); outcomes live in Convex. Raw error text is shown to admins only.
- **Hardening.** Signed and time-bound requests in both directions, constant-time comparison, body size limit (16 KB) on Convex endpoints, input limits, per-user caps on listings and pending requests, security headers (`X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`), n8n bound to `127.0.0.1` in Docker Compose.

## Tests and verification

```bash
npm test               # vitest: 49 tests
npm run typecheck      # next typegen + tsc --noEmit
npm run lint
npm run build
npm run validate:n8n   # parses the workflows, checks wiring, scans for secrets
```

The tests run Convex functions in-process with `convex-test`:

- `convex/lib/hmac.test.ts`: signing against a reference HMAC, tampered bodies, wrong secret, replayed and future timestamps, malformed headers, constant-time compare.
- `convex/rbac.test.ts`: anonymous writes rejected; a user cannot edit or delete someone else's listing; only the owner can approve, decline or mark returned; only the borrower can cancel; admin-only functions reject regular users; admin works through `ADMIN_USER_IDS` and verified emails only; date validation, overlap rejection and auto-decline.
- `convex/http.test.ts`: unsigned, stale and forged requests get 401; a body for one endpoint is rejected by another; endpoints fail closed without a secret; the overdue feed returns exactly the minimal fields; the reminder write-back is idempotent and upgrades `failed` to `sent` without duplicates; workflow failures are recorded once.
- `convex/automation.test.ts`: the outbound payload is signed and minimal; transient errors are retried with backoff; the last failure is recorded; a 401 is not retried; a 200 without acknowledgement does not count as delivered.

Beyond the unit tests, the workflows were imported into n8n 1.123 with the CLI and run end to end against a local Convex backend: signed notifications were accepted and duplicates skipped, an unsigned call got 401, a failing run was reported by the error workflow into `workflowFailures`, and the reminder workflow wrote back one `sent` and one `failed` result (borrower without an email) and skipped the already reminded loan on the next run.

## Project structure

```
convex/
  schema.ts            tables and indexes
  auth.config.ts       trusts Clerk-issued JWTs
  users.ts             profile sync, me, Trusted Lender (admin)
  tools.ts             public list, board, listings CRUD
  loans.ts             request, approve, decline, cancel, return, views
  automation.ts        outbox delivery, overdue feed, write-backs, failures
  http.ts              signed endpoints for n8n
  lib/                 auth helpers, HMAC, dates, validators, constants
  *.test.ts            convex-test suites
src/
  app/                 pages: public, dashboard views, admin
  components/          UI building blocks
  lib/                 formatting, error and config helpers
  proxy.ts             Clerk middleware
n8n/workflows/         exported n8n workflows
docker-compose.yml     n8n with a persistent volume
scripts/validate-n8n.mjs
```

## What I'd change for production

- **Real delivery.** Replace the mock Code nodes with an email provider (credentials in n8n), add templates, per-user notification preferences and an unsubscribe link.
- **Secrets.** Move the HMAC secret from `$env` to n8n external secrets (or a custom credential type) and turn env access back off. Use one secret per direction and support two active keys at a time so they can be rotated without downtime.
- **Stronger replay protection.** Record a nonce per request for the read endpoint, and keep n8n and Convex on a private network or behind an allowlist.
- **Retries as infrastructure.** Use Convex's Workpool or Action Retrier components for outbound delivery and add a "retry now" button for failed events.
- **Scale.** Paginate the board and admin lists, keep a denormalized availability field instead of looking up loans per tool, and add search.
- **Roles.** Move admin to a Clerk role or public-metadata claim managed in Clerk, and write an audit log of admin actions.
- **Abuse and privacy.** Rate limit mutations per user, define retention for automation events, and support account deletion and data export.
- **Time zones.** Store each neighborhood's time zone and send reminders in local time.
- **Operations.** CI running tests, lint, build and `validate:n8n`; error tracking; alerting from the n8n error workflow (Slack or email) in addition to the admin page; a Content Security Policy that allows Clerk and Convex.
- **End-to-end tests.** Playwright with Clerk testing tokens for the main flows.
