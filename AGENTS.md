# LPX Website Agent Instructions

You are working on the documentation website for the **Live Production Exchange (LPX)**. LPX is an open-source standard for automating live video metadata and scheduling across IP networks, based on the IPTC ninjs standard.

## Tech Stack & Architecture
- **Framework:** Hugo (with Pagefind for search)
- **Content:** All documentation is written in Markdown (`.md`) and is located in the `content/` directory.
- **Styling:** Custom styling is managed in `static/css/custom.css`. The site uses Bootstrap 5.
- **Assets:** Images and visual assets are stored in `static/assets/`.

## Development Guidelines

1. **Running the Server:**
   To start the dev server, run:
   ```bash
   npm run dev
   ```
   If running as an agent tool, use the `run_command` tool with `IsDaemon: true` to run the server in the background.

2. **Styling & Theming:**
   - The site uses a modern, sleek design language based on Bootstrap 5 with the `Inter` font.
   - **Do not hardcode colors** in a way that breaks visibility. Rely on Bootstrap 5's CSS variables (e.g., `--bs-primary`) where possible.
 - **Brand (LPX Graphics Pack):** Yellow `#FFBE00` (`--lpx-yellow`), Grey `#5F6368` (`--lpx-grey`), Black `#111111` (`--lpx-black`), White `#FFFFFF`. Use `--lpx-yellow-dark` (`#8A6500`) for yellow-toned text on white, because plain yellow fails contrast there. Use black text on yellow backgrounds, never white.
 - **Logos** live in `static/assets/brand/`: `lpx-lockup-{yellow,grey,white,black}.svg` (symbol plus wordmark), `lpx-icon-*.svg` (symbol only), `favicon.svg`, and the PNG favicons and social card. The files in `brand/pack/` are the originals as supplied. Prefer the web-ready SVGs: the originals' "transparent" files fill the play-button cutout with solid white, and their icons are off-centre. Regenerate the SVGs with `node scripts/build-brand-assets.mjs`.
 - Use the yellow lockup on white, the black lockup on the yellow navbar, and the white lockup on grey or dark backgrounds. Do not recolour, stretch or add effects to the logo.
   
3. **Writing Documentation:**
   - Use Hugo's built-in shortcodes or custom shortcodes (e.g., `{{< card >}}`, `{{< cardgrid >}}`, `{{< caution >}}`) in Markdown files to enhance documentation formatting.
   - Ensure you use root-relative paths (e.g., `/assets/logos/`) when linking to assets or other documentation pages.

4. **Git Commit Format:**
   - All commits must follow the **Conventional Commits** specification (e.g., `feat(ui): add new button`, `fix(docs): resolve typo`, `chore(deps): update packages`).
   - Please always include a scope where applicable, formatted as `type(scope): message`.

## Helpful References
- [Hugo Documentation](https://gohugo.io/documentation/)
- [Bootstrap 5 Documentation](https://getbootstrap.com/docs/5.3/getting-started/introduction/)
- [Pagefind Documentation](https://pagefind.app/docs/)

<!-- posthog:setup:start -->
## PostHog

This folder sends data to PostHog project 402858 on https://eu.posthog.com, set in `posthog.json`. Start PostHog tasks with these commands:

- Adding tracking for a new feature: `hog skills read instrument-product-analytics`
- Feature flags and experiments: `hog skills read instrument-feature-flags`, `hog skills read instrument-experiments`
- Debugging errors (error tracking): `hog skills read instrument-error-tracking`
- Logs, metrics, and tracing (APM): `hog skills read instrument-logs`, `hog skills read instrument-metrics`, `hog skills read instrument-tracing`
- Querying data from other tools (data warehouse): `hog skills read instrument-data-warehouse`
- Tracking how agents use an MCP server (MCP analytics): `hog skills read instrument-mcp-analytics`
- Checking metrics or answering product questions: pass the HogQL on stdin, as in `hog query run - < query.sql` (see `hog skills search query data` for how to write HogQL)
- Sending PostHog's browser requests through the app's own domain (reverse proxy): `hog skills read instrument-reverse-proxy`
- Anything else: `hog skills search <keywords>`
<!-- posthog:setup:end -->
