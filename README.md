# ScoreFirst (AI Content Scorer) — Manifest V3 Browser Extension (Chrome + Edge)

**English** | [简体中文](./README_ZH.md)

A single-codebase Manifest V3 browser extension for **Google Chrome** and **Microsoft Edge** (current version: `v1.9.37`) that delivers pre-click multimodal AI scoring and undisclosed-ad detection on **YouTube, Bilibili, RedNote (Xiaohongshu), and Douyin**.

## Key Features
- **4 Platforms Supported**: YouTube (including hover/pause-revealed Shorts badges), Bilibili, RedNote (Xiaohongshu), and Douyin (with a `MAIN`-world network hook and SSR/React Fiber metadata relay).
- **Three Engine Modes**:
  1. **Hosted Free Trial (30/day)**: Works out of the box with no API key required, backed by Cloudflare Workers + D1 shared caching (cache hits don't consume daily quota) with `gemini-decision-1` primary scoring, `deepseek-flash` 1-line critiques, and automatic `deepseek-flash` failover on timeout.
  2. **Own Gemini API Key (Forever Free)**: Connect directly using a free Google AI Studio key, with native short-video visual analysis and `gemini-3.5-flash-lite` critiques.
  3. **OpenAI-Compatible APIs**: Supports DeepSeek, OpenRouter, Qwen, GLM, OpenAI, Kimi, local Ollama, and more. Keys are stored locally in `chrome.storage.local` only.
- **Non-Intrusive Browsing**: Background-tab auto-scanning, customizable low-score card display (default: Keep Normal; optional dim), tiered score leaderboard, and instant English/Chinese UI switching.
- **Minimal Permissions**: Requests only `storage` and specific target-site / API host permissions—no wildcard `<all_urls>` access. See [Privacy Policy (PRIVACY.md)](./PRIVACY.md).

## Load Unpacked Locally (Chrome / Edge)
1. **Chrome**: Open `chrome://extensions`, enable **Developer mode** in the top-right corner, click **Load unpacked**, and select this repository's `extension/` folder.
2. **Edge**: Open `edge://extensions`, enable **Developer mode** in the left sidebar, click **Load unpacked**, and select this repository's `extension/` folder.
3. Click the **ScoreFirst** icon in your browser toolbar to start with the Hosted Free Trial or enter your own API key.

## Repository Structure
- `extension/` — Ready-to-load and store-ready Manifest V3 extension
  - `manifest.json` — MV3 manifest (`default_locale: "en"`, `v1.9.37`)
  - `background.js` — MV3 Service Worker (cross-origin API requests & image fetching)
  - `douyin-hook.js` — Douyin `MAIN`-world `document_start` hook
  - `ext-shim.js` — `chrome.storage.local` preload and sync bridge
  - `content.js` — Core 4-platform scoring engine & UI
  - `popup.html` / `popup.css` / `popup.js` — Bilingual toolbar quick-config popup
  - `_locales/en/` & `_locales/zh_CN/` — Localized store metadata
  - `icons/` — 16 / 32 / 48 / 128 PNG icons
- `worker/` — Cloudflare Workers + D1 hosted-trial backend template (caching, rate limiting, and Gemini → DeepSeek failover)
- `scripts/sync-content.py` — Script for syncing `extension/content.js` from the userscript source
- `PRIVACY.md` — Bilingual public privacy policy
- `STORE_LISTING.md` — Bilingual Chrome Web Store & Microsoft Edge Add-ons listing copy
- `README_ZH.md` — Chinese README

## Related
Looking for the standalone Tampermonkey / Violentmonkey userscript? Visit [thrones51/ai-content-scorer](https://github.com/thrones51/ai-content-scorer).
