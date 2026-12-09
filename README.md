# Quantum Hub

[![Deploy Quantum Hub website](https://github.com/knightkalman/quantum-hub/actions/workflows/pages.yml/badge.svg)](https://github.com/knightkalman/quantum-hub/actions/workflows/pages.yml)
[![Collect quantum news](https://github.com/knightkalman/quantum-hub/actions/workflows/quantum-news-collect.yml/badge.svg)](https://github.com/knightkalman/quantum-hub/actions/workflows/quantum-news-collect.yml)
[![Collect quantum events](https://github.com/knightkalman/quantum-hub/actions/workflows/quantum-events-collect.yml/badge.svg)](https://github.com/knightkalman/quantum-hub/actions/workflows/quantum-events-collect.yml)

An open, source-led knowledge platform uniting quantum computing, quantum physics, quantum mechanics, and quantum-AI research news, global scientific conferences, and architectural intelligence.

Hosted on GitHub Pages at: [https://knightkalman.github.io/quantum-hub/](https://knightkalman.github.io/quantum-hub/)

## Overview

Quantum Hub integrates:
- **Homepage**: Introduces fault-tolerant quantum architectures, quantum-AI convergence, and live intelligence across quantum computing, physics, and mechanics.
- **Quantum News (`/news/`)**: Automated, daily tracking of peer-reviewed papers, preprints, and industry breakthroughs from Nature Physics, npj Quantum Information, arXiv (`quant-ph`), Quanta Magazine, Phys.org, The Quantum Insider, and Quantum Computing Report.
- **Quantum Events (`/events/`)**: Comprehensive directory of global quantum conferences, symposia, and workshops categorized across Vienna, Europe, the US, Asia, and worldwide.

## Architecture & Workflows

- **Website**: Static website hosted directly via GitHub Pages from the `public/` directory.
- **Daily News Collector**: Automated GitHub Action (`.github/workflows/quantum-news-collect.yml`) runs daily at 05:17 UTC, queries source registries, validates JSON schemas, and updates `public/news/news.json`.
- **Daily Events Collector**: Automated GitHub Action (`.github/workflows/quantum-events-collect.yml`) runs daily at 05:47 UTC, collects conference and symposium records, classifies regions, validates schemas, and updates `public/events/events.json`.
- **GitHub Pages Deploy**: Automated GitHub Action (`.github/workflows/pages.yml`) deploys the updated `public/` directory on every push to `main` and on automated collection updates.

## Local Development & Testing

1. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

2. Run test suite:
   ```bash
   python -m unittest discover -s tests -v
   ```

3. Preview website locally:
   ```bash
   python -m http.server --directory public 8000
   ```
   Open `http://localhost:8000/` in your browser.

## Disclaimers

All content on Quantum Hub is provided for educational, scientific, and research discovery purposes only. Listings and headlines link directly to primary publishers, preprint servers, or official conference organizers.
