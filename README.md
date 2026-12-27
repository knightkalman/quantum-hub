# Quantum Hub

An open, source-led knowledge platform uniting quantum computing, quantum physics, quantum mechanics, and quantum-AI research news, global scientific conferences, and architectural intelligence.

Hosted on Cloudflare Workers at: [https://quantum-hub.vepner.com/](https://quantum-hub.vepner.com/)

## Overview

Quantum Hub integrates:
- **Homepage**: Introduces fault-tolerant quantum architectures, quantum-AI convergence, and live previews powered by a lightweight `/api/preview` endpoint (~3 KB).
- **Quantum News (`/news/`)**: Automated daily tracking of peer-reviewed papers, preprints, and industry breakthroughs from Nature Physics, npj Quantum Information, arXiv (`quant-ph`), Quanta Magazine, Phys.org, The Quantum Insider, and Quantum Computing Report.
- **Quantum Events (`/events/`)**: Comprehensive directory of global quantum conferences, symposia, and workshops categorized across Vienna, Europe, the US, Asia, and worldwide.

## Architecture & Cloudflare Automation

- **Static Site + API (`worker/index.ts`, `cloudflare.config.ts`)**: Deployed as a single Cloudflare Worker with Workers Static Assets (`public/`) on custom domain `quantum-hub.vepner.com`. Static HTML, CSS, JS, and images are served directly from Cloudflare's edge; only `/news/news.json`, `/events/events.json`, and `/api/*` invoke the Worker.
- **Scheduled Content Refresh (`worker/workflows/refresh.ts`)**: Two Free-plan Worker Cron Triggers (`17 5 * * *` UTC for news, `47 5 * * *` UTC for events) start a durable Cloudflare Workflow (`RefreshFeedsWorkflow`). Each upstream source runs in its own isolated step with exponential retries and writes rolling state, published feeds, and precomputed homepage previews to **Workers KV** (`QUANTUM_DATA`)—without committing bot updates to Git or consuming GitHub Actions minutes.
- **Continuous Deployment**: Connected to **Cloudflare Workers Builds** on `main` (`npm test && npm run build` -> `npm run deploy:prebuilt`), with automatic PR preview deployments and zero GitHub Actions usage.
- **Source Registries & Community Submissions**: `news/sources.json`, `events/sources.json`, and `events/submissions/*.json` are bundled at build time. Pull requests adding conference JSON files to `events/submissions/` deploy automatically upon merge.
- **Legacy Python Tools (`news/`, `events/`, `tests/`)**: Preserved in the repository for local reference and manual offline summarization (`news/summarizer.py`, `events/summarizer.py`).

## Local Development & Testing

### Cloudflare Worker (Node >= 22.19)

1. Install dependencies:
   ```bash
   npm install
   ```

2. Run Worker unit & schema tests + typecheck:
   ```bash
   npm test
   npm run typecheck
   ```

3. Run local Worker dev server (with Static Assets and local KV):
   ```bash
   npm run dev
   ```

4. Build & deploy manually (optional—pushes to `main` deploy automatically via Workers Builds):
   ```bash
   npm run build
   npm run deploy:prebuilt
   ```

### Optional Manual Refresh Endpoint

`POST /api/refresh?target=news|events|all` is disabled by default (`503`) unless a `REFRESH_TOKEN` Worker secret is configured:
```bash
npx wrangler secret put REFRESH_TOKEN --name quantum-hub
curl -X POST "https://quantum-hub.vepner.com/api/refresh?target=all" \
  -H "Authorization: Bearer <REFRESH_TOKEN>"
```

### Legacy Python Tests & Offline Preview

1. Install Python dependencies:
   ```bash
   pip install -r requirements.txt
   ```

2. Run Python test suite:
   ```bash
   python -m unittest discover -s tests -v
   ```

3. Preview static seed files without Workers:
   ```bash
   python -m http.server --directory public 8000
   ```

## Disclaimers

All content on Quantum Hub is provided for educational, scientific, and research discovery purposes only. Listings and headlines link directly to primary publishers, preprint servers, or official conference organizers.
