# Privacy Policy / 隐私政策 — AI Content Scorer

**Last Updated / 最后更新**: 2026-12-12  
**Applies to / 适用范围**: AI Content Scorer Browser Extension (Chrome & Microsoft Edge)

## 1. Core Privacy Commitment / 核心隐私承诺
- **Zero Browsing History Collection / 零浏览历史收集**：We do **not** collect, track, store, or sell your browsing history, watch history, account cookies, or personal identity.
- **On-Demand Only / 按需触发**：The extension only reads metadata for a video or post when you explicitly click the score button (or when you voluntarily enable Auto-Scan for the currently visible screen).
- **Local-First Storage / 本地优先存储**：Your API keys, preferences, and score cache are stored exclusively in your browser's local storage (`chrome.storage.local`) and are never sent to the developer.

## 2. What Data Is Sent & Where / 发送哪些数据、发往哪里
When you trigger a score on a supported platform (Bilibili, YouTube, Xiaohongshu, or Douyin), the extension sends **only** the public content metadata of that specific video/post directly from your browser to the AI provider you selected and configured (e.g., Google Gemini API, DeepSeek API, or your custom OpenAI-compatible endpoint):
- Video/post title, description, tags, duration, author display name, and public engagement counters (likes/views/saves/comments).
- Public captions/subtitles or post text (when available).
- Public thumbnail / preview storyboard frames or post images (when vision mode is enabled).
- For YouTube short videos in Gemini native-video mode (when enabled by the user): the public YouTube video URL.

No cookies, login tokens, private messages, or unrelated tabs are ever included in AI requests.

## 3. Third-Party AI Providers / 第三方 AI 服务商
In **BYOK (Bring Your Own Key)** mode, all AI requests go directly from your browser to the API provider you choose, governed by that provider's own privacy policy (for example, Google AI Studio / Gemini API or DeepSeek API). The developer operates no middleman server in BYOK mode and never sees your API key or scored content.

If a future optional hosted free-trial proxy is offered, it will process only the same public content metadata transiently to return a score and enforce fair daily rate limits, without logging personal browsing profiles.

## 4. Permissions Explained / 权限说明
- `storage`: Saves your API key, engine preferences, language choice, and local score cache inside your browser.
- Site access (Bilibili, YouTube, Xiaohongshu, Douyin & their media CDNs): Injects score badges/buttons on supported pages and fetches public video/post metadata and thumbnails for scoring.
- AI API host access (Google Gemini / DeepSeek, plus optional user-approved endpoints): Sends scoring requests directly to the AI model you configured.

## 5. Data Deletion & Control / 数据删除与控制
- You can clear all cached scores anytime via the **Clear Cache** button in the floating settings panel.
- Uninstalling the extension permanently removes all locally stored settings, API keys, and cached scores from your browser.

## 6. Contact / 联系方式
If you have privacy questions or requests, please open an issue on the project's GitHub repository.
