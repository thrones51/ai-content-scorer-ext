'use strict';

(function () {
  const storeCache = Object.create(null);
  const dyBuffer = [];
  const dyListeners = new Set();

  function dispatchDyItems(items) {
    if (!Array.isArray(items) || !items.length) return;
    if (dyListeners.size === 0) {
      for (const item of items) {
        if (dyBuffer.length >= 600) dyBuffer.shift();
        dyBuffer.push(item);
      }
      return;
    }
    dyListeners.forEach((cb) => {
      try {
        cb(items);
      } catch {
        // ignore listener errors
      }
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.__aiScorerDy !== true) return;
    if (msg.type === 'AWEME_BATCH' && Array.isArray(msg.items)) {
      dispatchDyItems(msg.items);
    }
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [k, change] of Object.entries(changes)) {
        if (Object.prototype.hasOwnProperty.call(change, 'newValue')) {
          storeCache[k] = change.newValue;
        } else {
          delete storeCache[k];
        }
      }
      if (typeof window.__aiScorerOnStorageSync === 'function') {
        try {
          window.__aiScorerOnStorageSync(changes);
        } catch {
          // ignore
        }
      }
    });
  }

  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg !== 'object') return false;
      if (msg.type === 'OPEN_DOCK_SETTINGS') {
        if (typeof window.__aiScorerOpenSettings === 'function') {
          window.__aiScorerOpenSettings();
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
        return false;
      }
      return false;
    });
  }

  function base64ToBlob(b64, mimeType) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType || 'image/jpeg' });
  }

  window.__aiScorerShim = {
    getValue(key, defaultValue) {
      return Object.prototype.hasOwnProperty.call(storeCache, key)
        ? storeCache[key]
        : defaultValue;
    },
    setValue(key, value) {
      storeCache[key] = value;
      try {
        chrome.storage.local.set({ [key]: value });
      } catch {
        // ignore storage errors on invalidated context
      }
    },
    addStyle(cssText) {
      const style = document.createElement('style');
      style.dataset.bdsStyle = '1';
      style.textContent = String(cssText || '');
      const target = document.head || document.documentElement;
      if (target) target.appendChild(style);
      return style;
    },
    xmlhttpRequest(opts) {
      const payload = {
        method: opts.method || 'GET',
        url: opts.url,
        headers: opts.headers || {},
        data: opts.data,
        responseType: opts.responseType || 'text',
        timeout: opts.timeout || 30000
      };
      chrome.runtime.sendMessage({ type: 'EXT_FETCH', payload }, (res) => {
        if (chrome.runtime.lastError || !res) {
          if (typeof opts.onerror === 'function') opts.onerror(new Error('Extension background unreachable'));
          return;
        }
        if (!res.ok) {
          if (res.timeout && typeof opts.ontimeout === 'function') {
            opts.ontimeout();
          } else if (typeof opts.onerror === 'function') {
            opts.onerror(new Error(res.error || 'Fetch failed'));
          }
          return;
        }
        if (typeof opts.onload === 'function') {
          if (payload.responseType === 'blob') {
            const blob = res.base64 ? base64ToBlob(res.base64, res.mimeType) : null;
            opts.onload({ status: res.status, response: blob });
          } else {
            opts.onload({ status: res.status, responseText: res.responseText || '' });
          }
        }
      });
    },
    onDyItems(cb) {
      if (typeof cb !== 'function') return;
      dyListeners.add(cb);
      if (dyBuffer.length) {
        const copy = dyBuffer.splice(0, dyBuffer.length);
        try {
          cb(copy);
        } catch {
          // ignore
        }
      }
    },
    requestDyFlush() {
      try {
        window.postMessage({ __aiScorerDy: true, type: 'REQUEST_FLUSH' }, window.location.origin);
      } catch {
        // ignore
      }
    }
  };

  window.__aiScorerReadyPromise = new Promise((resolve) => {
    try {
      chrome.storage.local.get(null, (items) => {
        if (items && typeof items === 'object') {
          Object.assign(storeCache, items);
        }
        resolve();
      });
    } catch {
      resolve();
    }
  });
})();
