# AI Content Scorer — Manifest V3 Browser Extension (Chrome + Edge)

单代码库同时支持 **Google Chrome** 与 **Microsoft Edge** 的 Manifest V3 浏览器扩展，由 `bilibili-gemini-decision-scorer.user.js` (`v1.9.31`) 完整迁移而来。

## 当前版本特性（Local BYOK 版）
- **4 平台全支持**：B站、YouTube、小红书、抖音（含抖音 `MAIN` world 网络拦截与 SSR/React Fiber 元数据回传）。
- **双引擎直连**：支持 Google Gemini Decisions (`gemini-decision-1` + `gemini-3.5-flash-lite` 锐评) 与 DeepSeek / OpenAI 兼容接口（BYOK 自填 API Key，密钥仅存本地 `chrome.storage.local`）。
- **工具栏快速配置 + 页面悬浮控制台**：点击浏览器工具栏图标可快速填 Key、切语言或一键唤出当前页的完整设置面板。
- **最小权限合规**：仅申请 4 个目标站点及对应图片 CDN / 默认 API 域名权限，不包含 `*://*/*`。

## 立即加载测试（Chrome / Edge）
1. **Chrome**：地址栏打开 `chrome://extensions`，右上角打开 **开发者模式 (Developer mode)**，点击 **加载已解压的扩展程序 (Load unpacked)**，选择本项目的 `extension/` 目录。
2. **Edge**：地址栏打开 `edge://extensions`，左侧打开 **开发人员模式 (Developer mode)**，点击 **加载解压缩的扩展 (Load unpacked)**，选择本项目的 `extension/` 目录。
3. 点击工具栏中的 **AI 内容评分** 图标，填入 Gemini API Key（或切换 OpenAI 兼容引擎并填入 DeepSeek Key），打开 B站 / YouTube / 小红书 / 抖音 即可测试评分、悬浮锐评、自动扫描与评分榜单。

## 目录结构
- `extension/` — 可直接加载与打包上架的 MV3 扩展本体
  - `manifest.json` — MV3 扩展清单
  - `background.js` — MV3 Service Worker（替代 `GM_xmlhttpRequest` 完成跨域请求与图片抓帧）
  - `douyin-hook.js` — 抖音 `MAIN` world `document_start` 钩子，通过 `postMessage` 回传元数据
  - `ext-shim.js` — `chrome.storage.local` 预加载与同步桥接层
  - `content.js` — 从源油猴脚本同步生成的 4 平台核心逻辑
  - `popup.html` / `popup.css` / `popup.js` — 工具栏弹窗
  - `_locales/zh_CN/` & `_locales/en/` — 商店多语言清单
  - `icons/` — 16 / 32 / 48 / 128 PNG 图标
- `scripts/sync-content.py` — 当源油猴脚本升级时，一键同步 `extension/content.js` 与图标
- `scripts/gen-manifest.py` — 从源油猴脚本头部同步 `extension/manifest.json` 与弹窗链接

## 后续演进（Cloudflare Workers 托管试用）
当准备好 Cloudflare 账号后，可在项目根目录新增 `worker/` 目录部署免费额度代理（Gemini Tier 1 主引擎 + DeepSeek 兜底 + KV 共享缓存 + 单用户日限额），前端仅需在引擎下拉框中增加一个「免费托管试用」选项即可无缝接入。
