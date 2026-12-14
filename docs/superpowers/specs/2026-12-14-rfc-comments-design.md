# LPX Website RFC Comments & GitHub Moderation Design

**Date:** 2026-12-14  
**Status:** Proposed  
**Target Repo:** `live-production-exchange/lpx-website` (integrating with private `live-production-exchange/lpx-tasks`)

---

## 1. Intent & Why

External industry reviewers reading LPX 2.0 RFCs on `liveproductionexchange.org` should be able to leave feedback directly in an on-page discussion without needing access to the private `live-production-exchange/lpx-tasks` repository.

At the same time:
- Automated spam must be blocked before reaching GitHub or the database (Cloudflare Turnstile).
- Maintainers must approve every comment before it appears on the public website **or** is posted to the RFC's private GitHub issue (e.g. `lpx-tasks#16`).
- Visitors must never hold or touch GitHub credentials; all GitHub writes happen via a dedicated, tightly scoped GitHub App (`lpx-bot`, rendered on GitHub as `lpx-bot[bot]`).

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Add an on-page discussion section to any Hugo page that opts in via `github_issue: <number>` in front matter.
- Protect comment submission with Cloudflare Turnstile (invisible or managed widget).
- Store comments in Cloudflare D1 and stage pending comments as moderation issues in `live-production-exchange/lpx-tasks` with the `pending-comment` label.
- When a maintainer adds the `approved` label to a moderation issue on GitHub:
  - `lpx-bot[bot]` posts the attributed comment onto the target RFC issue (e.g. `lpx-tasks#16`).
  - The comment becomes `approved` in D1 and appears immediately on the website.
  - The moderation issue is commented on with a link to the posted comment and closed.
- Closing a moderation issue without `approved` marks the comment `rejected` in D1 so it never appears publicly.
- Stay 100% within Cloudflare and GitHub free tiers (using direct GitHub App webhooks to the Cloudflare Worker so 0 GitHub Actions minutes are consumed).
- Preserve a clean migration path to two-way sync later (e.g., syncing explicit maintainer replies from `lpx-tasks` back to D1).

### Non-Goals (v1)
- Two-way sync of internal GitHub issue comments back to the public website.
- User accounts, OAuth login, or email verification for commenters.
- AI-based spam filtering or comment rewriting.
- Nested/threaded replies, reactions, or file/image uploads in comments.

### Anti-Goals
- **Leaking private discussion:** Internal maintainer comments on `lpx-tasks#16` must never be exposed on the public site.
- **Unmoderated publishing:** Unapproved or spam comments must never appear on the website or on `lpx-tasks#16`.
- **Client-side secrets or arbitrary issue targeting:** The browser must never supply or override the target GitHub issue number; the Worker must resolve it from a build-time allowlist.
- **Weakening CSP:** Do not add `'unsafe-inline'` to `script-src` in `static/_headers`.

---

## 3. Constraints

- **Hosting:** `wrangler.jsonc` deploys `./public` as Cloudflare Workers Static Assets (`lpx-website`). Adding a Worker entrypoint (`main` in `wrangler.jsonc`) with `run_worker_first: ["/api/*"]` (or handling `/api/*` before `env.ASSETS.fetch(request)`) keeps static pages served directly from Cloudflare's edge while routing `/api/*` to the Worker.
- **Content Security Policy (`static/_headers`):** Currently sets `script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'`. Must be updated to allow Turnstile (`https://challenges.cloudflare.com` in `script-src` and `frame-src`). All client JS must live in external files under `static/js/`.
- **Cost:** Must remain $0/month on Cloudflare Workers, D1, Turnstile, and GitHub App free tiers.
- **Page Opt-In:** Only pages with `github_issue: <integer>` in front matter render the discussion UI and accept comments.

---

## 4. Approaches Considered

| Approach | How it works | Trade-offs | Decision |
| --- | --- | --- | --- |
| **1. GitHub Moderation Queue + Cloudflare D1** | Worker verifies Turnstile, stores `pending` in D1, opens a `pending-comment` issue in `lpx-tasks`. Adding `approved` label triggers GitHub webhook -> Worker marks `approved` in D1 and posts to `lpx-tasks#16` as `lpx-bot[bot]`. | Instant website updates; 100% GitHub-native moderation; clean D1 foundation for future two-way sync; requires D1 + Worker secrets setup. | **Selected** |
| **2. Pull-Request-Based Static Comments** | Worker opens a PR on `lpx-website` adding a comment data file; merging rebuilds the site and triggers an Action to post to `lpx-tasks#16`. | Zero database, but 30–60s rebuild lag per comment and clunky for future two-way sync. | Rejected |
| **3. Cloudflare-Only Queue + Admin Page** | Worker stores `pending` in D1; maintainers approve via a custom `/admin/comments` web UI behind Cloudflare Access. | Cleanest separation, but forces maintainers out of GitHub to moderate. | Rejected |

---

## 5. Architecture & Data Flow

### 5.1 Frontend (Hugo + Bootstrap 5 + Turnstile)
- **Partial:** `layouts/partials/rfc-comments.html`, included in `layouts/_default/single.html` and `layouts/_default/list.html` when `.Params.github_issue` is set.
- **UI Elements:**
  - Approved comments list rendered client-side from `GET /api/comments?page=<slug>`, ordered oldest-first, with author name, optional organisation badge, timestamp, and **plain-text escaped body** (`textContent`, never `innerHTML` with raw user input) to prevent XSS.
  - Submission form (Bootstrap 5):
    - **Name** (`required`, max 100 chars)
    - **Organisation** (`optional`, max 100 chars)
    - **Comment** (`required`, max 4,000 chars)
    - **Cloudflare Turnstile widget** (explicit or implicit render via `https://challenges.cloudflare.com/turnstile/v0/api.js`)
    - Clear inline confirmation after submission: *"Thanks — your comment has been submitted for maintainer review."*
- **Client Script:** `static/js/rfc-comments.js` (external script, CSP-compliant).
- **Hugo Config:** Add `turnstile_site_key` under `[params]` in `hugo.toml` (public site key; safe to expose in HTML `data-sitekey`).

### 5.2 Build-Time Page Allowlist & Opt-In Mapping
- `content/2.0/subscriptions.md` is enabled with `github_issue: 16` in this rollout.
- Authors can opt any new page into comments in three ways:
  1. Set `github_issue: <number>` in the page's front matter (`content/2.0/<page>.md`).
  2. Pass `--github-issue <number>` to `npm run import-v2`.
  3. Include a `| GitHub Issue | 16 |` (or `#16` / full GitHub issue URL) row in the source RFC's top metadata table in `lpx-tasks`.
- `scripts/import-v2.mjs` preserves any existing `github_issue` in the destination file when re-importing so `npm run import-v2-full` never wipes it.
- Hugo generates a static JSON asset (`public/comment-targets.json`) mapping allowed `page_slug -> target_issue_number` for every page with `.Params.github_issue`.
- On `POST /api/comments`, the Worker reads this allowlist from `env.ASSETS.fetch(...)` and rejects any `page_slug` not present with `404`. The client never chooses `target_issue_number`.

### 5.3 Cloudflare D1 Schema
Database binding: `DB`

```sql
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_slug TEXT NOT NULL,
  target_issue_number INTEGER NOT NULL,
  moderation_issue_number INTEGER UNIQUE,
  target_comment_id INTEGER,
  author_name TEXT NOT NULL,
  author_org TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  approved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_comments_page_status
  ON comments (page_slug, status, created_at);
```

### 5.4 Worker API Endpoints (`src/worker.js` or `src/index.ts`)
1. **`GET /api/comments?page=<slug>`**
   - Queries `SELECT id, author_name, author_org, body, created_at, approved_at FROM comments WHERE page_slug = ? AND status = 'approved' ORDER BY created_at ASC`.
   - Returns `200 OK` JSON `{ comments: [...] }` with `Cache-Control: no-store` (or short edge cache invalidated on approval).
2. **`POST /api/comments`**
   - Parses JSON `{ page_slug, author_name, author_org, body, turnstile_token }`.
   - Validates field lengths/non-empty strings and looks up `target_issue_number` from the build-time allowlist.
   - Verifies `turnstile_token` with `https://challenges.cloudflare.com/turnstile/v0/siteverify` using `env.TURNSTILE_SECRET_KEY` (and `CF-Connecting-IP`). Rejects with `403` on failure.
   - Inserts row into D1 with `status = 'pending'`.
   - Mints a short-lived GitHub App installation token (`lpx-bot`) via RS256 JWT signed with `env.GITHUB_APP_PRIVATE_KEY` using Web Crypto (`crypto.subtle`).
   - Opens a moderation issue in `live-production-exchange/lpx-tasks` with label `pending-comment`:
     - **Title:** `[Pending Comment] <page_slug>: <author_name>`
     - **Body:** Metadata block (Target RFC Issue `#<target_issue_number>`, Page URL, Author, Organisation, Comment ID) + quoted comment body + instructions (*"Add the `approved` label to publish to `#<target_issue_number>` and the website, or close this issue to reject."*).
   - Updates D1 row with `moderation_issue_number`. (If GitHub issue creation fails, marks row `rejected` or deletes it and returns `502` so no orphaned pending rows remain.)
   - Returns `201 Created` `{ ok: true, status: "pending" }`.
3. **`POST /api/github-webhook`**
   - Verifies `X-Hub-Signature-256` against raw request body using `env.GITHUB_WEBHOOK_SECRET` (HMAC-SHA256, constant-time compare).
   - Filters for `X-GitHub-Event: issues` on `live-production-exchange/lpx-tasks`:
     - **`action === "labeled"` and `label.name === "approved"`**:
       - Looks up D1 row by `moderation_issue_number`.
       - **Idempotency guard:** If no row or `status !== 'pending'`, returns `200 OK` (no-op) so duplicate webhook deliveries never double-post.
       - Posts comment to `target_issue_number` as `lpx-bot[bot]` with attribution header (Author, Organisation if provided, Page link) + comment body.
       - Updates D1 row: `status = 'approved'`, `target_comment_id = <new_comment_id>`, `approved_at = datetime('now')`.
       - Comments on the moderation issue (`"Approved and posted to #<target_issue_number>."`) and closes it (`state: "closed"`).
     - **`action === "closed"`**:
       - If D1 row exists and `status === 'pending'`, updates `status = 'rejected'`.
   - Returns `200 OK`.

---

## 6. External Setup Prerequisites (One-Time Manual Steps)

1. **GitHub App (`lpx-bot`)** under `live-production-exchange`:
   - Repository permissions: **Issues: Read & Write** (only).
   - Subscribe to event: **Issues**.
   - Webhook URL: `https://liveproductionexchange.org/api/github-webhook` + generated Webhook Secret.
   - Install the App on `live-production-exchange/lpx-tasks` only.
   - Ensure labels `pending-comment` and `approved` exist in `lpx-tasks`.
2. **Cloudflare Turnstile**: Create a widget for `liveproductionexchange.org` (and `localhost` / preview domain if testing locally) to obtain Site Key + Secret Key.
3. **Cloudflare D1 & Worker Secrets**:
   - Create D1 database (`npx wrangler d1 create lpx-comments`) and bind it as `DB` in `wrangler.jsonc`.
   - Set Worker secrets via `wrangler secret put`: `TURNSTILE_SECRET_KEY`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_INSTALLATION_ID`, `GITHUB_WEBHOOK_SECRET`.

---

## 7. Left to the Builder

- Exact Worker file structure (`src/worker.js` vs TypeScript `src/index.ts`) and `wrangler.jsonc` `main` + `assets.run_worker_first` configuration.
- D1 migration file placement (`migrations/0001_create_comments.sql`).
- Exact Bootstrap 5 styling, loading/error states, and markdown/plain-text rendering details in `rfc-comments.js`.
- Unit/integration test setup (e.g., Vitest with Miniflare / mock `fetch` for Turnstile and GitHub APIs).
