# Automated Issue Publishing (`lpx-spec` → `lpx-website`)

This guide explains how to automatically publish, update, and unpublish pages on `liveproductionexchange.org` whenever an issue in `live-production-exchange/lpx-spec` has the `website` label added, is edited while carrying the `website` label, or has the `website` label removed.

---

## 1. Architecture Overview

1. A maintainer adds the `website` label to an issue in `live-production-exchange/lpx-spec` (or edits an issue that already has it, or removes the `website` label).
2. A GitHub Actions workflow in `lpx-spec` sends a `repository_dispatch` event to `live-production-exchange/lpx-website`:
   - `publish-issue` when labeled `website` or edited while labeled `website`
   - `unpublish-issue` when the `website` label is removed
3. `.github/workflows/publish-issue.yml` in `lpx-website` runs `npm run import-issue` (or `npm run import-issue -- --unpublish`), executes `npm test` and `npm run build`, and commits & pushes the change under `content/2.0/` to `main`.
4. Cloudflare automatically deploys the updated site.

> [!NOTE]
> Re-editing a labeled issue updates the existing page in-place (matched by `source_issue: <number>`), even if the issue title changes, preserving its URL and any existing front matter such as `github_issue`. Removing the `website` label deletes that page (and cleans up an empty subsection directory if it was the last page in it).

---

## 2. One-Time Setup in `lpx-spec`

### A. Create the `website` Label
In **`live-production-exchange/lpx-spec`**, go to **Issues → Labels → New label** and create:
- **Name:** `website`

### B. Create a Fine-Grained Personal Access Token (PAT)
`GITHUB_TOKEN` inside `lpx-spec` cannot trigger `repository_dispatch` on another repository (`lpx-website`). Create a tightly scoped Fine-Grained PAT:

1. Go to **GitHub Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Set **Resource owner** to `live-production-exchange`.
3. Under **Repository access**, select **Only select repositories** → **`live-production-exchange/lpx-website`**.
4. Under **Repository permissions**, grant:
   - **Contents:** Read and write *(required by GitHub to send `repository_dispatch`)*
   - Leave all other permissions as **No access**.
5. Copy the generated token.

### C. Add the Repository Secret
In **`live-production-exchange/lpx-spec`**, go to **Settings → Secrets and variables → Actions → New repository secret**:
- **Name:** `LPX_WEBSITE_DISPATCH_TOKEN`
- **Value:** the Fine-Grained PAT created above.

---

## 3. Workflow for `live-production-exchange/lpx-spec`

Create (or update) `.github/workflows/publish-to-website.yml` in **`live-production-exchange/lpx-spec`**:

```yaml
name: Sync Issue to Website

on:
  issues:
    types: [labeled, edited, unlabeled]

permissions:
  contents: read

jobs:
  dispatch:
    if: >-
      (github.event.action == 'labeled' && github.event.label.name == 'website') ||
      (github.event.action == 'unlabeled' && github.event.label.name == 'website') ||
      (github.event.action == 'edited' && contains(github.event.issue.labels.*.name, 'website'))
    runs-on: ubuntu-latest
    steps:
      - name: Dispatch issue event to lpx-website
        env:
          DISPATCH_TOKEN: ${{ secrets.LPX_WEBSITE_DISPATCH_TOKEN }}
          ISSUE_NUMBER: ${{ github.event.issue.number }}
          ISSUE_TITLE: ${{ github.event.issue.title }}
          ISSUE_BODY: ${{ github.event.issue.body }}
          ISSUE_URL: ${{ github.event.issue.html_url }}
          EVENT_ACTION: ${{ github.event.action }}
          SENDER: ${{ github.actor }}
        run: |
          if [ -z "$DISPATCH_TOKEN" ]; then
            echo "Error: LPX_WEBSITE_DISPATCH_TOKEN secret is not configured." >&2
            exit 1
          fi

          if [ "$EVENT_ACTION" = "unlabeled" ]; then
            PAYLOAD=$(jq -n \
              --argjson issue_number "$ISSUE_NUMBER" \
              --arg title "$ISSUE_TITLE" \
              --arg action "$EVENT_ACTION" \
              --arg sender "$SENDER" \
              '{
                event_type: "unpublish-issue",
                client_payload: {
                  issue_number: $issue_number,
                  title: $title,
                  action: $action,
                  sender: $sender
                }
              }')
          else
            PAYLOAD=$(jq -n \
              --argjson issue_number "$ISSUE_NUMBER" \
              --arg title "$ISSUE_TITLE" \
              --arg body "$ISSUE_BODY" \
              --arg html_url "$ISSUE_URL" \
              --arg action "$EVENT_ACTION" \
              --arg sender "$SENDER" \
              '{
                event_type: "publish-issue",
                client_payload: {
                  issue_number: $issue_number,
                  title: $title,
                  body: $body,
                  html_url: $html_url,
                  action: $action,
                  sender: $sender
                }
              }')
          fi

          PAYLOAD_BYTES=$(printf '%s' "$PAYLOAD" | wc -c)
          if [ "$PAYLOAD_BYTES" -gt 60000 ]; then
            echo "Error: Dispatch payload (${PAYLOAD_BYTES} bytes) exceeds safe limit (60000 bytes)." >&2
            exit 1
          fi

          curl --fail-with-body -sS -X POST \
            -H "Accept: application/vnd.github+json" \
            -H "Authorization: Bearer ${DISPATCH_TOKEN}" \
            -H "X-GitHub-Api-Version: 2022-11-28" \
            -d "$PAYLOAD" \
            "https://api.github.com/repos/live-production-exchange/lpx-website/dispatches"
```

---

## 4. Authoring Tips & Limitations

- **Source tracking (`source_issue`):** `import-issue` sets `source_issue: <issue_number>` in the generated Hugo front matter so subsequent edits to the `lpx-spec` issue update the same page in-place, and removing the `website` label removes that page.
- **Optional RFC comments (`github_issue`):** If you also want Turnstile RFC comments enabled on the published page, include `| GitHub Issue | #16 |` in the leading metadata table or `github_issue: 16` in front matter.
- **Metadata tables:** A leading Markdown metadata table (`Status`, `Purpose`, `Feedback Requested`) is automatically extracted into Hugo front matter and stripped from the page body, matching `npm run import-v2`.
- **Optional routing front matter:** You can start an issue body with YAML front matter to customize placement:
  - `section: rfcs` — places the page under `content/2.0/rfcs/` (auto-creating `_index.md` if missing).
  - `slug: custom-slug` — overrides the URL slug derived from the issue title.
  - `weight: 30` — sets sidebar ordering weight (default `20`).
  *(Routing keys `section` and `slug` are stripped from the published Hugo front matter.)*
- **Payload size limit:** GitHub's `repository_dispatch` `client_payload` has a hard 64 KB limit. The workflow enforces a 60,000-byte guard; for very large documents, keep the canonical Markdown in `lpx-spec` and use `npm run import-v2`.
