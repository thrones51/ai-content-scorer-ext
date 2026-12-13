# Chrome Web Store & Microsoft Edge Add-ons 上架文案与审核说明

## 1. 中文商店信息（Edge Add-ons / Chrome Web Store zh-CN）

### 扩展名称（<= 45~75 字符）
`先评后看 - AI 点评打分与软广识别 | B站/YouTube/小红书/抖音`

### 一句话简介（<= 132 字符）
`先看评分再点开！AI 自动为 B站、YouTube、小红书与抖音打分、写锐评并识别软广与标题党，免配置免费试用。`

### 详细描述（商店正文）
刷视频总被标题党、伪测评软广和批量 AI 洗稿浪费时间？

「先评后看」在你点开视频或笔记前，就能结合标题、封面、字幕/正文与互动数据，快速给出 0~10 分客观打分、内容分类（知/娱/评/广）、观看建议（精看/二倍速/跳过）和一句毒舌锐评，帮你把时间留给真正值得看的内容。

【核心功能】
• 点前打分，一眼避坑：信息流卡片左上角直接显示评分与建议，支持自定义是否将低分和硬广半透明弱化，不破坏原页面体验。
• 专治软广、暗广与 AI 洗稿：独立识别商业推广、带货挂车、评论区导流暗广与模板化 AI 洗稿，同时客观区分「有意思的创意广告」和「敷衍硬广」。
• 四大平台一站覆盖：支持 B站、YouTube（含 Shorts）、小红书图文/视频笔记、抖音网页端。
• 开箱即用，也支持自带 Key：内置每天 30 次免费试用，装完就能用；也可随时切换自己的免费 Gemini API Key，或 DeepSeek、通义千问、智谱 GLM、OpenRouter、OpenAI、本地 Ollama 等接口。
• 分层评分榜单：一键展开右侧榜单，按「高分必看 → 普通可看 → 商业推广 → 低分跳过」自动归类，支持过滤广告并一键定位到原卡片。

【隐私与透明】
• 不收集浏览历史、账号 Cookie 或个人身份信息。
• 仅在你主动触发或开启当前屏扫描时，才读取该条公开内容的标题、封面与字幕/正文用于评分。
• 免费试用模式仅通过云端代理中转公开内容并缓存评分；自有 API Key 模式下密钥仅保存在本地浏览器，请求直接发往你选择的模型接口。

【网络小提示】
部分网络环境下直连云端免费试用或 Google Gemini 可能出现超时或「重试」，点开插件图标切换为 DeepSeek、通义千问、智谱等国内可直连的 API Key 即可稳定使用。

---

## 2. English Store Listing (Chrome Web Store / Edge Add-ons en)

### Extension Name
`AI Content Scorer & Ad Detector | YouTube, Bilibili, RedNote & Douyin`

### Short Description (<= 132 chars)
`Score videos & posts before you click on YouTube, Bilibili, RedNote and Douyin. Spot ads, clickbait and AI slop instantly.`

### Full Description
Tired of wasting time on clickbait thumbnails, disguised sponsorships, and mass-produced AI slop?

AI Content Scorer & Ad Detector evaluates videos and posts before you click. Combining titles, thumbnails, captions/post text, and engagement signals, it gives you a fast 0–10 quality score, category tag (Info / Ent / Review / Ad), watch recommendation (Deep Watch / 2x Skim / Skip), and a sharp 1-line critique.

KEY FEATURES
• Pre-Click Feed Screening: Displays score badges directly on feed cards, with an optional toggle to subtly dim low-score or sponsored items without breaking the page layout.
• Undisclosed Ad & AI-Slop Detection: Spots sponsored segments, stealth brand plugs, clickbait, and templated AI slop—while fairly rating genuinely creative sponsored content.
• 4 Platforms in One: Supports YouTube (including Shorts), Bilibili, RedNote (Xiaohongshu), and Douyin.
• Free Trial Out of the Box + BYOK: Includes 30 free scores per day with zero setup. You can also switch anytime to your own free Google Gemini API key, or OpenAI-compatible APIs like DeepSeek, OpenRouter, Qwen, GLM, OpenAI, and local Ollama.
• Tiered Ranking Drawer: Organizes scored cards on the current page into Top Picks, Watchable, Sponsored, and Skip—with one-click "No Ads" filtering and card locator.

PRIVACY & TRANSPARENCY
• Zero browsing history collection: Never tracks your watch history, account cookies, or personal identity.
• Strictly on-demand: Only reads public metadata (title, thumbnail, captions/post text) of items you actively score or scan on screen.
• Clear mode separation: Hosted Free Trial relays public content through our scoring proxy with shared caching; in BYOK mode, your API key stays strictly in local browser storage and requests go directly to your chosen provider.

---

## 3. 商店审核逐项权限说明（Single Purpose & Permission Justifications）

### Single Purpose Description（单一用途说明）
`Evaluate public videos and posts on YouTube, Bilibili, RedNote, and Douyin using user-configured AI APIs to display pre-click quality scores, sponsored-ad indicators, and brief critiques.`

### Permission Justifications
- **`storage`**: Stores user-configured API keys, selected AI engine/preset, language preference, floating dock position, and local score cache (`chrome.storage.local`) so users do not re-score the same video repeatedly.
- **`host_permissions` (4 supported video/post platforms & their public image CDNs)**: Required to inject non-intrusive score badges on supported feed/watch pages and fetch public thumbnails/storyboards via the MV3 background service worker without CORS failures. No `<all_urls>` or `*://*/*` permission is requested.
- **`host_permissions` (Google Gemini & DeepSeek API) & `optional_host_permissions` (additional OpenAI-compatible providers / local Ollama)**: Required so the background service worker can send scoring requests directly to the AI endpoint explicitly chosen by the user.
- **Remote Code**: None. 100% of JavaScript and CSS is bundled locally in the extension package; no remote scripts, `eval`, or `new Function` are used.
