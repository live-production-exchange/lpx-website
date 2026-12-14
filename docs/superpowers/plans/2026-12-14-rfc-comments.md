# LPX Website RFC Comments & GitHub Moderation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable external visitors to submit Turnstile-protected comments on opt-in LPX RFC pages, stage them as `pending-comment` issues in `live-production-exchange/lpx-tasks`, and publish them to the target RFC issue (e.g. `#16`) and the website via `lpx-bot[bot]` when a maintainer adds the `approved` label.

**Architecture:** Hugo renders an opt-in discussion widget on pages with `github_issue` in front matter and emits a build-time allowlist (`/comment-targets.json`). A Cloudflare Worker (`worker/index.js`) handles `/api/*` requests alongside Static Assets, persisting comments in Cloudflare D1, verifying Turnstile tokens, minting GitHub App (`lpx-bot`) installation tokens via Web Crypto, and processing `issues` webhooks.

**Tech Stack:** Hugo + Bootstrap 5, Vanilla ESM JavaScript, Cloudflare Workers + Static Assets (`wrangler.jsonc`), Cloudflare D1, Cloudflare Turnstile, GitHub App (`lpx-bot`), Node.js built-in test runner (`node --test`).

**Spec:** [2026-12-14-rfc-comments-design.md](file:///c:/Users/ajolley/lpx-website/docs/superpowers/specs/2026-12-14-rfc-comments-design.md)

## Global Constraints

- Stay 100% within Cloudflare Workers, D1, Turnstile, and GitHub App free tiers (direct webhooks to Worker; 0 GitHub Actions minutes).
- Keep `static/_headers` CSP strict: never add `'unsafe-inline'` to `script-src`; only allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`.
- Never trust client-supplied `target_issue_number`; resolve it exclusively from the build-time `/comment-targets.json` allowlist.
- Never expose internal GitHub comments from `lpx-tasks` onto the public site (one-way in v1).
- All commits must follow Conventional Commits (`type(scope): message`) per `AGENTS.md`.
- Preserve `github_issue` on destination files when re-running `npm run import-v2` / `import-v2-full`.

## Review Focus

1. **Client spoofing `target_issue_number` or submitting to unconfigured pages:** `POST /api/comments` must ignore any client-provided issue number and reject `page_slug` values absent from `/comment-targets.json` with `404`. *(Pinned in Task 4)*
2. **Duplicate GitHub webhook deliveries:** Re-delivering `issues.labeled` (`approved`) for an already `approved` or `rejected` comment must be a `200 OK` no-op without double-posting to `lpx-tasks`. *(Pinned in Task 4)*
3. **GitHub API failure after D1 insert:** If opening the `pending-comment` moderation issue fails, the Worker must clean up/mark the pending row and return `502` so no orphaned `pending` rows remain in D1. *(Pinned in Task 4)*
4. **Invalid or missing webhook HMAC signature:** `POST /api/github-webhook` must reject missing or tampered `X-Hub-Signature-256` headers with `401` using constant-time comparison. *(Pinned in Task 3 & Task 4)*
5. **XSS in rendered comments:** `static/js/rfc-comments.js` must insert `author_name`, `author_org`, and `body` via `textContent` (never `innerHTML`) so `<script>` or HTML payloads render as inert text. *(Pinned in Task 5)*

---

### Task 1: Opt-In Front Matter, `import-v2` `github_issue` Support, and Build-Time Allowlist

**Files:**
- Modify: `scripts/import-v2.mjs`
- Modify: `content/2.0/subscriptions.md`
- Modify: `hugo.toml`
- Create: `layouts/index.commenttargets.json`
- Test: `tests/import-v2.test.mjs`

**Interfaces:**
- Produces:
  - `extractGithubIssue(raw)` and `resolveGithubIssue(...)` in `scripts/import-v2.mjs` (supports `--github-issue <n>`, `| GitHub Issue | #16 |` table row, and preserves existing destination `github_issue` on re-import).
  - `/comment-targets.json` static JSON output from Hugo mapping `RelPermalink` (e.g. `"/2.0/subscriptions/"`) -> integer `github_issue` (e.g. `16`).

- [ ] **Step 1: Write the failing test in `tests/import-v2.test.mjs`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('import-v2 parses GitHub Issue table row and preserves existing destination github_issue on re-import', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpx-import-'));
  const srcFile = path.join(tmpDir, 'lpx_test_rfc_draft_00.md');
  fs.writeFileSync(
    srcFile,
    '# LPX Test RFC\n\n| Field | Value |\n| --- | --- |\n| Status | Draft |\n| GitHub Issue | https://github.com/live-production-exchange/lpx-tasks/issues/42 |\n\nBody.\n'
  );
  // Test parsing via exported helper or --dry-run stdout / temp dest
  const out = execFileSync('node', ['scripts/import-v2.mjs', srcFile, '--dry-run'], { encoding: 'utf8' });
  assert.match(out, /github_issue=42/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/import-v2.test.mjs`
Expected: FAIL because `github_issue=42` is not parsed or logged yet.

- [ ] **Step 3: Update `scripts/import-v2.mjs` and `content/2.0/subscriptions.md`**

In `scripts/import-v2.mjs`:
- Add `--github-issue <number>` CLI flag in `parseArgs(argv)`.
- In `extractLeadingMetadataTable(body, meta)`, recognize `github issue` / `issue` row (accepting `16`, `#16`, or `https://github.com/.../issues/16`) and store integer `meta.github_issue`.
- Before writing to `targetPath`, if `fs.existsSync(targetPath)`, parse the existing destination file's front matter and preserve `existingFrontMatter.github_issue` if `meta.github_issue` wasn't explicitly set by `--github-issue` or the source doc.
- Include `github_issue` in `preferredOrder` in `formatFrontMatter(meta)` and log `github_issue=<n>` in the summary line when set.

In `content/2.0/subscriptions.md`:
- Add `github_issue: 16` to the YAML front matter.

- [ ] **Step 4: Add Hugo `/comment-targets.json` output in `hugo.toml` and `layouts/index.commenttargets.json`**

In `hugo.toml`:
- Add `[outputs]` with `home = ["HTML", "CommentTargets"]` and `[outputFormats.CommentTargets]` (`mediaType = "application/json"`, `baseName = "comment-targets"`, `isPlainText = true`, `notAlternative = true`).
- Add `turnstile_site_key = ""` under `[params]` as a placeholder for deployment.

In `layouts/index.commenttargets.json`:
- Iterate `.Site.RegularPages` and `.Site.Sections`, collecting entries where `.Params.github_issue` is set into a dictionary `{ "<.RelPermalink>": <int .Params.github_issue> }` and output `jsonify`.

- [ ] **Step 5: Run tests and Hugo build to verify**

Run: `node --test tests/import-v2.test.mjs && npm run build`
Expected: Test PASSES; `public/comment-targets.json` exists and contains `{"/2.0/subscriptions/":16}`.

- [ ] **Step 6: Commit**

```bash
git add scripts/import-v2.mjs content/2.0/subscriptions.md hugo.toml layouts/index.commenttargets.json tests/import-v2.test.mjs
git commit -m "feat(import): support github_issue opt-in and build comment-targets allowlist"
```

---

### Task 2: D1 Schema Migration and Database Query Helpers

**Files:**
- Create: `migrations/0001_create_comments.sql`
- Create: `worker/db.js`
- Test: `tests/db.test.mjs`

**Interfaces:**
- Produces (in `worker/db.js`):
  - `listApprovedComments(db, pageSlug)` -> `Promise<Array<{ id, author_name, author_org, body, created_at, approved_at }>>`
  - `insertPendingComment(db, { page_slug, target_issue_number, author_name, author_org, body })` -> `Promise<number>` (new row `id`)
  - `setModerationIssueNumber(db, id, moderationIssueNumber)` -> `Promise<void>`
  - `deleteCommentById(db, id)` -> `Promise<void>`
  - `getCommentByModerationIssue(db, moderationIssueNumber)` -> `Promise<object | null>`
  - `markCommentApproved(db, id, targetCommentId)` -> `Promise<boolean>` (atomic `WHERE id = ? AND status = 'pending'`, returns `true` if updated)
  - `markCommentRejected(db, id)` -> `Promise<boolean>` (`WHERE id = ? AND status = 'pending'`)

- [ ] **Step 1: Write the failing test in `tests/db.test.mjs`**

Write a mock D1 `prepare().bind().all()/.first()/.run()` harness asserting:
- `listApprovedComments` queries `status = 'approved'` ordered by `created_at ASC`.
- `markCommentApproved` uses `WHERE id = ? AND status = 'pending'` and returns `false` when `meta.changes === 0`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/db.test.mjs`
Expected: FAIL with module not found (`worker/db.js`).

- [ ] **Step 3: Create `migrations/0001_create_comments.sql` and `worker/db.js`**

Write the `comments` table and `idx_comments_page_status` index from Spec Section 5.3 into `migrations/0001_create_comments.sql`, and implement the 7 parameterized D1 helper functions in `worker/db.js`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/db.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add migrations/0001_create_comments.sql worker/db.js tests/db.test.mjs
git commit -m "feat(db): add D1 comments schema migration and query helpers"
```

---

### Task 3: Turnstile Verifier & GitHub App (`lpx-bot`) Client

**Files:**
- Create: `worker/turnstile.js`
- Create: `worker/github.js`
- Test: `tests/turnstile.test.mjs`
- Test: `tests/github.test.mjs`

**Interfaces:**
- Consumes: Web Crypto (`crypto.subtle`) and `fetch`.
- Produces:
  - `verifyTurnstileToken(token, secretKey, remoteIp, fetchImpl?)` -> `Promise<boolean>` in `worker/turnstile.js`
  - `verifyGitHubWebhookSignature(rawBody, signatureHeader, secret)` -> `Promise<boolean>` in `worker/github.js` (HMAC-SHA256 + constant-time byte comparison)
  - `createGitHubAppJwt(appId, privateKeyPem)` -> `Promise<string>` in `worker/github.js` (RS256 JWT using PKCS#8 PEM via `crypto.subtle`)
  - `getInstallationToken(env, fetchImpl?)` -> `Promise<string>` in `worker/github.js`
  - `createModerationIssue(env, token, payload, fetchImpl?)` -> `Promise<{ number: number, html_url: string }>` in `worker/github.js`
  - `postIssueComment(env, token, issueNumber, body, fetchImpl?)` -> `Promise<{ id: number, html_url: string }>` in `worker/github.js`
  - `closeIssue(env, token, issueNumber, fetchImpl?)` -> `Promise<void>` in `worker/github.js`

- [ ] **Step 1: Write failing tests in `tests/turnstile.test.mjs` and `tests/github.test.mjs`**

- `tests/turnstile.test.mjs`: tests empty token returns `false` without calling `fetch`; valid `siteverify` `{ success: true }` returns `true`; `{ success: false }` returns `false`.
- `tests/github.test.mjs`: tests `verifyGitHubWebhookSignature` returns `true` for a valid `sha256=...` HMAC, `false` for missing/tampered signature (Review Focus #4), and tests `createGitHubAppJwt` produces a 3-part RS256 JWT using a generated ephemeral RSA keypair.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/turnstile.test.mjs tests/github.test.mjs`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `worker/turnstile.js` and `worker/github.js`**

- `worker/turnstile.js`: posts form-encoded `secret`, `response`, and optional `remoteip` to `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
- `worker/github.js`: implements Web Crypto HMAC-SHA256 verification (constant-time XOR loop), RS256 JWT signing (supporting PKCS#8 PEM), installation token exchange against `https://api.github.com/app/installations/${env.GITHUB_INSTALLATION_ID}/access_tokens`, and GitHub Issues REST helpers for `live-production-exchange/lpx-tasks` (with `User-Agent: lpx-bot-worker` and `Accept: application/vnd.github+json`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/turnstile.test.mjs tests/github.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/turnstile.js worker/github.js tests/turnstile.test.mjs tests/github.test.mjs
git commit -m "feat(worker): add Turnstile verification and lpx-bot GitHub App client"
```

---

### Task 4: Cloudflare Worker API Router & `wrangler.jsonc` Binding

**Files:**
- Create: `worker/index.js`
- Modify: `wrangler.jsonc`
- Test: `tests/worker.test.mjs`

**Interfaces:**
- Consumes: `worker/db.js`, `worker/turnstile.js`, `worker/github.js`, `env.ASSETS`, `env.DB`.
- Produces: `export default { async fetch(request, env) }` in `worker/index.js` handling:
  - `GET /api/comments?page=<slug>`
  - `POST /api/comments`
  - `POST /api/github-webhook`
  - Fallback to `env.ASSETS.fetch(request)` for all non-`/api/*` routes.

- [ ] **Step 1: Write failing tests in `tests/worker.test.mjs`**

Test all 5 Review Focus behaviors and happy paths using mocked `env` (`DB`, `ASSETS`, secrets, `fetch`):
1. `GET /api/comments?page=/2.0/subscriptions/` returns approved comments with `Cache-Control: no-store`.
2. `POST /api/comments` ignores client `target_issue_number` and rejects unknown `page_slug` with `404` (Review Focus #1).
3. `POST /api/comments` cleans up D1 pending row via `deleteCommentById` and returns `502` if GitHub issue creation fails (Review Focus #3).
4. `POST /api/github-webhook` rejects invalid `X-Hub-Signature-256` with `401` (Review Focus #4).
5. `POST /api/github-webhook` on `issues.labeled` (`approved`) posts to `lpx-tasks#16`, updates D1, closes moderation issue, and treats duplicate deliveries as a `200 OK` no-op (Review Focus #2).
6. `POST /api/github-webhook` on `issues.closed` marks a `pending` comment `rejected`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/worker.test.mjs`
Expected: FAIL with module not found (`worker/index.js`).

- [ ] **Step 3: Implement `worker/index.js` and update `wrangler.jsonc`**

- Implement `worker/index.js` with `createWorkerHandler(deps)` (defaulting to real `db`, `turnstile`, `github`, `fetch` for easy dependency injection in tests).
- Update `wrangler.jsonc`: add `"main": "worker/index.js"`, `"assets": { ..., "binding": "ASSETS", "run_worker_first": ["/api/*"] }`, and a `"d1_databases"` binding for `"binding": "DB"` (`"database_name": "lpx-comments"`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/worker.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/index.js wrangler.jsonc tests/worker.test.mjs
git commit -m "feat(worker): implement /api/comments and /api/github-webhook endpoints"
```

---

### Task 5: Frontend Discussion UI, Turnstile Form, and CSP Headers

**Files:**
- Create: `layouts/partials/rfc-comments.html`
- Create: `static/js/rfc-comments.js`
- Modify: `layouts/_default/single.html`
- Modify: `layouts/_default/list.html`
- Modify: `static/_headers`
- Modify: `package.json`
- Test: `tests/comments-ui.test.mjs`

**Interfaces:**
- Consumes: `.Params.github_issue`, `.Site.Params.turnstile_site_key`, `GET /api/comments`, `POST /api/comments`.
- Produces: Bootstrap 5 discussion block + form on opted-in pages and `"test": "node --test tests/*.test.mjs"` in `package.json`.

- [ ] **Step 1: Write failing test in `tests/comments-ui.test.mjs`**

Test that `static/js/rfc-comments.js`:
- Exports/defines a `renderCommentsList(container, comments)` helper (compatible with browser and Node tests) that escapes HTML/XSS payloads via `textContent` so `<script>alert(1)</script>` never becomes a `<script>` element (Review Focus #5).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/comments-ui.test.mjs`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `layouts/partials/rfc-comments.html`, `static/js/rfc-comments.js`, layout includes, `static/_headers`, and `package.json`**

- `layouts/partials/rfc-comments.html`: renders only when `.Params.github_issue` is set; includes `#rfc-comments-section` with `data-page-slug="{{ .RelPermalink }}"`, approved comments container, Bootstrap 5 form (`author_name`, `author_org`, `body` max 4000), Turnstile widget (`data-sitekey="{{ .Site.Params.turnstile_site_key }}"`), and `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" defer></script>` + `<script src="{{ "js/rfc-comments.js" | relURL }}" defer></script>`.
- Include `{{ partial "rfc-comments.html" . }}` in `layouts/_default/single.html` and `layouts/_default/list.html` above the footer.
- `static/js/rfc-comments.js`: fetches `/api/comments?page=...`, renders using `textContent`, handles form submission with `POST /api/comments`, resets Turnstile on error/success, and shows inline pending-review confirmation.
- `static/_headers`: add `https://challenges.cloudflare.com` to `script-src` and add `frame-src https://challenges.cloudflare.com` to the CSP header.
- `package.json`: add `"test": "node --test tests/*.test.mjs"`.

- [ ] **Step 4: Run tests and Hugo build**

Run: `npm test && npm run build`
Expected: All tests PASS; `public/2.0/subscriptions/index.html` includes `#rfc-comments-section` and `rfc-comments.js`.

- [ ] **Step 5: Commit**

```bash
git add layouts/partials/rfc-comments.html layouts/_default/single.html layouts/_default/list.html static/js/rfc-comments.js static/_headers package.json tests/comments-ui.test.mjs
git commit -m "feat(ui): add Turnstile-protected RFC discussion UI and CSP rules"
```

---

### Task 6: Setup Documentation & End-to-End Verification

**Files:**
- Create: `docs/COMMENTS_SETUP.md`

- [ ] **Step 1: Write `docs/COMMENTS_SETUP.md`**

Document the exact one-time setup steps for:
1. Creating the `lpx-bot` GitHub App (`Issues: Read & Write`, `Issues` webhook to `https://liveproductionexchange.org/api/github-webhook`, installing on `live-production-exchange/lpx-tasks`, creating `pending-comment` and `approved` labels).
2. Creating the Cloudflare Turnstile widget and setting `turnstile_site_key` in `hugo.toml`.
3. Creating the Cloudflare D1 database (`npx wrangler d1 create lpx-comments`), updating `database_id` in `wrangler.jsonc`, and running `npx wrangler d1 migrations apply lpx-comments --remote`.
4. Setting Worker secrets (`TURNSTILE_SECRET_KEY`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_INSTALLATION_ID`, `GITHUB_WEBHOOK_SECRET`).
5. How to enable comments on any new RFC page (`github_issue: <number>` in front matter, `--github-issue <number>`, or `| GitHub Issue | <number> |` in the source RFC table).

- [ ] **Step 2: Run full test suite and production build**

Run: `npm test && npm run build`
Expected: All unit/integration tests pass and Hugo + Pagefind build succeeds cleanly.

- [ ] **Step 3: Commit**

```bash
git add docs/COMMENTS_SETUP.md
git commit -m "docs(comments): add setup guide for lpx-bot, Turnstile, and Cloudflare D1"
```
