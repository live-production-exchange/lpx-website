# RFC Comments & GitHub Moderation Setup

This guide covers the one-time external setup required to enable Turnstile-protected RFC comments on `liveproductionexchange.org` with moderation in `live-production-exchange/lpx-tasks`, as well as how to enable comments on new pages.

---

## 1. GitHub App (`lpx-bot`)

Create a dedicated GitHub App under the `live-production-exchange` organization so all moderation and published comments are authored by `lpx-bot[bot]`.

1. Go to **Organization Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Configure the app:
   - **GitHub App name:** `lpx-bot`
   - **Homepage URL:** `https://liveproductionexchange.org`
   - **Webhook:** Active
     - **Webhook URL:** `https://liveproductionexchange.org/api/github-webhook`
     - **Webhook secret:** Generate a strong random secret and save it for `GITHUB_WEBHOOK_SECRET`.
3. **Repository permissions:**
   - **Issues:** Read and write
   - **Administration:** Read and write *(needed so `lpx-bot` can delete approved moderation issues; if omitted, it falls back to closing them)*
   - Leave all other permissions as *No access*.
4. **Subscribe to events:**
   - Check **Issues**.
   - Check **Issue comments**.
5. **Where can this GitHub App be installed?**
   - Select **Only on this account**.
6. Click **Create GitHub App** and note the **App ID** (`GITHUB_APP_ID`).
7. Under **Private keys**, click **Generate a private key** to download the `.pem` file.
   - The Cloudflare Worker uses Web Crypto (`crypto.subtle`) which expects **PKCS#8** PEM format (`-----BEGIN PRIVATE KEY-----`). If GitHub generated a PKCS#1 key (`-----BEGIN RSA PRIVATE KEY-----`), convert it:
     ```bash
     openssl pkcs8 -topk8 -inform PEM -outform PEM -nocrypt -in lpx-bot.private-key.pem -out lpx-bot-pkcs8.pem
     ```
8. Install the app on **`live-production-exchange/lpx-tasks`** only:
   - Go to **Install App → live-production-exchange → Only select repositories → `lpx-tasks`**.
   - Note the numeric installation ID from the resulting URL (`.../installations/<GITHUB_INSTALLATION_ID>`).
9. In `live-production-exchange/lpx-tasks`, ensure these two labels exist:
   - `pending-comment`
   - `approved`

---

## 2. Cloudflare Turnstile

1. Open the **Cloudflare Dashboard → Turnstile → Add widget**.
2. Name the widget (e.g. `lpx-website-comments`) and add hostnames:
   - `liveproductionexchange.org`
   - (Optional) `localhost` or preview domains for testing.
3. Choose **Managed** (or **Invisible**) widget mode.
4. Copy the **Site Key** into `hugo.toml`:
   ```toml
   [params]
     turnstile_site_key = "<YOUR_TURNSTILE_SITE_KEY>"
   ```
5. Save the **Secret Key** for the Worker secret `TURNSTILE_SECRET_KEY`.

---

## 3. Cloudflare D1 Database

1. Create the D1 database:
   ```bash
   npx wrangler d1 create lpx-comments
   ```
2. Copy the returned `database_id` into `wrangler.jsonc` under `d1_databases`:
   ```jsonc
   "d1_databases": [
     {
       "binding": "DB",
       "database_name": "lpx-comments",
       "database_id": "<YOUR_D1_DATABASE_ID>"
     }
   ]
   ```
3. Apply the schema migration (`migrations/0001_create_comments.sql`):
   ```bash
   npx wrangler d1 migrations apply lpx-comments --remote
   ```
   For local development with `wrangler dev`, also apply locally:
   ```bash
   npx wrangler d1 migrations apply lpx-comments --local
   ```

---

## 4. Cloudflare Worker Secrets

Set all five secrets on the deployed Worker:

```bash
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler secret put GITHUB_APP_ID
npx wrangler secret put GITHUB_APP_PRIVATE_KEY
npx wrangler secret put GITHUB_INSTALLATION_ID
npx wrangler secret put GITHUB_WEBHOOK_SECRET
```

When prompted for `GITHUB_APP_PRIVATE_KEY`, paste the full contents of the PKCS#8 PEM file (`lpx-bot-pkcs8.pem`).

---

## 5. Enabling Comments on New RFC Pages

Only pages with `github_issue` in front matter render the discussion UI and are included in the build-time `/comment-targets.json` allowlist. You can enable comments on a page in three ways:

1. **Front matter:** Add `github_issue: <number>` to the Markdown file's YAML front matter (for example, `github_issue: 16` in `content/2.0/subscriptions.md`).
2. **Import CLI flag:** Pass `--github-issue <number>` when importing an RFC:
   ```bash
   npm run import-v2 -- ../lpx-tasks/docs/my_rfc.md --github-issue 16
   ```
3. **Source RFC metadata table:** Include a `GitHub Issue` row in the leading metadata table of the source RFC in `lpx-tasks` (accepts `16`, `#16`, or `https://github.com/live-production-exchange/lpx-tasks/issues/16`):
   ```markdown
   | Field | Value |
   | --- | --- |
   | GitHub Issue | #16 |
   ```

Re-running `npm run import-v2` or `npm run import-v2-full` preserves an existing `github_issue` in the destination file unless explicitly overridden.
