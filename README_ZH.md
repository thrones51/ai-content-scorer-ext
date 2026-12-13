# AI Content Scorer — Manifest V3 Browser Extension (Chrome + Edge)

[English](./README.md) | **简体中文**

单代码库同时支持 **Google Chrome** 与 **Microsoft Edge** 的 Manifest V3 浏览器扩展（当前版本：`v1.9.33`），为 **YouTube、B站（Bilibili）、小红书（RedNote）、抖音（Douyin）** 网页端提供点击前多模态 AI 评分与软广/暗广识别。

## 核心特性
- **4 平台全支持**：YouTube（含 Shorts 悬停/暂停显隐徽章）、B站、小红书（RedNote）、抖音（含 `MAIN` world 网络拦截与 SSR/React Fiber 元数据回传）。
- **三种引擎模式**：
  1. **托管免费试用（30 次/天）**：开箱即用免填 Key，基于 Cloudflare Workers + D1 共享缓存（命中不扣次），主力 `gemini-decision-1` 评分 + `deepseek-flash` 纯文本锐评，超时自动降级。
  2. **自有 Gemini API Key（永久免费）**：填入 Google AI Studio 免费 Key 直连，支持短视频原生画面分析与 `gemini-3.5-flash-lite` 锐评。
  3. **其他 OpenAI 兼容 API**：支持 DeepSeek、OpenRouter、Qwen、GLM、OpenAI、Kimi、本地 Ollama 等，密钥仅保存在浏览器本地 `chrome.storage.local`。
- **防打扰浏览体验**：支持后台标签页继续自动扫描、低分视频显示自定义（默认保持原样，可选半透明变暗）、分层评分榜单与中英双语实时切换。
- **最小权限合规**：仅申请 `storage` 与目标站点 / 对应 API 域名权限，不包含通配符权限；详见 [隐私政策 (PRIVACY.md)](./PRIVACY.md)。

## 本地加载测试（Chrome / Edge）
1. **Chrome**：地址栏打开 `chrome://extensions`，打开右上角 **开发者模式**，点击 **加载已解压的扩展程序**，选择本项目的 `extension/` 目录。
2. **Edge**：地址栏打开 `edge://extensions`，打开左侧 **开发人员模式**，点击 **加载解压缩的扩展**，选择本项目的 `extension/` 目录。
3. 点击浏览器工具栏中的 **AI Scorer** 图标，即可使用免费试用或填入自己的 API Key。

> **网络提示**：部分地区直连云端免费试用或 Google Gemini 如遇超时/「重试」，请检查网络或代理设置，或在弹窗中切换为 DeepSeek、阿里云百炼（Qwen）、智谱等国内可直连的 API Key。

## 目录结构
- `extension/` — 可直接加载与打包上架的 MV3 扩展本体
  - `manifest.json` — MV3 扩展清单（`default_locale: "en"`，`v1.9.33`）
  - `background.js` — MV3 Service Worker（承接跨域请求与图片抓取）
  - `douyin-hook.js` — 抖音 `MAIN` world `document_start` 钩子
  - `ext-shim.js` — `chrome.storage.local` 预加载与同步桥接层
  - `content.js` — 4 平台核心评分与 UI 逻辑
  - `popup.html` / `popup.css` / `popup.js` — 双语工具栏快速配置弹窗
  - `_locales/en/` & `_locales/zh_CN/` — 商店多语言清单
  - `icons/` — 16 / 32 / 48 / 128 PNG 图标
- `worker/` — Cloudflare Workers + D1 托管试用后端模板（含缓存、限流与 Gemini→DeepSeek 自动降级）
- `scripts/sync-content.py` — 从油猴脚本同步生成 `extension/content.js` 的工具脚本
- `PRIVACY.md` — 中英文公开隐私政策
- `STORE_LISTING.md` — Chrome Web Store 与 Edge Add-ons 双语上架文案
- `README.md` — 英文主说明文档

## 相关项目
如果你更习惯使用独立油猴脚本版（Tampermonkey / Violentmonkey），请访问 [thrones51/ai-content-scorer](https://github.com/thrones51/ai-content-scorer)。
