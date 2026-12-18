#!/usr/bin/env python3
"""Sync extension/content.js and PNG icons from the authoritative userscript,
adding MV3 storage/fetch shims, Douyin MAIN-world bridge, and 3-tier Hosted Trial + Pro + BYOK support.
"""

import math
import os
import re
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT_DIR = ROOT / "extension"
USERSCRIPT = Path(os.environ.get("USERSCRIPT_PATH") or (ROOT.parent / "bilibili-gemini-decision-scorer.user.js"))

HOSTED_HELPER_JS = r"""
  const DEFAULT_HOSTED_PROXY_URL = 'https://ai-content-scorer-proxy.your-subdomain.workers.dev';

  function getHostedUrl() {
    return (GM_getValue(SK.hostedUrl, DEFAULT_HOSTED_PROXY_URL) || DEFAULT_HOSTED_PROXY_URL || '').trim().replace(/\/+$/, '');
  }

  function getLicenseKey() {
    return (GM_getValue(SK.licenseKey, '') || '').trim();
  }

  function getInstallId() {
    let id = (GM_getValue(SK.installId, '') || '').trim();
    if (!id) {
      id = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      GM_setValue(SK.installId, id);
    }
    return id;
  }

  function callHostedProxy(bundle, cacheKey, force = false) {
    const baseUrl = getHostedUrl();
    if (!baseUrl) {
      return Promise.reject(new Error(L(
        '云端免费试用尚未部署，请点右上角插件图标切换「自填 Gemini 免费 Key」或「DeepSeek Key」',
        'Cloud trial proxy not yet deployed. Click the extension icon to use your own free Gemini or DeepSeek API Key.'
      )));
    }
    const isXhs = bundle.platform === 'xhs';
    const imgList = Array.isArray(bundle.images) && bundle.images.length
      ? bundle.images
      : (bundle.sprite ? [bundle.sprite] : []);

    // Only send fixed structured metadata fields — scoring prompt & schema are hardcoded on Worker backend
    const payload = {
      platform: bundle.platform || PLATFORM,
      id: bundle.id || '',
      cacheKey,
      force: Boolean(force),
      lang: isEn() ? 'en' : 'zh',
      title: bundle.title || '',
      desc: bundle.desc || '',
      tname: bundle.tname || '',
      owner: bundle.owner || '',
      durationSec: Number(bundle.durationSec || 0),
      stat: bundle.stat || {},
      tags: Array.isArray(bundle.tags) ? bundle.tags.slice(0, 12) : [],
      subtitleText: String(bundle.subtitleText || '').slice(0, 3000),
      comments: Array.isArray(bundle.comments) ? bundle.comments.slice(0, 8) : [],
      extraSignals: Array.isArray(bundle.extraSignals) ? bundle.extraSignals.slice(0, 5) : [],
      images: imgList.slice(0, isXhs ? 2 : 1).filter((img) => img && img.data && String(img.data).length <= 260000).map((img) => ({ data: img.data, mime: img.mime })),
    };

    const headers = {
      'Content-Type': 'application/json',
      'X-Install-Id': getInstallId(),
      'X-Client-Version': '1.9.37',
    };
    const lic = getLicenseKey();
    if (lic) headers['X-License-Key'] = lic;

    const bodyStr = safeJsonStringify(payload);
    const payloadKb = Math.round(bodyStr.length / 1024);
    const t0 = Date.now();
    const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url: `${baseUrl}/v1/score`,
        headers,
        data: bodyStr,
        timeout: 45000,
        onload: (res) => {
          try {
            const data = JSON.parse(res.responseText || '{}');
            if (data?.code === 'GLOBAL_FREE_CAP_REACHED') {
              return reject(new Error(L(
                '本月全站免费体验池已满：点插件图标填入自己的免费 Gemini Key 或 DeepSeek Key 即可无限继续（Pro 免填 Key 订阅即将上线）',
                'Monthly free trial pool reached. Click the extension icon to use your own free Gemini or DeepSeek API Key (Pro subscription coming soon).'
              )));
            }
            if (res.status === 429 || data?.code === 'QUOTA_EXCEEDED') {
              return reject(new Error(L(
                '今日 30 次免费体验已用完：点插件图标填入自己的免费 Gemini Key 或 DeepSeek Key 即可无限继续（Pro 免填 Key 订阅即将上线）',
                '30/day free trial used up. Click the extension icon to enter your own free Gemini or DeepSeek API Key for unlimited scoring (Pro subscription coming soon).'
              )));
            }
            if (res.status < 200 || res.status >= 300) {
              return reject(new Error(data?.error ? `${data.error} (${elapsed()})` : `HTTP ${res.status} (${elapsed()})`));
            }
            resolve({
              answers: data.answers || {},
              reason: data.reason || '',
              usage: data.usage || {},
              engineLabel: data.cached ? `${data.engineLabel || GEMINI_MODEL} (cache)` : (data.engineLabel || GEMINI_MODEL),
            });
          } catch (e) {
            reject(new Error(`云端解析失败: ${e.message}`));
          }
        },
        onerror: (err) => {
          const detail = err?.message ? ` · ${err.message}` : '';
          reject(new Error(L(
            `无法连接云端免费试用 (${elapsed()}, ${payloadKb}KB${detail})（可切换自填 Gemini 免费 Key 或 DeepSeek Key）`,
            `Cloud trial unreachable (${elapsed()}, ${payloadKb}KB${detail}). Switch to your own Gemini or DeepSeek API Key.`
          )));
        },
        ontimeout: () => reject(new Error(L(
          `云端试用请求超时 (${elapsed()}, ${payloadKb}KB)（可切换自填 Gemini 免费 Key 或 DeepSeek Key）`,
          `Cloud trial timed out (${elapsed()}, ${payloadKb}KB). Try switching to your own Gemini or DeepSeek API Key.`
        ))),
      });
    });
  }
"""


def write_content_js(src: str):
    marker = "// ==/UserScript=="
    idx = src.find(marker)
    if idx == -1:
        raise RuntimeError("Missing userscript header end marker")
    body = src[idx + len(marker):].lstrip()

    # 1. MV3 ready wrapper + GM shim bindings
    body = body.replace(
        "(function () {\n  'use strict';",
        "window.__aiScorerReadyPromise.then(function () {\n  'use strict';\n"
        "  const GM_getValue = window.__aiScorerShim.getValue;\n"
        "  const GM_setValue = window.__aiScorerShim.setValue;\n"
        "  const GM_addStyle = window.__aiScorerShim.addStyle;\n"
        "  const GM_xmlhttpRequest = window.__aiScorerShim.xmlhttpRequest;",
        1,
    )
    body = re.sub(r"\}\)\(\);\s*$", "});\n", body)

    # 2. Add hosted_trial / licenseKey / installId keys to SK
    old_sk_tail = "    lang: 'bili_scorer_lang_v1',\n  };"
    new_sk_tail = (
        "    lang: 'bili_scorer_lang_v1',\n"
        "    hostedUrl: 'bili_scorer_hosted_url_v1',\n"
        "    licenseKey: 'bili_scorer_license_key_v1',\n"
        "    installId: 'bili_scorer_install_id_v1',\n"
        "  };"
    )
    if old_sk_tail not in body:
        raise RuntimeError("Missing SK tail")
    body = body.replace(old_sk_tail, new_sk_tail, 1)

    # 3. Extend getEngine() / setEngine() for hosted_trial
    old_get_eng = (
        "  function getEngine() {\n"
        "    return GM_getValue(SK.engine, 'gemini_decisions') === 'openai_compat'\n"
        "      ? 'openai_compat'\n"
        "      : 'gemini_decisions';\n"
        "  }\n\n"
        "  function setEngine(v) {\n"
        "    GM_setValue(SK.engine, v === 'openai_compat' ? 'openai_compat' : 'gemini_decisions');\n"
        "  }"
    )
    new_get_eng = (
        "  function getEngine() {\n"
        "    const raw = GM_getValue(SK.engine, '');\n"
        "    if (raw === 'hosted_trial' || raw === 'openai_compat' || raw === 'gemini_decisions') return raw;\n"
        "    if (getHostedUrl() && !getGeminiKey()) return 'hosted_trial';\n"
        "    return 'gemini_decisions';\n"
        "  }\n\n"
        "  function setEngine(v) {\n"
        "    const val = (v === 'hosted_trial' || v === 'openai_compat') ? v : 'gemini_decisions';\n"
        "    GM_setValue(SK.engine, val);\n"
        "  }"
    )
    if old_get_eng not in body:
        raise RuntimeError("Missing getEngine/setEngine")
    body = body.replace(old_get_eng, new_get_eng + "\n" + HOSTED_HELPER_JS, 1)

    # 4. Update hasEngineConfigured() and evaluateVideo() for hosted_trial
    old_has_cfg = (
        "  function hasEngineConfigured() {\n"
        "    const engine = getEngine();\n"
        "    if (engine === 'gemini_decisions') return Boolean(getGeminiKey());"
    )
    new_has_cfg = (
        "  function hasEngineConfigured() {\n"
        "    const engine = getEngine();\n"
        "    if (engine === 'hosted_trial') return Boolean(getHostedUrl());\n"
        "    if (engine === 'gemini_decisions') return Boolean(getGeminiKey());"
    )
    if old_has_cfg not in body:
        raise RuntimeError("Missing hasEngineConfigured")
    body = body.replace(old_has_cfg, new_has_cfg, 1)

    old_eval_branch = "      if (engine === 'openai_compat') {"
    new_eval_branch = (
        "      if (engine === 'hosted_trial') {\n"
        "        out = await callHostedProxy(bundle, cacheKey, force);\n"
        "      } else if (engine === 'openai_compat') {"
    )
    if old_eval_branch not in body:
        raise RuntimeError("Missing evaluateVideo engine branch")
    body = body.replace(old_eval_branch, new_eval_branch, 1)

    # Force disableNativeVideo on hosted_trial free tier
    old_fetch_opts = "      const fetchOpts = { disableNativeVideo: Boolean(opts.noNativeVideo) };"
    new_fetch_opts = "      const fetchOpts = { disableNativeVideo: Boolean(opts.noNativeVideo || (engine === 'hosted_trial' && !getLicenseKey())) };"
    if old_fetch_opts in body:
        body = body.replace(old_fetch_opts, new_fetch_opts, 1)

    # 5. Add hosted_trial option + 3-row hostedBox (matching gemBox/oaiBox height) to in-page dock
    old_eng_opts = (
        "    [\n"
        "      ['gemini_decisions', 'Gemini Decisions'],\n"
        "      ['openai_compat', L('OpenAI 兼容 (含锐评)', 'OpenAI Compat (w/ Critique)')],\n"
        "    ]"
    )
    new_eng_opts = (
        "    [\n"
        "      ['hosted_trial', L('免费试用（30次/天）', 'Free Trial (30/day)')],\n"
        "      ['gemini_decisions', 'Gemini API Key'],\n"
        "      ['openai_compat', L('其他 API（DeepSeek等）', 'Other API (DeepSeek/etc)')],\n"
        "    ]"
    )
    if old_eng_opts in body:
        body = body.replace(old_eng_opts, new_eng_opts, 1)

    old_gem_marker = "    // Gemini Decisions 配置区（与 OpenAI 兼容配置区保持完全一致的 3 行尺寸）\n    const gemBox = makeEl('div', 'bds-engine-box');"
    new_hosted_box = (
        "    // 免费试用配置区（与 Gemini / OpenAI 兼容配置区保持完全一致的 3 行尺寸，切换时不跳动）\n"
        "    const hostedBox = makeEl('div', 'bds-engine-box');\n"
        "    const hostedRow1 = makeEl('div', 'bds-grid-2');\n"
        "    const hostedModeCell = makeEl('div', 'bds-cell');\n"
        "    hostedModeCell.append(\n"
        "      makeEl('div', 'bds-field-label', L('服务模式', 'Service Mode')),\n"
        "      makeEl('div', 'bds-static-val', L('云端免 Key 试用', 'Cloud No-Key Trial'))\n"
        "    );\n"
        "    const hostedQuotaCell = makeEl('div', 'bds-cell');\n"
        "    hostedQuotaCell.append(\n"
        "      makeEl('div', 'bds-field-label', L('每日免费额度', 'Daily Quota')),\n"
        "      makeEl('div', 'bds-static-val', L('30 次/天（缓存不扣次）', '30 / day (Cache free)'))\n"
        "    );\n"
        "    hostedRow1.append(hostedModeCell, hostedQuotaCell);\n"
        "    const hostedRow2 = makeEl('div', 'bds-cell');\n"
        "    const hostedLicLabelRow = makeEl('div', 'bds-label-row');\n"
        "    const hostedLicInput = makeEl('input', 'bds-panel-input');\n"
        "    hostedLicInput.type = 'text';\n"
        "    hostedLicInput.autocomplete = 'off';\n"
        "    hostedLicInput.setAttribute('name', 'bds-pro-license');\n"
        "    hostedLicInput.setAttribute('spellcheck', 'false');\n"
        "    hostedLicInput.setAttribute('autocapitalize', 'off');\n"
        "    hostedLicInput.setAttribute('data-lpignore', 'true');\n"
        "    hostedLicInput.setAttribute('data-1p-ignore', 'true');\n"
        "    hostedLicInput.setAttribute('data-bwignore', 'true');\n"
        "    hostedLicInput.setAttribute('data-form-type', 'other');\n"
        "    hostedLicInput.style.setProperty('-webkit-text-security', 'disc');\n"
        "    hostedLicInput.value = getLicenseKey();\n"
        "    hostedLicInput.placeholder = L('PRO-XXXX-XXXX（已有激活码可填入）', 'PRO-XXXX-XXXX (optional)');\n"
        "    hostedLicInput.addEventListener('input', () => GM_setValue(SK.licenseKey, hostedLicInput.value.trim()));\n"
        "    const hostedLicSave = makeEl('button', 'bds-save-inline', L('保存', 'Save'));\n"
        "    hostedLicSave.type = 'button';\n"
        "    hostedLicSave.addEventListener('click', () => {\n"
        "      GM_setValue(SK.licenseKey, hostedLicInput.value.trim());\n"
        "      hostedLicSave.textContent = L('已保存 ✓', 'Saved ✓');\n"
        "      setTimeout(() => { hostedLicSave.textContent = L('保存', 'Save'); }, 1200);\n"
        "    });\n"
        "    const hostedSoonTag = makeEl('span', '', L('Pro 订阅即将上线', 'Pro coming soon'));\n"
        "    hostedSoonTag.style.cssText = 'margin-left:auto;color:#38bdf8;font-size:10.5px;white-space:nowrap;';\n"
        "    hostedLicLabelRow.append(makeEl('div', 'bds-field-label', L('Pro 激活码', 'Pro License')), hostedLicSave, hostedSoonTag);\n"
        "    hostedRow2.append(hostedLicLabelRow, hostedLicInput);\n"
        "    const hostedRow3 = makeEl('div', 'bds-grid-2');\n"
        "    const hostedTipCell = makeEl('div', 'bds-cell');\n"
        "    const hostedTipLbl = makeEl('div', 'bds-label-row');\n"
        "    hostedTipLbl.append(makeEl('div', 'bds-field-label', L('次数用完或提示重试？', 'Quota Full / Retry?')));\n"
        "    const hostedGemBtn = makeEl('button', 'bds-save-mini', L('申请免费 Gemini Key ↗', 'Get Free Gemini Key ↗'));\n"
        "    hostedGemBtn.type = 'button';\n"
        "    hostedGemBtn.style.width = '100%';\n"
        "    hostedGemBtn.addEventListener('click', () => {\n"
        "      window.open(GEMINI_KEY_URL, '_blank', 'noopener');\n"
        "      engSel.value = 'gemini_decisions';\n"
        "      setEngine('gemini_decisions');\n"
        "      syncEngineUI();\n"
        "    });\n"
        "    hostedTipCell.append(hostedTipLbl, hostedGemBtn);\n"
        "    const hostedSwitchCell = makeEl('div', 'bds-cell');\n"
        "    const hostedSwitchLbl = makeEl('div', 'bds-label-row');\n"
        "    hostedSwitchLbl.append(makeEl('div', 'bds-field-label', L('快速切换', 'Quick Switch')));\n"
        "    const hostedSwitchBtn = makeEl('button', 'bds-save-mini', L('配置其他 API Key', 'Use Other API Key'));\n"
        "    hostedSwitchBtn.type = 'button';\n"
        "    hostedSwitchBtn.style.width = '100%';\n"
        "    hostedSwitchBtn.addEventListener('click', () => {\n"
        "      engSel.value = 'openai_compat';\n"
        "      setEngine('openai_compat');\n"
        "      syncEngineUI();\n"
        "    });\n"
        "    hostedSwitchCell.append(hostedSwitchLbl, hostedSwitchBtn);\n"
        "    hostedRow3.append(hostedTipCell, hostedSwitchCell);\n"
        "    hostedBox.append(hostedRow1, hostedRow2, hostedRow3);\n\n"
        + old_gem_marker
    )
    if old_gem_marker in body:
        body = body.replace(old_gem_marker, new_hosted_box, 1)

    old_panel_append = "      gemBox,\n      oaiBox,"
    new_panel_append = "      hostedBox,\n      gemBox,\n      oaiBox,"
    if old_panel_append in body:
        body = body.replace(old_panel_append, new_panel_append, 1)

    old_sync_eng = (
        "    function syncEngineUI() {\n"
        "      const isOai = engSel.value === 'openai_compat';\n"
        "      gemBox.style.display = isOai ? 'none' : 'flex';\n"
        "      oaiBox.style.display = isOai ? 'flex' : 'none';"
    )
    new_sync_eng = (
        "    function syncEngineUI() {\n"
        "      const isOai = engSel.value === 'openai_compat';\n"
        "      const isHosted = engSel.value === 'hosted_trial';\n"
        "      hostedBox.style.display = isHosted ? 'flex' : 'none';\n"
        "      gemBox.style.display = (isOai || isHosted) ? 'none' : 'flex';\n"
        "      oaiBox.style.display = isOai ? 'flex' : 'none';\n"
        "      if (isHosted) hostedLicInput.value = getLicenseKey();"
    )
    if old_sync_eng in body:
        body = body.replace(old_sync_eng, new_sync_eng, 1)

    old_hint = (
        "        '提示：自动扫描 YT 强制省钱模式且切后台暂停；按住 Shift 点击徽章可强制重测。',\n"
        "        'Tip: YT auto-scan uses economy mode & pauses in background; Shift+Click badge to re-score.'"
    )
    new_hint = (
        "        '提示：免费试用与自动扫描下，YouTube 只读字幕；按住 Shift 点评分可重测。',\n"
        "        'Tip: Free Trial & auto-scan use YouTube captions only; Shift+Click a score to re-score.'"
    )
    if old_hint in body:
        body = body.replace(old_hint, new_hint, 1)

    old_yt_limit = (
        "  function getYtShortLimit() {\n"
        "    const v = Number(GM_getValue(SK.ytShortLimit, '600'));\n"
        "    return Number.isFinite(v) && v >= 0 ? v : 600;\n"
        "  }"
    )
    new_yt_limit = (
        "  function getYtShortLimit() {\n"
        "    const v = Number(GM_getValue(SK.ytShortLimit, '300'));\n"
        "    return Number.isFinite(v) && v >= 0 ? v : 300;\n"
        "  }"
    )
    if old_yt_limit in body:
        body = body.replace(old_yt_limit, new_yt_limit, 1)

    old_dim_fn = (
        "  function getDimSkip() {\n"
        "    return GM_getValue(SK.dimSkip, '1') !== '0';\n"
        "  }"
    )
    new_dim_fn = (
        "  function getDimSkip() {\n"
        "    return GM_getValue(SK.dimSkip, '0') === '1';\n"
        "  }"
    )
    if old_dim_fn in body:
        body = body.replace(old_dim_fn, new_dim_fn, 1)

    old_dim_opts = (
        "    [\n"
        "      ['1', L('半透明弱化（推荐）', 'Dim Cards (Recommended)')],\n"
        "      ['0', L('保持原样', 'Keep Normal')],\n"
        "    ]"
    )
    new_dim_opts = (
        "    [\n"
        "      ['0', L('保持原样', 'Keep Normal')],\n"
        "      ['1', L('半透明变暗', 'Dim Cards')],\n"
        "    ]"
    )
    if old_dim_opts in body:
        body = body.replace(old_dim_opts, new_dim_opts, 1)

    old_dim_lbl = "L('低分跳过降噪', 'Dim Low Score')"
    new_dim_lbl = "L('低分视频显示', 'Low-Score Cards')"
    if old_dim_lbl in body:
        body = body.replace(old_dim_lbl, new_dim_lbl, 1)

    old_shorts_pos = (
        "    .bds-shorts-card-badge {\n"
        "      position: absolute;\n"
        "      top: 2px;\n"
        "      left: 12px;\n"
        "      z-index: 80;\n"
        "      display: inline-flex;\n"
        "      align-items: center;\n"
        "      gap: 4px;\n"
        "      font-family: -apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Segoe UI\", sans-serif;\n"
        "      user-select: none;\n"
        "      pointer-events: auto;\n"
        "    }"
    )
    new_shorts_pos = (
        "    .bds-shorts-card-badge {\n"
        "      position: absolute;\n"
        "      top: 68px;\n"
        "      left: 16px;\n"
        "      z-index: 80;\n"
        "      display: inline-flex;\n"
        "      align-items: center;\n"
        "      gap: 4px;\n"
        "      font-family: -apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Segoe UI\", sans-serif;\n"
        "      user-select: none;\n"
        "      opacity: 0;\n"
        "      pointer-events: none;\n"
        "      transition: opacity 0.2s ease;\n"
        "    }\n"
        "    ytd-reel-video-renderer:hover .bds-shorts-card-badge,\n"
        "    #player-container:hover .bds-shorts-card-badge,\n"
        "    .html5-video-player:hover .bds-shorts-card-badge,\n"
        "    .html5-video-player.paused-mode .bds-shorts-card-badge,\n"
        "    .bds-shorts-card-badge:hover {\n"
        "      opacity: 1;\n"
        "      pointer-events: auto;\n"
        "    }"
    )
    if old_shorts_pos in body:
        body = body.replace(old_shorts_pos, new_shorts_pos, 1)

    # Allow auto-scan to keep running in background tabs
    body = body.replace(
        "    if (getAutoScanEnabled() && !document.hidden) {",
        "    if (getAutoScanEnabled()) {",
        1,
    )
    body = body.replace(
        "        if (!getAutoScanEnabled() || document.hidden || autoScan.pausedByError) break;",
        "        if (!getAutoScanEnabled() || autoScan.pausedByError) break;",
        1,
    )
    body = body.replace(
        "    if (!getAutoScanEnabled() || document.hidden || autoScan.pausedByError) return;",
        "    if (!getAutoScanEnabled() || autoScan.pausedByError) return;",
        1,
    )
    body = body.replace(
        "      if (!btn.isConnected || !getAutoScanEnabled() || document.hidden || autoScan.pausedByError) return;",
        "      if (!btn.isConnected || !getAutoScanEnabled() || autoScan.pausedByError) return;",
        1,
    )
    old_vis = (
        "  document.addEventListener('visibilitychange', () => {\n"
        "    if (document.hidden) {\n"
        "      clearAutoTimersAndQueue();\n"
        "      updateAutoScanUI();\n"
        "    } else if (getAutoScanEnabled() && !autoScan.pausedByError && autoScan.count < getAutoScanCap()) {\n"
        "      reobserveVisibleButtons();\n"
        "    }\n"
        "  });"
    )
    new_vis = (
        "  document.addEventListener('visibilitychange', () => {\n"
        "    if (!document.hidden && getAutoScanEnabled() && !autoScan.pausedByError && autoScan.count < getAutoScanCap()) {\n"
        "      reobserveVisibleButtons();\n"
        "    }\n"
        "  });"
    )
    if old_vis in body:
        body = body.replace(old_vis, new_vis, 1)

    # 6. Bridge Douyin MAIN-world hook messages
    old_dy = "  if (IS_DY) {\n    installDouyinNetworkHook();\n  }"
    new_dy = (
        "  if (IS_DY && window.__aiScorerShim) {\n"
        "    window.__aiScorerShim.onDyItems((items) => {\n"
        "      for (const item of items) {\n"
        "        if (!item || !item.id) continue;\n"
        "        if (dyAwemeMap.size >= MAX_DY_AWEME_CACHE && !dyAwemeMap.has(item.id)) {\n"
        "          const firstKey = dyAwemeMap.keys().next().value;\n"
        "          if (firstKey) dyAwemeMap.delete(firstKey);\n"
        "        }\n"
        "        dyAwemeMap.set(item.id, item);\n"
        "      }\n"
        "    });\n"
        "    window.__aiScorerShim.requestDyFlush();\n"
        "  }"
    )
    if old_dy not in body:
        raise RuntimeError("Missing installDouyinNetworkHook call site")
    body = body.replace(old_dy, new_dy, 1)

    old_ssr = "  function scanDouyinSsrData() {\n    if (!IS_DY) return;"
    new_ssr = (
        "  function scanDouyinSsrData() {\n"
        "    if (!IS_DY) return;\n"
        "    if (window.__aiScorerShim) window.__aiScorerShim.requestDyFlush();"
    )
    if old_ssr in body:
        body = body.replace(old_ssr, new_ssr, 1)

    # 7. Expose open-settings hook for toolbar popup button
    old_open = (
        "    const openDockMenu = () => {\n"
        "      clearTimeout(hoverCloseTimer);\n"
        "      dock.classList.add('open');\n"
        "      updatePanelLayout();\n"
        "    };"
    )
    new_open = (
        "    const syncDockFromStorage = () => {\n"
        "      const curEng = getEngine();\n"
        "      if (engSel.value !== curEng) engSel.value = curEng;\n"
        "      hostedLicInput.value = getLicenseKey();\n"
        "      gemKeyInput.value = getGeminiKey();\n"
        "      const oaiCfg = getOaiCfg();\n"
        "      urlInput.value = oaiCfg.baseUrl;\n"
        "      modInput.value = oaiCfg.model;\n"
        "      keyInput.value = oaiCfg.apiKey;\n"
        "      if (typeof langSel !== 'undefined' && langSel) langSel.value = GM_getValue(SK.lang, 'auto');\n"
        "      syncEngineUI();\n"
        "    };\n"
        "    window.__aiScorerOnStorageSync = (changes) => {\n"
        "      if (!changes) return;\n"
        "      const watchKeys = [SK.engine, SK.geminiKey, SK.oaiUrl, SK.oaiModel, SK.oaiKey, SK.licenseKey, SK.hostedUrl, SK.lang];\n"
        "      if (watchKeys.some((k) => Object.prototype.hasOwnProperty.call(changes, k))) {\n"
        "        syncDockFromStorage();\n"
        "      }\n"
        "      if (Object.prototype.hasOwnProperty.call(changes, SK.cache)) {\n"
        "        updateCacheCountUI();\n"
        "        refreshAllRenderedCards();\n"
        "      }\n"
        "    };\n"
        "    const openDockMenu = () => {\n"
        "      clearTimeout(hoverCloseTimer);\n"
        "      syncDockFromStorage();\n"
        "      dock.classList.add('open');\n"
        "      updatePanelLayout();\n"
        "    };\n"
        "    window.__aiScorerOpenSettings = () => {\n"
        "      openDockMenu();\n"
        "      panel.classList.add('open');\n"
        "      updatePanelLayout();\n"
        "    };"
    )
    if old_open not in body:
        raise RuntimeError("Missing openDockMenu in buildDock")
    body = body.replace(old_open, new_open, 1)

    out = EXT_DIR / "content.js"
    out.write_text(
        "// Auto-generated by scripts/sync-content.py (3-Tier Hosted Trial + Pro + BYOK)\n\n" + body,
        encoding="utf-8",
    )
    return out


def write_png(path: Path, width: int, height: int, rgba_bytes: bytes):
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride : (y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def _sd_rounded_box(px: float, py: float, bx: float, by: float, r: float) -> float:
    qx = abs(px) - bx + r
    qy = abs(py) - by + r
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def _sd_triangle(px: float, py: float, ax: float, ay: float, bx: float, by: float, cx: float, cy: float) -> float:
    e0x, e0y = bx - ax, by - ay
    e1x, e1y = cx - bx, cy - by
    e2x, e2y = ax - cx, ay - cy
    v0x, v0y = px - ax, py - ay
    v1x, v1y = px - bx, py - by
    v2x, v2y = px - cx, py - cy

    t0 = max(0.0, min(1.0, (v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y)))
    t1 = max(0.0, min(1.0, (v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y)))
    t2 = max(0.0, min(1.0, (v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y)))

    pq0x, pq0y = v0x - e0x * t0, v0y - e0y * t0
    pq1x, pq1y = v1x - e1x * t1, v1y - e1y * t1
    pq2x, pq2y = v2x - e2x * t2, v2y - e2y * t2

    s = 1.0 if (e0x * e2y - e0y * e2x) > 0 else -1.0
    d0 = pq0x * pq0x + pq0y * pq0y
    d1 = pq1x * pq1x + pq1y * pq1y
    d2 = pq2x * pq2x + pq2y * pq2y
    c0 = s * (v0x * e0y - v0y * e0x)
    c1 = s * (v1x * e1y - v1y * e1x)
    c2 = s * (v2x * e2y - v2y * e2x)

    d = min(d0, d1, d2)
    c = min(c0, c1, c2)
    return -math.sqrt(d) if c > 0.0 else math.sqrt(d)


def _sd_star5(px: float, py: float, r: float, rf: float = 0.48) -> float:
    py = -py
    k1x, k1y = 0.809016994375, -0.587785252292
    k2x, k2y = -k1x, k1y
    px = abs(px)
    t1 = 2.0 * max(k1x * px + k1y * py, 0.0)
    px -= t1 * k1x
    py -= t1 * k1y
    t2 = 2.0 * max(k2x * px + k2y * py, 0.0)
    px -= t2 * k2x
    py -= t2 * k2y
    px = abs(px)
    py -= r
    bax = rf * (-k1y)
    bay = rf * k1x - 1.0
    h = max(0.0, min(r, (px * bax + py * bay) / (bax * bax + bay * bay)))
    dx = px - bax * h
    dy = py - bay * h
    sign = -1.0 if (px * bay - py * bax) > 0.0 else 1.0
    return math.hypot(dx, dy) * sign


def _blend(dst_r, dst_g, dst_b, dst_a, src_r, src_g, src_b, src_a):
    out_a = src_a + dst_a * (1.0 - src_a)
    if out_a <= 1e-6:
        return 0.0, 0.0, 0.0, 0.0
    out_r = (src_r * src_a + dst_r * dst_a * (1.0 - src_a)) / out_a
    out_g = (src_g * src_a + dst_g * dst_a * (1.0 - src_a)) / out_a
    out_b = (src_b * src_a + dst_b * dst_a * (1.0 - src_a)) / out_a
    return out_r, out_g, out_b, out_a


def render_icon(size: int) -> bytes:
    """Crisp flat-vector AI Video Scorer icon: matte charcoal squircle + pure white play triangle + golden star + sky-cyan AI sparkle."""
    buf = bytearray(size * size * 4)
    aa = 0.65 / size  # razor-sharp sub-pixel anti-aliasing (zero blur)
    subs = (0.125, 0.375, 0.625, 0.875) if size <= 48 else (0.25, 0.75)
    inv_n = 1.0 / (len(subs) * len(subs))

    def cov(d: float) -> float:
        if d <= -aa:
            return 1.0
        if d >= aa:
            return 0.0
        t = (aa - d) / (2.0 * aa)
        return t * t * (3.0 - 2.0 * t)

    # Pure white geometric play triangle (center-left)
    p_ax, p_ay = -0.34, -0.34
    p_bx, p_by = -0.34, 0.44
    p_cx, p_cy = 0.32, 0.05
    p_rad = 0.075

    # Vibrant golden-amber 5-point rating star (top-right)
    st_x, st_y = 0.44, -0.36
    st_r = 0.30

    # Crisp sky-cyan 4-point AI sparkle (upper-middle right, beside star)
    sp_x, sp_y = -0.02, -0.58
    sp_r = 0.14

    for y in range(size):
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0.0
            for sy in subs:
                v = (y + sy) / size * 2.0 - 1.0
                for sx in subs:
                    u = (x + sx) / size * 2.0 - 1.0

                    # 1. Crisp matte charcoal-black (#12151C) squircle
                    d_bg = _sd_rounded_box(u, v, 0.92, 0.92, 0.42)
                    bg_a = cov(d_bg)
                    if bg_a <= 0.0:
                        continue

                    cr, cg, cb, ca = 18.0, 21.0, 28.0, bg_a

                    # 2. Pure white Play triangle
                    d_play = _sd_triangle(u, v, p_ax, p_ay, p_bx, p_by, p_cx, p_cy) - p_rad
                    play_a = cov(d_play) * bg_a
                    if play_a > 0.0:
                        cr, cg, cb, ca = _blend(cr, cg, cb, ca, 255.0, 255.0, 255.0, play_a)

                    # 3. Vibrant golden-amber (#FFB800) 5-point star
                    d_star = _sd_star5(u - st_x, v - st_y, st_r, 0.46) - 0.012
                    star_a = cov(d_star) * bg_a
                    if star_a > 0.0:
                        cr, cg, cb, ca = _blend(cr, cg, cb, ca, 255.0, 184.0, 0.0, star_a)

                    # 4. Sky-cyan (#38BDF8) 4-point AI sparkle
                    su = abs(u - sp_x) / sp_r
                    sv = abs(v - sp_y) / sp_r
                    d_spark = (su ** 0.56 + sv ** 0.56 - 1.0) * sp_r
                    spark_a = cov(d_spark) * bg_a
                    if spark_a > 0.0:
                        cr, cg, cb, ca = _blend(cr, cg, cb, ca, 56.0, 189.0, 248.0, spark_a)

                    r_acc += cr * ca
                    g_acc += cg * ca
                    b_acc += cb * ca
                    a_acc += ca

            idx = (y * size + x) * 4
            a_avg = a_acc * inv_n
            if a_avg > 1e-6:
                buf[idx] = int(min(255, round((r_acc * inv_n) / a_avg)))
                buf[idx + 1] = int(min(255, round((g_acc * inv_n) / a_avg)))
                buf[idx + 2] = int(min(255, round((b_acc * inv_n) / a_avg)))
                buf[idx + 3] = int(min(255, round(a_avg * 255.0)))
    return bytes(buf)


def build_icons():
    icons_dir = EXT_DIR / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)
    for sz in (16, 32, 48, 128):
        write_png(icons_dir / f"icon{sz}.png", sz, sz, render_icon(sz))


def main():
    if not USERSCRIPT.exists():
        print(f"ERROR: Missing {USERSCRIPT}", file=sys.stderr)
        sys.exit(1)
    src = USERSCRIPT.read_text(encoding="utf-8")
    c_path = write_content_js(src)
    build_icons()
    print(f"Synced content.js ({c_path.stat().st_size} bytes) with 3-tier Hosted Trial + Pro + BYOK support.")


if __name__ == "__main__":
    main()
