'use strict';

(function () {
  if (window.__aiScorerDyHookInstalled) return;
  window.__aiScorerDyHookInstalled = true;

  const MAX_CACHE = 600;
  const capturedMap = new Map();
  const DY_API_URL_RE = /\/aweme\/|\/web\/general\/search|\/web\/search\/|\/channel\/feed|\/tab\/feed|\/module\/feed|\/discover\/|\/jingxuan|\/mix\/aweme/i;
  const DY_SKIP_URL_RE = /\.(?:js|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|mp4|m4s|m3u8|ts)(?:\?|$)|\/log\/|\/monitor|mcs\.snssdk|mon\.zijieapi/i;

  function pickFirstHttpUrl(list) {
    if (!Array.isArray(list)) return '';
    for (const u of list) {
      if (typeof u === 'string' && /^https?:\/\//i.test(u)) return u;
      if (typeof u === 'string' && u.startsWith('//')) return 'https:' + u;
    }
    return '';
  }

  function extractDyAnchors(aw) {
    const labels = [];
    let hasCommerce = false;
    const rawList = [];
    if (aw && aw.anchor_info && typeof aw.anchor_info === 'object') {
      if (Array.isArray(aw.anchor_info)) rawList.push(...aw.anchor_info);
      else rawList.push(aw.anchor_info);
    }
    if (aw && Array.isArray(aw.anchors)) rawList.push(...aw.anchors);

    const commerceWordRe = /购物|商品|小黄车|好物|团购|优惠券|代金券|下单|同款|精选联盟|旗舰店|官方店|预约|小程序|广告|推广|种草|购票|买/i;
    for (const a of rawList) {
      if (!a || typeof a !== 'object') continue;
      const tag = String(a.title_tag || a.tag || '').trim();
      const title = String(a.title || a.name || a.content || '').trim();
      const typeNum = Number(a.type ?? a.anchor_type ?? -1);
      const extraStr = typeof a.extra === 'string' ? a.extra : '';
      const combined = [tag, title].filter(Boolean).join('·').slice(0, 48);
      if (combined && !labels.includes(combined)) labels.push(combined);
      if (
        [3, 15, 33, 35, 13002, 13010, 13014, 13015].includes(typeNum) ||
        commerceWordRe.test(tag + ' ' + title) ||
        /product_id|promotion_id|goods_id|groupon|shop_id/i.test(extraStr)
      ) {
        hasCommerce = true;
      }
    }
    if ((aw && aw.product_info) || (aw && Array.isArray(aw.promotions) && aw.promotions.length > 0)) {
      hasCommerce = true;
      if (!labels.length) labels.push('商品挂车');
    }
    return { anchors: labels.slice(0, 4), hasCommerce };
  }

  function normalizeDyAweme(aw) {
    if (!aw || typeof aw !== 'object') return null;
    const id = String(aw.aweme_id || aw.awemeId || '').trim();
    if (!/^\d{15,22}$/.test(id)) return null;

    const desc = String(aw.desc || aw.preview_title || aw.caption || '').replace(/\s+/g, ' ').trim();
    const author = String(aw.author?.nickname || aw.authorInfo?.nickname || '').trim();
    const authorSignature = String(aw.author?.signature || aw.authorInfo?.signature || '').replace(/\s+/g, ' ').trim().slice(0, 160);

    const rawDur = Number(aw.duration || aw.video?.duration || 0);
    const durationSec = rawDur > 0 ? (rawDur > 1000 ? Math.round(rawDur / 1000) : Math.round(rawDur)) : 0;

    const st = aw.statistics || aw.stats || {};
    const stat = {
      view: 0,
      like: Number(st.digg_count ?? st.diggCount ?? 0) || 0,
      coin: 0,
      favorite: Number(st.collect_count ?? st.collectCount ?? 0) || 0,
      comment: Number(st.comment_count ?? st.commentCount ?? 0) || 0,
      share: Number(st.share_count ?? st.shareCount ?? 0) || 0
    };

    const isAds = Boolean(aw.is_ads || aw.isAds || aw.ad_info || aw.raw_ad_data || aw.ad_source);
    const { anchors, hasCommerce } = extractDyAnchors(aw);

    const tags = [];
    if (Array.isArray(aw.text_extra)) {
      for (const te of aw.text_extra) {
        const hn = String(te?.hashtag_name || te?.hashtagName || '').trim();
        if (hn && !tags.includes(hn)) tags.push(hn);
      }
    }
    const hashMatches = desc.matchAll(/#([^\s#@]{1,24})/g);
    for (const m of hashMatches) {
      if (m[1] && !tags.includes(m[1])) tags.push(m[1]);
    }

    const spriteUrls = [];
    const thumbs = aw.video?.big_thumbs || aw.video?.bigThumbs;
    if (Array.isArray(thumbs)) {
      for (const bt of thumbs) {
        if (!bt || typeof bt !== 'object') continue;
        if (Array.isArray(bt.img_urls)) {
          for (const u of bt.img_urls) {
            if (typeof u === 'string' && u) {
              const norm = u.startsWith('//') ? 'https:' + u : u;
              if (/^https?:\/\//i.test(norm) && !spriteUrls.includes(norm)) spriteUrls.push(norm);
            }
          }
        }
        const single = bt.img_url || bt.imgUrl || '';
        if (typeof single === 'string' && single) {
          const norm = single.startsWith('//') ? 'https:' + single : single;
          if (/^https?:\/\//i.test(norm) && !spriteUrls.includes(norm)) spriteUrls.push(norm);
        }
      }
    }

    const coverUrls = [];
    const coverSources = [
      aw.video?.cover?.url_list || aw.video?.cover?.urlList,
      aw.video?.origin_cover?.url_list || aw.video?.originCover?.urlList,
      aw.video?.dynamic_cover?.url_list || aw.video?.dynamicCover?.urlList,
      aw.video?.cover_original_scale?.url_list
    ];
    for (const src of coverSources) {
      const u = pickFirstHttpUrl(src);
      if (u && !coverUrls.includes(u)) coverUrls.push(u);
    }

    const imageUrls = [];
    if (Array.isArray(aw.images) && aw.images.length) {
      for (const im of aw.images.slice(0, 3)) {
        const u = pickFirstHttpUrl(im?.url_list || im?.urlList || im?.download_url_list);
        if (u && !imageUrls.includes(u)) imageUrls.push(u);
      }
    }
    const isImagePost = Boolean(aw.aweme_type === 68 || imageUrls.length > 0);
    if (!coverUrls.length && imageUrls.length) coverUrls.push(imageUrls[0]);

    const prev = capturedMap.get(id);
    const merged = {
      id,
      desc: desc || prev?.desc || '',
      author: author || prev?.author || '',
      authorSignature: authorSignature || prev?.authorSignature || '',
      durationSec: durationSec || prev?.durationSec || 0,
      stat: {
        view: 0,
        like: Math.max(stat.like, prev?.stat?.like || 0),
        coin: 0,
        favorite: Math.max(stat.favorite, prev?.stat?.favorite || 0),
        comment: Math.max(stat.comment, prev?.stat?.comment || 0),
        share: Math.max(stat.share, prev?.stat?.share || 0)
      },
      isAds: isAds || Boolean(prev?.isAds),
      anchors: anchors.length ? anchors : (prev?.anchors || []),
      hasCommerce: hasCommerce || Boolean(prev?.hasCommerce),
      tags: tags.length ? tags.slice(0, 12) : (prev?.tags || []),
      spriteUrls: spriteUrls.length ? spriteUrls : (prev?.spriteUrls || []),
      coverUrls: coverUrls.length ? coverUrls : (prev?.coverUrls || []),
      imageUrls: imageUrls.length ? imageUrls : (prev?.imageUrls || []),
      isImagePost: isImagePost || Boolean(prev?.isImagePost),
      ts: Date.now()
    };

    if (capturedMap.size >= MAX_CACHE && !capturedMap.has(id)) {
      const firstKey = capturedMap.keys().next().value;
      if (firstKey) capturedMap.delete(firstKey);
    }
    capturedMap.set(id, merged);
    return merged;
  }

  function postBatch(items) {
    if (!items || !items.length) return;
    try {
      window.postMessage({ __aiScorerDy: true, type: 'AWEME_BATCH', items }, window.location.origin);
    } catch {
      // ignore
    }
  }

  function ingestPayload(root) {
    if (!root || typeof root !== 'object') return;
    const seen = new WeakSet();
    const collected = [];

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 7) return;
      if (seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) walk(node[i], depth + 1);
        return;
      }
      if ((node.aweme_id || node.awemeId) && (node.desc !== undefined || node.video || node.author || node.statistics || node.stats)) {
        const m = normalizeDyAweme(node);
        if (m) collected.push(m);
        return;
      }
      const priorityKeys = ['aweme_list', 'aweme_detail', 'aweme_info', 'awemeInfo', 'awemeList', 'data', 'cards', 'items', 'item_list', 'list', 'aweme', 'sub_card_list'];
      let matchedPriority = false;
      for (const k of priorityKeys) {
        if (node[k] && typeof node[k] === 'object') {
          matchedPriority = true;
          walk(node[k], depth + 1);
        }
      }
      if (!matchedPriority && depth < 4) {
        const keys = Object.keys(node);
        for (let i = 0; i < Math.min(keys.length, 30); i++) {
          const val = node[keys[i]];
          if (val && typeof val === 'object') walk(val, depth + 1);
        }
      }
    }

    try {
      walk(root, 0);
    } catch {
      // ignore
    }
    if (collected.length) postBatch(collected);
  }

  function findAwemeIdFromFiber(el, maxSteps) {
    if (!el || typeof el !== 'object') return null;
    try {
      const keys = Object.keys(el);
      const fiberKey = keys.find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) || keys.find((k) => k.startsWith('__reactProps$'));
      if (!fiberKey) return null;
      let cur = el[fiberKey];
      for (let step = 0; step < (maxSteps || 20) && cur; step++) {
        const props = cur.memoizedProps || cur.pendingProps || cur;
        if (props && typeof props === 'object') {
          const cands = [props.awemeInfo, props.aweme, props.item, props.videoInfo, props.cardData, props.awemeDetail, props.data?.aweme_info, props.data?.awemeInfo, props.data?.aweme, props.data];
          for (const c of cands) {
            if (c && typeof c === 'object' && (c.aweme_id || c.awemeId)) {
              const m = normalizeDyAweme(c);
              if (m) return { id: m.id, item: m };
            }
          }
          const rawId = String(props.awemeId || props.aweme_id || props.itemId || '').trim();
          if (/^\d{15,22}$/.test(rawId)) return { id: rawId, item: null };
        }
        cur = cur.return || null;
      }
    } catch {
      // ignore
    }
    return null;
  }

  function tagActiveFeedNodes() {
    try {
      const collected = [];
      const nodes = document.querySelectorAll(
        '[data-e2e="feed-active-video"], [data-e2e="video-desc"], [data-e2e="video-info-title"], [data-e2e="feed-video-nickname"], [data-e2e="video-author-name"], [data-e2e="video-play-area"]'
      );
      nodes.forEach((el) => {
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return;
        const r = el.getBoundingClientRect();
        if (r.width <= 10 || r.height <= 10 || r.bottom <= 0 || r.top >= window.innerHeight) return;
        const hit = findAwemeIdFromFiber(el, 26);
        if (!hit || !hit.id) return;
        if (el.getAttribute('data-bds-aweme-id') !== hit.id) {
          el.setAttribute('data-bds-aweme-id', hit.id);
        }
        const activeSlide = el.closest('[data-e2e="feed-active-video"]');
        if (activeSlide && activeSlide.getAttribute('data-bds-aweme-id') !== hit.id) {
          activeSlide.setAttribute('data-bds-aweme-id', hit.id);
        }
        if (hit.item) collected.push(hit.item);
      });
      if (collected.length) postBatch(collected);
    } catch {
      // ignore
    }
  }

  function scanGlobalsAndFibers() {
    try {
      const candidates = [window._ROUTER_DATA, window.__INITIAL_STATE__, window.__NEXT_DATA__];
      for (const obj of candidates) {
        if (obj && typeof obj === 'object') ingestPayload(obj);
      }
    } catch {
      // ignore
    }
    try {
      const collected = [];
      document.querySelectorAll('.waterfall-videoCardContainer, .jingxuanVideo, [data-e2e="scroll-list"] > li, [data-e2e="scroll-list"] > div').forEach((el) => {
        const hit = findAwemeIdFromFiber(el, 16);
        if (hit && hit.id) {
          if (el.getAttribute('data-bds-aweme-id') !== hit.id) {
            el.setAttribute('data-bds-aweme-id', hit.id);
          }
          if (hit.item) collected.push(hit.item);
        }
      });
      if (collected.length) postBatch(collected);
    } catch {
      // ignore
    }
    tagActiveFeedNodes();
  }

  const shouldInspectUrl = (u) => {
    const s = String(u || '');
    if (!s || DY_SKIP_URL_RE.test(s)) return false;
    return DY_API_URL_RE.test(s);
  };

  try {
    const origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (...args) {
        const req = args[0];
        const url = typeof req === 'string' ? req : (req && typeof req.url === 'string' ? req.url : '');
        const p = origFetch.apply(this, args);
        if (shouldInspectUrl(url)) {
          p.then((res) => {
            if (!res || !res.ok) return;
            try {
              res.clone().json().then(ingestPayload).catch(() => {});
            } catch {
              // ignore
            }
          }).catch(() => {});
        }
        return p;
      };
    }
  } catch {
    // ignore
  }

  try {
    const XHR = window.XMLHttpRequest;
    if (XHR && XHR.prototype) {
      const origOpen = XHR.prototype.open;
      const origSend = XHR.prototype.send;
      XHR.prototype.open = function (method, url, ...rest) {
        try {
          this._bdsUrl = String(url || '');
        } catch {}
        return origOpen.call(this, method, url, ...rest);
      };
      XHR.prototype.send = function (...args) {
        try {
          if (shouldInspectUrl(this._bdsUrl)) {
            this.addEventListener('load', function () {
              try {
                if (this.status < 200 || this.status >= 300) return;
                if (this.responseType === 'json' && this.response) {
                  ingestPayload(this.response);
                } else if ((!this.responseType || this.responseType === 'text') && this.responseText) {
                  const txt = this.responseText.trim();
                  if (txt.startsWith('{') || txt.startsWith('[')) {
                    ingestPayload(JSON.parse(txt));
                  }
                }
              } catch {
                // ignore
              }
            });
          }
        } catch {}
        return origSend.apply(this, args);
      };
    }
  } catch {
    // ignore
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.__aiScorerDy !== true) return;
    if (msg.type === 'REQUEST_FLUSH') {
      scanGlobalsAndFibers();
      if (capturedMap.size) {
        postBatch(Array.from(capturedMap.values()));
      }
    } else if (msg.type === 'SCAN_ACTIVE_FEED') {
      tagActiveFeedNodes();
    }
  });

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => setTimeout(scanGlobalsAndFibers, 200), { once: true });
  } else {
    setTimeout(scanGlobalsAndFibers, 200);
  }
})();
