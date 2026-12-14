# Cloudflare Workers 代理部署说明（风控加固版）

## 已内置风控与计费保护
1. **单用户 + 全站双重限流**：
   - 单用户日限额：`install_id + CF-Connecting-IP` 联合计数，免费试用 **30 次/天**，Pro 订阅 **200 次/天**（热门视频命中 D1 共享缓存不扣次）。
   - 全站免费月度总软上限：`FREE_MONTHLY_GLOBAL_LIMIT = 30000`，达到上限后自动优雅降级，提示免费用户切回自填 Key。
   - **Pro 付费池隔离**：Pro 激活码用户不受免费月度软上限影响，避免被免费流量拖停服务。
2. **服务端写死评分 Prompt 防滥用**：
   - `/v1/score` 仅接收固定结构化元数据字段（标题、简介、字幕、标签、互动数据、最多 2 张低分辨率图），系统 Prompt 与评分题表完全写死在 Worker 后端，不接受任何前端自定义 Prompt，杜绝被抓包当成免费通用聊天接口刷违规内容。
3. **独立专用 Key 隔离**：
   - 请在 Google AI Studio 新建独立 Project 生成扩展专用 `GEMINI_API_KEY`，并在 DeepSeek 后台新建独立 `DEEPSEEK_API_KEY`，只通过 `wrangler secret put` 写入 Cloudflare Secrets，绝不写进任何前端或 Git 文件。

## 部署步骤
1. `npx wrangler login`
2. `npx wrangler d1 create ai-content-scorer-db`（将返回的 `database_id` 填入 `wrangler.toml`）
3. `npx wrangler d1 execute ai-content-scorer-db --remote --file=./schema.sql`
4. 写入独立密钥：
   - `npx wrangler secret put GEMINI_API_KEY`
   - `npx wrangler secret put DEEPSEEK_API_KEY`
   - （可选，Pro 付费池物理隔离）`npx wrangler secret put GEMINI_PRO_API_KEY` / `DEEPSEEK_PRO_API_KEY`
5. `npx wrangler deploy`（拿到 `https://ai-content-scorer-proxy.<account>.workers.dev` 后回填到扩展）
