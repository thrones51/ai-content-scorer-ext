'use strict';

const SK = {
  engine: 'bili_scorer_engine_v1',
  geminiKey: 'bili_decision_gemini_api_key',
  oaiUrl: 'bili_scorer_oai_base_url_v1',
  oaiKey: 'bili_scorer_oai_api_key_v1',
  oaiModel: 'bili_scorer_oai_model_v1',
  lang: 'bili_scorer_lang_v1',
  hostedUrl: 'bili_scorer_hosted_url_v1',
  licenseKey: 'bili_scorer_license_key_v1',
  installId: 'bili_scorer_install_id_v1'
};

// 部署 Cloudflare Worker 后将此处替换为你的 https://ai-content-scorer-proxy.<subdomain>.workers.dev
const DEFAULT_HOSTED_PROXY_URL = 'https://ai-content-scorer-proxy.your-subdomain.workers.dev';

const $ = (id) => document.getElementById(id);

let curLang = 'auto';

function isEn() {
  if (curLang === 'en') return true;
  if (curLang === 'zh') return false;
  const nav = String((navigator.languages && navigator.languages[0]) || navigator.language || '').toLowerCase();
  return !nav.startsWith('zh');
}

function L(zh, en) {
  return isEn() ? en : zh;
}

function getOrCreateInstallId(existing) {
  if (existing && typeof existing === 'string' && existing.length >= 8) return existing;
  const rand = (crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
  return rand;
}

function applyI18n() {
  const ver = (chrome.runtime?.getManifest?.()?.version) || '1.9.34';
  $('title').textContent = L('视频评分（AI打分）', 'Video Scorer (AI)');
  $('subtitle').textContent = L(`v${ver} · 免费试用 · 支持自有 Key`, `v${ver} · Free Trial · Own Key`);
  $('lblEngine').textContent = L('使用方式 / 引擎', 'Mode / Engine');
  $('engineSel').options[0].textContent = L('免费试用（30次/天）', 'Free Trial (30/day)');
  $('engineSel').options[1].textContent = L('Gemini API Key', 'Gemini API Key');
  $('engineSel').options[2].textContent = L('其他 API Key（DeepSeek / OpenAI 等）', 'Other API Key (DeepSeek / OpenAI)');
  $('lblLicense').textContent = L('Pro 订阅即将上线（已有激活码可在此填入）', 'Pro Subscription Coming Soon (Have a key?)');
  $('saveHostedBtn').textContent = L('保存', 'Save');
  $('hostedTip').textContent = L(
    '如显示「重试」，可切换「Gemini API Key」申请免费额度，或填入自己的 API Key（如 DeepSeek API）。',
    'If Retry appears, switch to Gemini API Key (free tier) or enter your own API Key (e.g. DeepSeek).'
  );
  $('geminiKeyLink').textContent = L('申请免费 Key ↗', 'Get Free Key ↗');
  $('saveGeminiBtn').textContent = L('保存', 'Save');
  $('lblBaseUrl').textContent = L('Base URL', 'Base URL');
  $('lblModel').textContent = L('模型名', 'Model');
  $('oaiKeyLink').textContent = L('DeepSeek Key ↗', 'DeepSeek Key ↗');
  $('saveOaiBtn').textContent = L('保存', 'Save');
  $('openDockBtn').textContent = L('⚙️ 打开当前页完整设置', '⚙️ Open In-Page Settings');
  const pLinks = document.querySelectorAll('#platformLinks a');
  if (pLinks[0]) pLinks[0].textContent = L('B站', 'Bilibili');
  if (pLinks[2]) pLinks[2].textContent = L('小红书', 'RedNote');
  if (pLinks[3]) pLinks[3].textContent = L('抖音', 'Douyin');
}

function showStatus(msg, isWarn = false) {
  const el = $('statusMsg');
  el.textContent = msg;
  el.classList.toggle('warn', isWarn);
}

function syncEnginePanes() {
  const mode = $('engineSel').value;
  $('hostedPane').classList.toggle('hidden', mode !== 'hosted_trial');
  $('geminiPane').classList.toggle('hidden', mode !== 'gemini_decisions');
  $('oaiPane').classList.toggle('hidden', mode !== 'openai_compat');
}

async function ensureOriginPermission(baseUrl) {
  try {
    const u = new URL(baseUrl);
    const originPattern = `${u.origin}/*`;
    if (chrome.permissions?.contains) {
      const has = await chrome.permissions.contains({ origins: [originPattern] });
      if (!has && chrome.permissions?.request) {
        await chrome.permissions.request({ origins: [originPattern] });
      }
    }
  } catch {
    // ignore invalid or unsupported URL
  }
}

async function refreshHostedQuota(proxyUrl, installId, licenseKey) {
  const badge = $('quotaBadge');
  if (!proxyUrl) {
    badge.textContent = L(
      '云端试用地址待部署；现可先用「自填 Gemini Key」或「DeepSeek Key」立即体验。',
      'Cloud trial proxy pending deploy; switch to BYOK (Gemini / DeepSeek) to score now.'
    );
    return;
  }
  try {
    const res = await fetch(`${proxyUrl.replace(/\/+$/, '')}/v1/quota`, {
      headers: {
        'X-Install-Id': installId,
        ...(licenseKey ? { 'X-License-Key': licenseKey } : {})
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const q = await res.json();
    const proPrefix = q.tier === 'pro' ? 'Pro · ' : '';
    badge.textContent = L(
      `${proPrefix}今日剩余 ${q.remaining} / ${q.limit} 次（缓存命中不消耗额度）`,
      `${proPrefix}${q.remaining} / ${q.limit} left today (cache hits free)`
    );
  } catch {
    badge.textContent = L(
      '无法连接云端试用（国内直连请改用自填 API Key）',
      'Cloud trial unreachable — switch to your own API key.'
    );
  }
}

async function init() {
  const data = await chrome.storage.local.get(Object.values(SK));
  curLang = data[SK.lang] || 'auto';
  const installId = getOrCreateInstallId(data[SK.installId]);
  if (!data[SK.installId]) {
    await chrome.storage.local.set({ [SK.installId]: installId });
  }

  const proxyUrl = (data[SK.hostedUrl] || DEFAULT_HOSTED_PROXY_URL || '').trim();
  const hasGeminiKey = Boolean((data[SK.geminiKey] || '').trim());
  const defaultEngine = data[SK.engine] || (proxyUrl && !hasGeminiKey ? 'hosted_trial' : 'gemini_decisions');

  $('langSel').value = curLang;
  $('engineSel').value = ['hosted_trial', 'gemini_decisions', 'openai_compat'].includes(defaultEngine)
    ? defaultEngine
    : 'gemini_decisions';
  $('licenseKey').value = data[SK.licenseKey] || '';
  $('geminiKey').value = data[SK.geminiKey] || '';
  $('oaiUrl').value = data[SK.oaiUrl] || 'https://api.deepseek.com/v1';
  $('oaiModel').value = data[SK.oaiModel] || 'deepseek-flash';
  $('oaiKey').value = data[SK.oaiKey] || '';

  applyI18n();
  syncEnginePanes();
  if ($('engineSel').value === 'hosted_trial') {
    refreshHostedQuota(proxyUrl, installId, $('licenseKey').value.trim());
  }

  const mode = $('engineSel').value;
  if (mode === 'hosted_trial') {
    showStatus(proxyUrl ? L('✓ 已启用云端免 Key 模式', '✓ Cloud no-key mode active') : L('待填入云端代理地址或切换自填 Key', 'Deploy proxy or switch to BYOK'), !proxyUrl);
  } else if (mode === 'gemini_decisions') {
    showStatus(hasGeminiKey ? L('✓ 已配置 Gemini Key，打开站点即可评分', '✓ Ready on supported sites') : L('请先填入 Gemini 免费 API Key', 'Enter your free Gemini API Key'), !hasGeminiKey);
  } else {
    const ok = Boolean($('oaiUrl').value.trim() && $('oaiModel').value.trim());
    showStatus(ok ? L('✓ 已配置兼容接口，打开站点即可评分', '✓ Ready on supported sites') : L('请填写 Base URL 和模型名', 'Enter Base URL & Model'), !ok);
  }
}

$('langSel').addEventListener('change', async () => {
  curLang = $('langSel').value;
  await chrome.storage.local.set({ [SK.lang]: curLang });
  applyI18n();
});

$('engineSel').addEventListener('change', async () => {
  const mode = $('engineSel').value;
  await chrome.storage.local.set({ [SK.engine]: mode });
  syncEnginePanes();
  showStatus(L('✓ 使用方式已切换', '✓ Mode switched'));
  if (mode === 'hosted_trial') {
    const data = await chrome.storage.local.get([SK.hostedUrl, SK.installId, SK.licenseKey]);
    refreshHostedQuota((data[SK.hostedUrl] || DEFAULT_HOSTED_PROXY_URL || '').trim(), data[SK.installId], (data[SK.licenseKey] || '').trim());
  }
});

$('saveHostedBtn').addEventListener('click', async () => {
  const lic = $('licenseKey').value.trim();
  await chrome.storage.local.set({ [SK.licenseKey]: lic });
  showStatus(lic ? L('✓ Pro 激活码已保存', '✓ Pro license saved') : L('已切回免费试用额度', 'Using free trial quota'));
  const data = await chrome.storage.local.get([SK.hostedUrl, SK.installId]);
  refreshHostedQuota((data[SK.hostedUrl] || DEFAULT_HOSTED_PROXY_URL || '').trim(), data[SK.installId], lic);
});

$('saveGeminiBtn').addEventListener('click', async () => {
  const k = $('geminiKey').value.trim();
  await chrome.storage.local.set({ [SK.geminiKey]: k });
  showStatus(k ? L('✓ Gemini Key 已保存', '✓ Gemini Key saved') : L('已清空 Gemini Key', 'Gemini Key cleared'), !k);
});

$('saveOaiBtn').addEventListener('click', async () => {
  const baseUrl = $('oaiUrl').value.trim();
  const model = $('oaiModel').value.trim();
  const apiKey = $('oaiKey').value.trim();
  await chrome.storage.local.set({
    [SK.oaiUrl]: baseUrl,
    [SK.oaiModel]: model,
    [SK.oaiKey]: apiKey
  });
  if (baseUrl) await ensureOriginPermission(baseUrl);
  showStatus(L('✓ OpenAI 兼容配置已保存', '✓ OpenAI-compatible config saved'));
});

$('openDockBtn').addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      showStatus(L('请先打开 B站 / YouTube / 小红书 / 抖音页面', 'Open Bilibili / YouTube / RedNote / Douyin first'), true);
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'OPEN_DOCK_SETTINGS' }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        showStatus(L('当前标签页不是支持的视频/图文站点，或请刷新页面', 'Current tab is not a supported site (or refresh page)'), true);
      } else {
        window.close();
      }
    });
  } catch {
    showStatus(L('无法连接到当前标签页', 'Could not reach active tab'), true);
  }
});

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const watchKeys = [SK.engine, SK.geminiKey, SK.oaiUrl, SK.oaiModel, SK.oaiKey, SK.licenseKey, SK.hostedUrl, SK.lang];
    if (watchKeys.some((k) => Object.prototype.hasOwnProperty.call(changes, k))) {
      init();
    }
  });
}

init();
