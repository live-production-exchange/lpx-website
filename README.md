# Live Production Exchange (LPX)

The open-source standard for automating the exchange of live video metadata and scheduling across IP networks.

**[Read the Documentation](https://liveproductionexchange.org/)**
**[Join the Community on GitHub](https://github.com/live-production-exchange)**

## Overview

LPX is evolving into an independent, open-source standard. It bridges the gap between live event producers, service providers, and broadcast technologies by replacing manual, high-touch legacy workflows with seamless machine-to-machine communication for live video content.

The standard leverages a metadata schema based on the proven IPTC **ninjs** standard for describing live feeds, schedules, and transport protocols.

## Documentation Site Development

This repository contains the Hugo + Bootstrap 5 documentation site (with Pagefind search) for LPX.

### Prerequisites

- Node.js (`>=22.12.0`)
- npm

### Commands

All commands are run from the root of the project, from a terminal:

| Command | Action |
| :--- | :--- |
| `npm install` | Installs dev dependencies (`hugo-extended`, `pagefind`, `husky`, `commitlint`) |
| `npm run dev` | Starts local Hugo dev server (default `http://localhost:1313`) |
| `npm run build` | Builds the production site to `./public/` and indexes it with Pagefind |

### Contributing to the Docs

1. Documentation pages are written in Markdown (`.md`) inside the `content/` directory (e.g. `content/1.0/` and `content/2.0/`).
2. Custom layouts, partials, and shortcodes live in `layouts/`, shared data lives in `data/`, and custom styles/assets live in `static/`.
3. Commits follow the Conventional Commits specification (enforced by Husky + Commitlint).

## License

Built by the community, for the community. Moving towards a standalone, fully open ecosystem.
