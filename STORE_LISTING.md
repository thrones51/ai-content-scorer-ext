# Chrome Web Store & Microsoft Edge Add-ons 上架文案与审核说明

## 1. 中文商店信息（Edge Add-ons / Chrome Web Store zh-CN）

### 扩展名称（<= 45~75 字符）
`AI 视频图文评分与广告识别 | B站/YouTube/小红书/抖音`

### 一句话简介（<= 132 字符）
`省时间、识软广/暗广、过滤 AI 洗稿！在点开视频和图文前自动打分并给出锐评，支持 B站、YouTube、小红书与抖音。`

### 详细描述（商店正文）
刷信息流总被标题党、伪测评软广和批量 AI 洗稿浪费时间？

**AI 内容评分与广告识别** 在你点开视频或笔记之前，直接结合标题、字幕/正文、封面与预览雪碧图、以及互动转化指标，快速给出 **0~10 分客观评分、赛道标签（知/娱/评/广）、观看建议（精看/二倍速/跳过）与一句毒舌锐评**，帮你把时间留给真正值得看的内容。

**核心功能**
- **点前预判，省时避坑**：信息流卡片左上角直接展示评分与建议，低分与硬广自动半透明弱化（悬停恢复清晰，不破坏原页面）。
- **专治软广、暗广与 AI 洗稿**：独立识别商业推广（广）、带货挂车、评论区置顶导流暗广与模板化 AI 洗稿，同时客观区分「拍得好的创意广告」与「敷衍硬广」。
- **四平台全覆盖**：支持 B站、YouTube（含 Shorts）、小红书图文/视频笔记、抖音信息流与详情页。
- **双引擎自由切换（自带 Key，零中间商）**：默认支持 Google Gemini Decisions API（个人可免费申请额度），同时兼容 DeepSeek、OpenRouter、通义千问、智谱 GLM、OpenAI、本地 Ollama 等接口。
- **分层评分榜单**：一键打开右侧评分榜抽屉，按「普通高分 → 普通可看 → 商业推广 → 低分跳过」分层排序，支持去广告筛选与一键定位原卡片。

**透明与隐私承诺**
- **零浏览历史收集**：绝不追踪你的浏览记录、账号 Cookie 或个人身份。
- **按需发送**：仅在你点击评分或主动开启当前屏自动扫描时，将对应公开视频/笔记的标题、字幕与封面直接发送至你自选的 AI 接口。
- **密钥仅存本地**：你的 API Key 与评分缓存仅保存在本地浏览器，不经过开发者服务器。

**网络提示**
部分地区直连云端免费试用可能出现超时或「重试」，请检查当前网络环境，或点插件图标切换为国内可直连的 API Key（如 DeepSeek、阿里云百炼、智谱等）。

---

## 2. English Store Listing (Chrome Web Store / Edge Add-ons en)

### Extension Name
`AI Content Scorer & Ad Detector | YouTube, Bilibili, RedNote & Douyin`

### Short Description (<= 132 chars)
`Score videos & posts before you click on YouTube, Bilibili, RedNote and Douyin. Spot ads, clickbait and AI slop instantly.`

### Full Description
Tired of clicking into clickbait thumbnails, disguised sponsorships, and mass-produced AI slop?

**AI Content Scorer & Ad Detector** evaluates videos and posts **before you click**, combining titles, captions/post text, thumbnails/storyboards, and engagement ratios into a fast **0–10 quality score, category tag (Info / Ent / Review / Ad), watch recommendation (Deep Watch / 2x Skim / Skip), and a sharp 1-line critique**.

**Key Features**
- **Pre-Click Feed Screening**: Score badges right on feed cards, with optional subtle dimming for low-score/skip items (hover to restore).
- **Stealth Ad & AI-Slop Detection**: Separates genuine content from disguised brand plugs, clickbait, and templated AI slop—while fairly rating genuinely creative sponsored content.
- **4 Platforms in One**: Works across YouTube (including Shorts), Bilibili, RedNote, and Douyin.
- **Flexible Dual Engines (BYOK)**: Built for fast Google Gemini Decisions API (free tier available via Google AI Studio), plus DeepSeek, OpenRouter, OpenAI, and local Ollama.
- **Tiered Ranking Drawer**: Sort scored cards on the current page into Top Picks, Watchable, Sponsored, and Skip—with one-click "No Ads" filtering and card locator.

**Transparent & Privacy-First**
- **Zero browsing history collection**: We never track your watch history, cookies, or identity.
- **Strict on-demand requests**: Only public metadata (title, captions, thumbnail) of the specific item you choose to score is sent directly to the AI model you configure.
- **Local-only keys**: Your API key and score cache stay strictly in your browser (`chrome.storage.local`).

---

## 3. 商店审核逐项权限说明（Single Purpose & Permission Justifications）

### Single Purpose Description（单一用途说明）
`Evaluate public videos and posts on YouTube, Bilibili, RedNote, and Douyin using user-configured AI APIs to display pre-click quality scores, sponsored-ad indicators, and brief critiques.`

### Permission Justifications
- **`storage`**: Stores user-configured API keys, selected AI engine/preset, language preference, floating dock position, and local score cache (`chrome.storage.local`) so users do not re-score the same video repeatedly.
- **`host_permissions` (4 supported video/post platforms & their public image CDNs)**: Required to inject non-intrusive score badges on supported feed/watch pages and fetch public thumbnails/storyboards via the MV3 background service worker without CORS failures. No `<all_urls>` or `*://*/*` permission is requested.
- **`host_permissions` (Google Gemini & DeepSeek API) & `optional_host_permissions` (additional OpenAI-compatible providers / local Ollama)**: Required so the background service worker can send scoring requests directly to the AI endpoint explicitly chosen by the user.
- **Remote Code**: None. 100% of JavaScript and CSS is bundled locally in the extension package; no remote scripts, `eval`, or `new Function` are used.
