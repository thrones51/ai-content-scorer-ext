'use strict';

/**
 * AI Content Scorer — Hardened Cloudflare Workers Proxy
 * Security & Cost Controls:
 * 1. Dual Rate Limit:
 *    - Free daily limit: install_id bucket (30/day) + CF-Connecting-IP bucket (60/day) to block reinstall farming while tolerating shared Wi-Fi/proxy
 *    - Pro daily limit: license_key bucket (200/day), unaffected by IP or reinstall, bypassing free monthly pool
 *    - Global monthly free-tier soft cap: 30,000 req/month (~$6) to preserve ~$4/mo personal buffer inside $10 cap
 * 2. Hardcoded Server-Side Scoring Prompt & Schema:
 *    - Accepts ONLY structured metadata fields (title, desc, tags, subtitleText, stat, up to 2 images)
 *    - Ignores any arbitrary client prompt/input/questions so endpoint cannot be abused as a free chatbot
 * 3. Dedicated Isolated Secrets:
 *    - Uses dedicated GEMINI_API_KEY (separate Google AI Studio Project) & DEEPSEEK_API_KEY in Cloudflare Secrets only
 */

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/v1/chat/completions';
const ALLOWED_PLATFORMS = new Set(['bili', 'yt', 'xhs', 'dy']);
const ALLOWED_MIME = /^image\/(jpeg|png|webp)$/i;

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
    'Access-Control-Allow-Headers': 'Content-Type, X-Install-Id, X-License-Key, X-Client-Version',
    'Access-Control-Max-Age': '86400'
  };
}

function jsonResp(data, status = 200, origin = '*') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin)
    }
  });
}

function todayKeyUTC() {
  return new Date().toISOString().slice(0, 10);
}

function monthKeyUTC() {
  return new Date().toISOString().slice(0, 7);
}

function stripLoneSurrogates(str) {
  if (typeof str !== 'string' || !/[\uD800-\uDFFF]/.test(str)) return str;
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += str[i] + str[i + 1];
          i++;
        }
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // drop unpaired low surrogate
    } else {
      out += str[i];
    }
  }
  return out;
}

function safeJsonStringify(val) {
  return JSON.stringify(val, (_, v) => (typeof v === 'string' ? stripLoneSurrogates(v) : v));
}

function clipStr(v, maxLen) {
  return stripLoneSurrogates(String(v || '').replace(/\s+/g, ' ').trim().slice(0, maxLen));
}

function sanitizeStructuredInput(body) {
  const platform = ALLOWED_PLATFORMS.has(body.platform) ? body.platform : 'yt';
  const id = String(body.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const title = clipStr(body.title, 180);
  const desc = clipStr(body.desc, 500);
  const tname = clipStr(body.tname, 60);
  const owner = clipStr(body.owner, 80);
  const durationSec = Math.max(0, Math.min(86400, Number(body.durationSec) || 0));
  const lang = body.lang === 'en' ? 'en' : 'zh';

  const rawStat = (body.stat && typeof body.stat === 'object') ? body.stat : {};
  const stat = {
    view: Math.max(0, Number(rawStat.view) || 0),
    like: Math.max(0, Number(rawStat.like) || 0),
    coin: Math.max(0, Number(rawStat.coin) || 0),
    favorite: Math.max(0, Number(rawStat.favorite) || 0),
    comment: Math.max(0, Number(rawStat.comment) || 0),
    share: Math.max(0, Number(rawStat.share) || 0)
  };

  const tags = Array.isArray(body.tags)
    ? body.tags.slice(0, 12).map((t) => clipStr(t, 32)).filter(Boolean)
    : [];
  const subtitleText = stripLoneSurrogates(String(body.subtitleText || '').trim().slice(0, 12000));
  const comments = Array.isArray(body.comments)
    ? body.comments.slice(0, 8).map((c) => clipStr(c, 120)).filter(Boolean)
    : [];
  const extraSignals = Array.isArray(body.extraSignals)
    ? body.extraSignals.slice(0, 5).map((s) => clipStr(s, 140)).filter(Boolean)
    : [];

  const images = [];
  if (Array.isArray(body.images)) {
    for (const im of body.images.slice(0, 2)) {
      if (!im || typeof im !== 'object') continue;
      if (!ALLOWED_MIME.test(String(im.mime || ''))) continue;
      const b64 = String(im.data || '').trim();
      if (b64 && b64.length <= 260000) {
        images.push({ data: b64, mime: im.mime });
      }
    }
  }

  return {
    platform,
    id,
    title,
    desc,
    tname,
    owner,
    durationSec,
    lang,
    stat,
    tags,
    subtitleText,
    comments,
    extraSignals,
    images
  };
}

function buildServerMetaPrompt(item) {
  const platName = item.platform === 'xhs'
    ? '小红书笔记'
    : (item.platform === 'dy' ? '抖音视频' : (item.platform === 'yt' ? 'YouTube 视频' : 'B站视频'));
  const durMin = (item.durationSec / 60).toFixed(1);
  const lines = [
    `【${platName}元数据】`,
    `标题: ${item.title || '无'}`,
    `分类/类型: ${item.tname || '未知'} | 作者: ${item.owner || '未知'}${item.durationSec ? ` | 时长: ${durMin} 分钟` : ''}`,
    `互动: 播放 ${item.stat.view}, 点赞 ${item.stat.like}, 投币 ${item.stat.coin}, 收藏 ${item.stat.favorite}, 评论 ${item.stat.comment}, 转发 ${item.stat.share}`
  ];
  if (item.tags.length) {
    lines.push(`标签: ${item.tags.map((t) => `#${t}`).join(' ')}`);
  }
  if (item.desc) {
    lines.push(`简介: ${item.desc}`);
  }
  lines.push('【客观评估准则】');
  lines.push('1. 区分赛道：knowledge=知识科普/教程/攻略/书评影评/行业分析/求助讨论；entertainment=搞笑/Vlog/吃播/预告片/MV/整活/日常素人分享；review_visual=数码/汽车/器材正式横评或画质测试；ad=商业推广/品牌定制/带货/直播预热/暗广引流。');
  lines.push('2. 商业推广（ad）边界与打分：独立娱乐/干货视频（如零食测评、科普、游戏、Vlog）中插播的 1~2 分钟常规赞助商中插口播恰饭（如二手手机/转转、外设、APP、VPN 等，即便出现在字幕抽样段里）仍应保留原赛道，不标 ad；只有整条视频围绕单一金主定制、全程带货或营销号借焦虑铺垫专程卖货的才归 ad。归入 ad 后同样按实际观赏性、创意或选品参考价值打分，仅对敷衍硬广、虚假夸大或乱蹭无关标签压低分并给 skip。');
  lines.push('3. 严格区分广告蹭流与 AI 洗稿（AI 洗稿仅限 AI 假图、批量洗稿文案或模板搬运）。');
  lines.push(`3.5 时间截断防幻觉：今天是 ${new Date().toISOString().slice(0, 10)}，严禁仅因你不认识新发布的 AI 模型、软硬件版本号或近期新闻（如新版 GPT/Claude/Gemini/手机/游戏等），就判定为“虚构/不存在/虚假噱头”或高 AI 洗稿（is_ai_slop）。`);
  if (item.platform === 'xhs') {
    lines.push('4. 小红书图文校准：手机备忘录长图、工作流程图、政策/账单/聊天截图、文字大字报封面、真实生活桌拍均属正常图文形态。对日常吐槽、真实截图分享、政策咨询求助帖或观点大字报，切勿仅因文字简短、单张截图或无长正文就误判为软广（is_clickbait_or_ad）或 AI 洗稿（is_ai_slop）。');
  } else if (item.platform === 'dy') {
    lines.push('4. 抖音无字幕校准：抖音极少外挂字幕，请结合文案、标签、画面与互动综合判断，切勿因无字幕误判低质或 AI 洗稿。');
  }
  if (item.subtitleText) {
    lines.push(`\n【正文/字幕】\n${item.subtitleText}`);
  } else {
    lines.push('\n【正文/字幕】暂无文字说明，请结合标题、配图与互动指标综合评估，切勿仅因无字幕或文字简短判低分。');
  }
  if (item.extraSignals.length) {
    lines.push(`\n【页面商业信号】\n${item.extraSignals.join(' | ')}`);
  }
  if (item.comments.length) {
    lines.push(`\n【热门评论摘录】\n${item.comments.map((c, idx) => `${idx + 1}. ${c}`).join('\n')}`);
  }
  return lines.join('\n');
}

function buildServerQuestions(isXhs) {
  return {
    content_category: {
      type: 'choice',
      instructions: isXhs ? '判断小红书笔记最核心的内容赛道分类。' : '判断视频最核心的内容赛道分类。',
      criteria: {
        knowledge: '知识科普、教程实操、深度解析、技术开发、书评影评、行业分析、政策/实用攻略或求助讨论',
        entertainment: '搞笑短剧、Vlog、吃播、影视游戏官方预告、MV、二创整活、日常素人打卡与生活吐槽',
        review_visual: '数码/汽车/器材正式横评对比、开箱实测、旅拍大片或专业摄影调色解析',
        ad: isXhs ? '以商业推广、品牌定制宣传、买手带货、直播专场预热或评论区导流暗广为核心目的的内容' : '以商业推广、品牌定制宣传、全程带货或营销号专程卖货为核心目的的内容（独立正片中的 1~2 分钟常规中插口播恰饭不算此类，应保留原赛道）'
      }
    },
    is_clickbait_or_ad: {
      type: 'noul',
      instructions: isXhs
        ? '是否为恶意标题党、虚假夸大、纯买链硬广或乱蹭无关标签的低质引流？（注意：普通生活分享、真实账单/聊天截图、文字大字报观点、政策求助帖不算软广或标题党）'
        : '是否为恶意标题党、虚假夸大、纯买链硬广或乱蹭无关标签的低质引流？'
    },
    is_ai_slop: {
      type: 'noul',
      instructions: isXhs
        ? '是否为 AI 生成虚假图文、营销号模板化批量洗稿或粗劣拼凑搬运？（注意：真实生活拍图、截图晒图、文字大字报观点与政策求助帖切勿判为 true）'
        : '是否为 AI 生成虚假图文、营销号模板化批量洗稿或粗劣拼凑搬运？'
    },
    info_density: {
      type: 'score',
      instructions: '评估知识密度与实用参考价值（0到4分）。',
      criteria: ['0: 无实质信息', '1: 表面常识', '2: 有一定实用参考', '3: 干货密集', '4: 极高密度硬核实操']
    },
    entertainment_value: {
      type: 'score',
      instructions: '评估趣味性、视觉审美与吸引力（0到4分）。',
      criteria: ['0: 枯燥反感', '1: 较为平淡', '2: 轻松下饭', '3: 创意有趣或审美出众', '4: 极佳感染力']
    },
    production_quality: {
      type: 'score',
      instructions: '评估在所属赛道内的制作水准与呈现质量（0到4分）。',
      criteria: ['0: 敷衍粗糙', '1: 简单直拍', '2: 清晰利落', '3: 制作整理用心', '4: 专业级工业水准']
    },
    watch_mode: {
      type: 'choice',
      instructions: '推荐最合适的观看方式。',
      criteria: {
        deep_study: '所属赛道内的精品，值得精看收藏',
        '2x_skim': '中规中矩，适合二倍速浏览或下饭',
        skip: '低质洗稿、恶意标题党或敷衍硬广，建议跳过'
      }
    }
  };
}

async function getSharedCache(env, cacheKeyId) {
  if (!cacheKeyId || !env.DB) return null;
  try {
    const row = await env.DB.prepare(
      'SELECT payload, expires_at FROM score_cache WHERE cache_key = ?'
    ).bind(cacheKeyId).first();
    if (row && Number(row.expires_at) > Date.now()) {
      return JSON.parse(row.payload);
    }
  } catch {
    // ignore if table not yet initialized
  }
  return null;
}

async function putSharedCache(env, cacheKeyId, resultObj) {
  if (!cacheKeyId || !env.DB) return;
  const ttlMs = Number(env.CACHE_TTL_SECONDS || 604800) * 1000;
  const now = Date.now();
  try {
    await env.DB.prepare(
      'INSERT INTO score_cache (cache_key, payload, expires_at, created_at) VALUES (?, ?, ?, ?) ' +
      'ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, expires_at = excluded.expires_at'
    ).bind(cacheKeyId, JSON.stringify(resultObj), now + ttlMs, now).run();
  } catch {
    // ignore
  }
}

async function readMonthlyFreePool(env) {
  const limit = Number(env.FREE_MONTHLY_GLOBAL_LIMIT || 30000);
  const mk = monthKeyUTC();
  if (!env.DB) return { used: 0, limit, remaining: limit, mk };
  try {
    const row = await env.DB.prepare('SELECT cnt FROM monthly_global_quota WHERE month_key = ?').bind(mk).first();
    const used = row ? Number(row.cnt) : 0;
    return { used, limit, remaining: Math.max(0, limit - used), mk };
  } catch {
    return { used: 0, limit, remaining: limit, mk };
  }
}

async function incrementMonthlyFreePool(env, mk) {
  if (!env.DB) return;
  try {
    await env.DB.prepare(
      'INSERT INTO monthly_global_quota (month_key, cnt, updated_at) VALUES (?, 1, ?) ' +
      'ON CONFLICT(month_key) DO UPDATE SET cnt = cnt + 1, updated_at = excluded.updated_at'
    ).bind(mk, Date.now()).run();
  } catch {
    // ignore
  }
}

async function readUserQuota(env, installId, ip, isPro, licenseKey, isUnlimited = false) {
  if (isPro && isUnlimited) {
    return { used: 0, limit: 999999, remaining: 999999, instUsed: 0, ipUsed: 0, ipLimit: 0, instKey: null, ipKey: null, unlimited: true };
  }
  const limit = Number(isPro ? (env.PRO_DAILY_LIMIT || 200) : (env.FREE_DAILY_LIMIT || 30));
  const ipLimit = Number(env.FREE_IP_DAILY_LIMIT || 60);
  const day = todayKeyUTC();

  if (isPro) {
    const proKey = `${day}:pro:${licenseKey || installId || 'anon'}`;
    if (!env.DB) return { used: 0, limit, remaining: limit, instUsed: 0, ipUsed: 0, ipLimit: 0, instKey: proKey, ipKey: null };
    try {
      const row = await env.DB.prepare('SELECT cnt FROM daily_quota WHERE quota_key = ?').bind(proKey).first();
      const used = row ? Number(row.cnt) : 0;
      return { used, limit, remaining: Math.max(0, limit - used), instUsed: used, ipUsed: 0, ipLimit: 0, instKey: proKey, ipKey: null };
    } catch {
      return { used: 0, limit, remaining: limit, instUsed: 0, ipUsed: 0, ipLimit: 0, instKey: proKey, ipKey: null };
    }
  }

  const instKey = `${day}:inst:${installId || 'anon'}`;
  const ipKey = ip ? `${day}:ip:${ip}` : null;
  if (!env.DB) return { used: 0, limit, remaining: limit, instUsed: 0, ipUsed: 0, ipLimit, instKey, ipKey };
  try {
    const instRow = await env.DB.prepare('SELECT cnt FROM daily_quota WHERE quota_key = ?').bind(instKey).first();
    const instUsed = instRow ? Number(instRow.cnt) : 0;
    let ipUsed = 0;
    if (ipKey) {
      const ipRow = await env.DB.prepare('SELECT cnt FROM daily_quota WHERE quota_key = ?').bind(ipKey).first();
      ipUsed = ipRow ? Number(ipRow.cnt) : 0;
    }
    const instRemaining = Math.max(0, limit - instUsed);
    const ipRemaining = ipKey ? Math.max(0, ipLimit - ipUsed) : limit;
    const remaining = Math.min(instRemaining, ipRemaining);
    const used = Math.max(0, limit - remaining);
    return { used, limit, remaining, instUsed, ipUsed, ipLimit, instKey, ipKey };
  } catch {
    return { used: 0, limit, remaining: limit, instUsed: 0, ipUsed: 0, ipLimit, instKey, ipKey };
  }
}

async function checkQuotas(env, installId, ip, isPro, licenseKey, isUnlimited = false) {
  if (isPro && isUnlimited) {
    const uq = await readUserQuota(env, installId, ip, true, licenseKey, true);
    return { allowed: true, uq, freePool: null };
  }

  // 1. Free-tier global monthly soft cap (30,000 req/mo ~$6) — Pro bypasses this cap
  let freePool = null;
  if (!isPro) {
    freePool = await readMonthlyFreePool(env);
    if (freePool.used >= freePool.limit) {
      return {
        allowed: false,
        code: 'GLOBAL_FREE_CAP_REACHED',
        error: 'Monthly free trial pool reached',
        freePool: { used: freePool.used, limit: freePool.limit, remaining: 0 }
      };
    }
  }

  // 2. Dual-bucket daily quota (Free: install_id 30/day + IP 60/day; Pro: license_key 200/day)
  const uq = await readUserQuota(env, installId, ip, isPro, licenseKey, false);
  if (!isPro && uq.ipKey && uq.ipUsed >= uq.ipLimit) {
    return {
      allowed: false,
      code: 'QUOTA_EXCEEDED',
      error: 'Daily free trial IP quota reached',
      quota: { used: uq.limit, limit: uq.limit, remaining: 0 }
    };
  }
  if (uq.instUsed >= uq.limit) {
    return {
      allowed: false,
      code: 'QUOTA_EXCEEDED',
      error: isPro ? 'Daily Pro quota reached' : 'Daily free trial quota reached',
      quota: { used: uq.limit, limit: uq.limit, remaining: 0 }
    };
  }

  return { allowed: true, uq, freePool };
}

async function commitQuotas(env, isPro, uq, freePool) {
  if (uq && uq.unlimited) {
    return { used: 0, limit: 999999, remaining: 999999 };
  }
  if (env.DB) {
    const now = Date.now();
    const upsertSql =
      'INSERT INTO daily_quota (quota_key, cnt, updated_at) VALUES (?, 1, ?) ' +
      'ON CONFLICT(quota_key) DO UPDATE SET cnt = cnt + 1, updated_at = excluded.updated_at';
    try {
      await env.DB.prepare(upsertSql).bind(uq.instKey, now).run();
      if (!isPro && uq.ipKey) {
        await env.DB.prepare(upsertSql).bind(uq.ipKey, now).run();
      }
    } catch {
      // ignore
    }
    if (!isPro && freePool) {
      await incrementMonthlyFreePool(env, freePool.mk);
    }
  }

  const nextInstRem = Math.max(0, uq.limit - (uq.instUsed + 1));
  const nextIpRem = (!isPro && uq.ipKey) ? Math.max(0, uq.ipLimit - (uq.ipUsed + 1)) : uq.limit;
  const nextRem = Math.min(nextInstRem, nextIpRem);
  const nextUsed = Math.max(0, uq.limit - nextRem);
  return { used: nextUsed, limit: uq.limit, remaining: nextRem };
}

async function verifyProLicense(env, licenseKey) {
  if (!licenseKey || !env.DB) return { isPro: false, isUnlimited: false };
  try {
    const row = await env.DB.prepare(
      'SELECT status, plan, expires_at FROM licenses WHERE license_key = ?'
    ).bind(licenseKey).first();
    if (row && row.status === 'active') {
      if (!row.expires_at || Number(row.expires_at) > Date.now()) {
        const plan = String(row.plan || 'pro').toLowerCase();
        return { isPro: true, isUnlimited: plan === 'owner' || plan === 'unlimited' };
      }
    }
  } catch {
    // ignore
  }
  return { isPro: false, isUnlimited: false };
}

function resolveGeminiKey(env, isPro) {
  return (isPro && env.GEMINI_PRO_API_KEY) || env.GEMINI_API_KEY || '';
}

function resolveDeepSeekKey(env, isPro) {
  return (isPro && env.DEEPSEEK_PRO_API_KEY) || env.DEEPSEEK_API_KEY || '';
}

async function callGemini(env, item, isPro = false) {
  const apiKey = resolveGeminiKey(env, isPro);
  if (!apiKey) {
    throw new Error('Server missing GEMINI_API_KEY secret');
  }
  const parts = [{ type: 'text', text: buildServerMetaPrompt(item) }];
  for (const img of item.images) {
    parts.push({ type: 'image', data: img.data, mime_type: img.mime, resolution: 'low' });
  }

  const body = {
    model: env.GEMINI_MODEL || 'gemini-decision-1',
    input: parts,
    questions: buildServerQuestions(item.platform === 'xhs')
  };

  const res = await fetch(GEMINI_DECISIONS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: safeJsonStringify(body),
    signal: AbortSignal.timeout(18000)
  });

  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`Gemini HTTP ${res.status}: ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  const data = JSON.parse(text);
  return {
    answers: data.answers || {},
    usage: data.usage || {},
    engineLabel: body.model,
    provider: 'gemini'
  };
}

async function callDeepSeekFallback(env, item, installId, isPro = false) {
  const apiKey = resolveDeepSeekKey(env, isPro);
  if (!apiKey) {
    throw new Error('Server missing DEEPSEEK_API_KEY secret');
  }
  const isEn = item.lang === 'en';
  const sysPrompt = isEn
    ? 'You are an objective content quality scorer. Output ONLY a valid JSON object: {"content_category":"knowledge|entertainment|review_visual|ad","is_clickbait_or_ad":0~1,"is_ai_slop":0~1,"info_density":0~4,"entertainment_value":0~4,"production_quality":0~4,"watch_mode":"deep_study|2x_skim|skip","reason":"Concise critique in 8-18 words"}'
    : '你是严谨的内容质量评估助手，请只输出一个合法 JSON 对象：{"content_category":"knowledge|entertainment|review_visual|ad","is_clickbait_or_ad":0~1,"is_ai_slop":0~1,"info_density":0~4,"entertainment_value":0~4,"production_quality":0~4,"watch_mode":"deep_study|2x_skim|skip","reason":"25字以内中文锐评"}';

  const safeUid = String(installId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'anon';
  const res = await fetch(DEEPSEEK_CHAT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: safeJsonStringify({
      model: env.DEEPSEEK_MODEL || 'deepseek-flash',
      thinking: { type: 'disabled' },
      temperature: 0,
      user_id: `ext_${safeUid}`,
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: buildServerMetaPrompt(item) }
      ]
    }),
    signal: AbortSignal.timeout(18000)
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`DeepSeek HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = JSON.parse(text);
  const raw = (data?.choices?.[0]?.message?.content || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json|```/gi, '');
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('DeepSeek returned non-JSON response');
  const obj = JSON.parse(m[0]);
  const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
  const validCats = ['knowledge', 'entertainment', 'review_visual', 'ad'];
  const validModes = ['deep_study', '2x_skim', 'skip'];
  return {
    answers: {
      content_category: { choice: validCats.includes(obj.content_category) ? obj.content_category : 'knowledge' },
      is_clickbait_or_ad: { noul: clamp(obj.is_clickbait_or_ad, 0, 1, 0) },
      is_ai_slop: { noul: clamp(obj.is_ai_slop, 0, 1, 0) },
      info_density: { score: clamp(obj.info_density, 0, 4, 2) },
      entertainment_value: { score: clamp(obj.entertainment_value, 0, 4, 2) },
      production_quality: { score: clamp(obj.production_quality, 0, 4, 2) },
      watch_mode: { choice: validModes.includes(obj.watch_mode) ? obj.watch_mode : '2x_skim' }
    },
    reason: String(obj.reason || '').trim(),
    usage: { total_input_tokens: data?.usage?.prompt_tokens ?? '?' },
    engineLabel: env.DEEPSEEK_MODEL || 'deepseek-flash',
    provider: 'deepseek_fallback'
  };
}

async function callDeepSeekCritique(env, item, answers, installId, isPro = false) {
  const apiKey = resolveDeepSeekKey(env, isPro);
  if (!apiKey) return '';
  const isEn = item.lang === 'en';
  const todayStr = new Date().toISOString().slice(0, 10);
  const sysPrompt = isEn
    ? `You are a sharp, objective content critic. Today is ${todayStr}. Based strictly on the video/post content itself and the scored metrics, output ONE concise English critique sentence (8-18 words) that matches the given score and recommendation. For non-ad videos with a normal mid-roll sponsor read, focus on the main content and at most briefly note the mid-roll sponsor rather than calling the whole video a commercial. Never invent claims not in the title/body, never claim a newly released AI model/software/hardware version or recent event is "fabricated" or "non-existent" just because it post-dates your training cutoff, never attack the creator based only on an unrelated profile bio, and if clickbait/ad < 35% and category is not ad, do NOT accuse it of selling/shilling. Output ONLY the sentence with no prefix, quotes, or line breaks.`
    : `你是犀利客观的内容锐评助手。今天是 ${todayStr}，请严格基于单条视频/笔记本身的内容与已判定的分数/建议，输出一句 12~28 个汉字的中文锐评，且语气必须与已判分数和观看建议一致（例如 6 分以上/必看以肯定看点为主、附带简短提醒）。对于非 ad 赛道的独立正片若仅含常规中插恰饭（如二手手机/外设/APP口播），以点评正片本身为主、最多顺带一句「含中插恰饭」，切勿说成「借XX之名强行植入/实质仍是商业带货」。严禁脱离视频内容脑补、严禁仅因你不认识新发布的 AI 模型/软硬件版本号或近期新闻就指责其「虚构/不存在/虚假噱头」、严禁仅凭作者主页简介扣帽子；若软广概率 < 35% 且非 ad 赛道，禁止硬说「带货/卖惨引流」。只输出这一句话本身，不要加“锐评：”前缀、引号或换行。`;

  const a = answers || {};
  const platName = item.platform === 'xhs'
    ? '小红书'
    : (item.platform === 'dy' ? '抖音' : (item.platform === 'yt' ? 'YouTube' : 'B站'));
  const lines = [
    `平台: ${platName} | 标题: ${item.title || '无'} | 作者: ${item.owner || '未知'}`
  ];
  if (item.tags.length) lines.push(`标签: ${item.tags.map((t) => `#${t}`).join(' ')}`);
  if (item.desc) lines.push(`简介: ${item.desc.slice(0, 220)}`);
  if (item.extraSignals.length) lines.push(`页面信号: ${item.extraSignals.join(' | ')}`);
  lines.push(
    `已判结果: 赛道=${a?.content_category?.choice || 'knowledge'} | 建议=${a?.watch_mode?.choice || '2x_skim'} | ` +
    `干货=${Number(a?.info_density?.score ?? 0).toFixed(1)}/4 趣味=${Number(a?.entertainment_value?.score ?? 0).toFixed(1)}/4 制作=${Number(a?.production_quality?.score ?? 0).toFixed(1)}/4 | ` +
    `软广=${Math.round(Number(a?.is_clickbait_or_ad?.noul ?? 0) * 100)}% AI洗稿=${Math.round(Number(a?.is_ai_slop?.noul ?? 0) * 100)}%`
  );
  if (item.subtitleText) {
    lines.push(`正文/字幕摘录:\n${item.subtitleText.slice(0, 1200)}`);
  }
  if (item.comments.length) {
    lines.push(`热评摘录:\n${item.comments.slice(0, 4).join('\n')}`);
  }

  const safeUid = String(installId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'anon';
  try {
    const res = await fetch(DEEPSEEK_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: safeJsonStringify({
        model: env.DEEPSEEK_MODEL || 'deepseek-flash',
        thinking: { type: 'disabled' },
        temperature: 0.2,
        max_tokens: 120,
        user_id: `ext_${safeUid}`,
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: lines.join('\n') }
        ]
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return '';
    const data = await res.json();
    const raw = (data?.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^[\s"'「『【]*((?:一句)?锐评\s*[:：]\s*|Critique\s*[:：]\s*)?/i, '')
      .replace(/["'」』】\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return raw.slice(0, isEn ? 140 : 60);
  } catch {
    return '';
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '*';
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    const url = new URL(request.url);
    const installId = (request.headers.get('X-Install-Id') || '').trim().slice(0, 64);
    const licenseKey = (request.headers.get('X-License-Key') || '').trim().slice(0, 128);
    const ip = request.headers.get('CF-Connecting-IP') || '';

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResp({ ok: true, service: 'ai-content-scorer-proxy', d1: Boolean(env.DB) }, 200, origin);
    }

    if (request.method === 'GET' && url.pathname === '/v1/quota') {
      const { isPro, isUnlimited } = await verifyProLicense(env, licenseKey);
      const q = await readUserQuota(env, installId, ip, isPro, licenseKey, isUnlimited);
      const pool = isPro ? null : await readMonthlyFreePool(env);
      return jsonResp(
        {
          tier: isPro ? 'pro' : 'free',
          used: q.used,
          limit: q.limit,
          remaining: q.remaining,
          freePoolExhausted: Boolean(pool && pool.used >= pool.limit)
        },
        200,
        origin
      );
    }

    if (request.method !== 'POST' || url.pathname !== '/v1/score') {
      return jsonResp({ error: 'Not found' }, 404, origin);
    }

    const contentLen = Number(request.headers.get('Content-Length') || 0);
    if (contentLen > MAX_BODY_BYTES) {
      return jsonResp({ error: 'Payload too large' }, 413, origin);
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return jsonResp({ error: 'Payload too large' }, 413, origin);
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResp({ error: 'Invalid JSON body' }, 400, origin);
    }

    const item = sanitizeStructuredInput(body);
    if (!item.title && !item.subtitleText && !item.images.length) {
      return jsonResp({ error: 'Missing required video/post metadata' }, 400, origin);
    }

    const { isPro, isUnlimited } = await verifyProLicense(env, licenseKey);
    const rawCacheKey = body.cacheKey ? String(body.cacheKey).replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 60) : '';
    const cacheKeyId = rawCacheKey ? `${rawCacheKey}:${item.lang}` : '';

    // 1. Shared D1 video-ID cache hit does NOT consume user quota or monthly free pool
    if (cacheKeyId && !body.force) {
      const cached = await getSharedCache(env, cacheKeyId);
      if (cached) {
        const q = await readUserQuota(env, installId, ip, isPro, licenseKey, isUnlimited);
        return jsonResp(
          {
            ...cached,
            cached: true,
            tier: isPro ? 'pro' : 'free',
            quota: { used: q.used, limit: q.limit, remaining: q.remaining }
          },
          200,
          origin
        );
      }
    }

    // 2. Check dual rate limit (Global monthly free pool + per-user/IP daily quota) before calling upstream
    const gate = await checkQuotas(env, installId, ip, isPro, licenseKey, isUnlimited);
    if (!gate.allowed) {
      return jsonResp(
        {
          error: gate.error,
          code: gate.code,
          quota: gate.quota || null,
          freePool: gate.freePool || null
        },
        429,
        origin
      );
    }

    // 3. Call Gemini primary (+ lightweight DeepSeek text critique), auto-failover to DeepSeek on 429/5xx/error
    const hasDeepSeek = Boolean(resolveDeepSeekKey(env, isPro));
    let result;
    try {
      result = await callGemini(env, item, isPro);
      if (hasDeepSeek) {
        const critique = await callDeepSeekCritique(env, item, result.answers, installId, isPro);
        if (critique) {
          result.reason = critique;
          result.reasonModel = env.DEEPSEEK_MODEL || 'deepseek-flash';
        }
      }
    } catch (gemErr) {
      if (hasDeepSeek) {
        try {
          result = await callDeepSeekFallback(env, item, installId, isPro);
        } catch (dsErr) {
          return jsonResp(
            { error: `Primary & fallback failed: ${gemErr.message} | ${dsErr.message}` },
            502,
            origin
          );
        }
      } else {
        return jsonResp({ error: gemErr.message }, 502, origin);
      }
    }

    // 4. Deduct quota only after scoring succeeds, and write to shared D1 cache (7 days TTL)
    const quota = await commitQuotas(env, isPro, gate.uq, gate.freePool);
    if (cacheKeyId && (!hasDeepSeek || Boolean(result.reason))) {
      ctx.waitUntil(putSharedCache(env, cacheKeyId, result));
    }

    return jsonResp(
      {
        ...result,
        cached: false,
        tier: isPro ? 'pro' : 'free',
        quota
      },
      200,
      origin
    );
  }
};
