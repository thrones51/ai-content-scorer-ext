'use strict';

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

async function handleExtFetch(req) {
  const url = String(req.url || '');
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: 'Unsupported URL protocol' };
  }

  const controller = new AbortController();
  const timeoutMs = Number(req.timeout) > 0 ? Number(req.timeout) : 30000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = {};
    if (req.headers && typeof req.headers === 'object') {
      for (const [k, v] of Object.entries(req.headers)) {
        if (!/^referer$/i.test(k) && v !== undefined && v !== null) {
          headers[k] = String(v);
        }
      }
    }

    const fetchOpts = {
      method: req.method || 'GET',
      headers,
      signal: controller.signal,
      credentials: 'omit'
    };
    if (req.data !== undefined && req.data !== null && fetchOpts.method !== 'GET' && fetchOpts.method !== 'HEAD') {
      fetchOpts.body = req.data;
    }

    const res = await fetch(url, fetchOpts);
    clearTimeout(timer);

    if (req.responseType === 'blob') {
      if (!res.ok) {
        return { ok: true, status: res.status, base64: '', mimeType: '' };
      }
      const buf = await res.arrayBuffer();
      const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      return {
        ok: true,
        status: res.status,
        base64: arrayBufferToBase64(buf),
        mimeType
      };
    }

    const responseText = await res.text();
    return {
      ok: true,
      status: res.status,
      responseText
    };
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      return { ok: false, timeout: true, error: 'Request timed out' };
    }
    return {
      ok: false,
      error: (err && err.message) ? err.message : 'Network fetch failed'
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;
  if (message.type === 'EXT_FETCH') {
    handleExtFetch(message.payload || {}).then(sendResponse);
    return true;
  }
  return false;
});
