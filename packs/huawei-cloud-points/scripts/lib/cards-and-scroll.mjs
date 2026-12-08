// 滚动、卡片和明细读取；浏览器能力由调用方传入。
const probeCards = (() => {
  const DAILY = [
    '每日签到',
    '体验 AI DevSpace',
    '每日浏览一个鸿蒙案例',
    'Star一个鸿蒙案例代码仓',
    '体验AI云原生实践案例',
  ];

  const WEEKLY = [
    '每周Star一个Agent开发实践中心代码仓',
    '每周给Agent开发实践中心代码仓提 Issue',
    '每周实践一次鸿蒙案例',
    '给AI云原生开发实践中心提 Issue',
  ];

  const normalizeTitle = (title) => String(title || '').replace(/\s+/g, '').toLowerCase();

  const findCardMeta = (cardMap, targetTitle) => {
    if (!cardMap || typeof cardMap !== 'object') return '';
    if (Object.hasOwn(cardMap, targetTitle)) return String(cardMap[targetTitle] || '');
    const targetNorm = normalizeTitle(targetTitle);
    for (const [k, v] of Object.entries(cardMap)) {
      if (normalizeTitle(k) === targetNorm) return String(v || '');
    }
    return '';
  };

  const isCardDone = (meta) => {
    const m = String(meta || '').match(/已完成\s*(\d+)\s*\/\s*(\d+)/);
    if (!m) return false;
    const done = Number(m[1]);
    const total = Number(m[2]);
    return total > 0 && done >= total;
  };

  const sampleHeavyTailWaitMs = (rng = Math.random) => {
    const u = rng();
    if (u < 0.85) {
      return Math.round(1200 + rng() * 1800);
    }
    return Math.round(4500 + rng() * 4000);
  };

  const humanWait = async (page, skipWait, rng = Math.random) => {
    const ms = sampleHeavyTailWaitMs(rng);
    if (skipWait) return ms;
    if (page && typeof page.waitForTimeout === 'function') {
      await page.waitForTimeout(ms);
    }
    return ms;
  };

  const computeClickPoint = (rect, rng = Math.random) => {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const dx = (rng() < 0.5 ? -1 : 1) * (3 + rng() * 3);
    const dy = (rng() < 0.5 ? -1 : 1) * (3 + rng() * 3);
    const minX = rect.x + 1;
    const maxX = rect.x + rect.width - 1;
    const minY = rect.y + 1;
    const maxY = rect.y + rect.height - 1;
    const rawX = Math.min(maxX, Math.max(minX, cx + dx));
    const rawY = Math.min(maxY, Math.max(minY, cy + dy));
    const x = Math.round(rawX * 10) / 10;
    const y = Math.round(rawY * 10) / 10;
    return {
      x,
      y,
      dx: Math.round((x - cx) * 10) / 10,
      dy: Math.round((y - cy) * 10) / 10,
    };
  };

  // 以下函数会通过 page.evaluate 序列化进浏览器上下文执行，必须保持自包含（不引用外部闭包）
  const extractInPage = (accountId) => {
    const txt = (document.body && document.body.innerText) || '';
    const pageUrl = String(location.href || '');
    const cards = {};
    for (const c of document.querySelectorAll('.task-card')) {
      const title = (c.querySelector('.card-title')?.textContent || '').trim();
      if (!title) continue;
      const meta = (c.querySelector('.card-meta')?.textContent || '').trim().replace(/\s+/g, ' ');
      cards[title] = meta;
    }

    let points = null;
    const labelMatch = txt.match(/(?:我的积分|可用积分|当前积分)\s*[:：]?\s*(\d{1,7})(?!\s*[\/／])/);
    const detailMatch = txt.match(/(?:^|[^\d+\-＋－])(\d{1,7})\s*积分\s*[\r\n\s]*积分明细/);
    if (labelMatch) {
      points = labelMatch[1];
    } else if (detailMatch) {
      points = detailMatch[1];
    } else {
      for (const line of txt.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || /[+＋]|奖励|可得|获得|任务|已完成|去完成/.test(trimmed)) continue;
        const m = trimmed.match(/(?:^|[^\d+\-＋－])(\d{1,7})\s*积分(?!\s*(?:奖励|[\/／]))/);
        if (m) {
          points = m[1];
          break;
        }
      }
    }

    const hasOfflinePage = /^chrome-error:\/\//i.test(pageUrl)
      || /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|DNS_PROBE_FINISHED|未连接到互联网|无法访问此网站|无法访问此页面/i.test(txt);
    const hasAuthRedirect = /auth\.huaweicloud\.com/i.test(pageUrl);
    const hasLoginPrompt = /登录\/注册查看您的积分|请先登录|立即登录|账号登录|华为账号登录|密码登录|扫码登录/.test(txt)
      || hasAuthRedirect;
    const hasTaskUi = txt.includes('每日签到') || Object.keys(cards).length > 0;
    const signed = /已签到/.test(txt);
    const hasCompletedCard = Object.values(cards).some((v) => /已完成\s*[1-9]\d*\s*\/\s*\d+/.test(v));
    const hasAccountMatch = Boolean(accountId && txt.includes(accountId));
    const hasBusinessState = hasAccountMatch || points !== null || signed || hasCompletedCard;

    const loggedIn = !hasOfflinePage && !hasAuthRedirect && hasBusinessState;

    return {
      loggedIn,
      points,
      signed,
      cards,
      pageUrl,
      hasOfflinePage,
      hasLoginPrompt,
      hasTaskUi,
      hasBusinessState,
    };
  };

  const findVisibleElementRectInPage = ({ targetText, selector }) => {
    const vw = window.innerWidth || document.documentElement?.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement?.clientHeight || 800;
    const nodes = [...document.querySelectorAll(selector || '*')];
    let best = null;
    let bestArea = Infinity;
    for (const el of nodes) {
      const txt = (el.innerText || el.textContent || '').trim();
      if (txt !== targetText) continue;
      if (el.hidden === true) continue;
      if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') continue;
      const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null;
      if (style) {
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') continue;
        if (parseFloat(style.opacity || '1') <= 0) continue;
        if (style.pointerEvents === 'none') continue;
      }
      if (typeof el.getBoundingClientRect !== 'function') continue;
      const r = el.getBoundingClientRect();
      if (!r || r.width <= 10 || r.height <= 10) continue;
      const visLeft = Math.max(0, r.left);
      const visTop = Math.max(0, r.top);
      const visRight = Math.min(vw, r.right);
      const visBottom = Math.min(vh, r.bottom);
      const visW = visRight - visLeft;
      const visH = visBottom - visTop;
      if (visW <= 10 || visH <= 10) continue;
      const area = visW * visH;
      if (area < bestArea) {
        bestArea = area;
        best = { x: visLeft, y: visTop, width: visW, height: visH };
      }
    }
    return best;
  };

  const clickMatchedVisibleElementInPage = ({ targetText, selector }) => {
    const vw = window.innerWidth || document.documentElement?.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement?.clientHeight || 800;
    const nodes = [...document.querySelectorAll(selector || '*')];
    let bestEl = null;
    let bestArea = Infinity;
    for (const el of nodes) {
      const txt = (el.innerText || el.textContent || '').trim();
      if (txt !== targetText) continue;
      if (el.hidden === true) continue;
      if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') continue;
      const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(el) : null;
      if (style) {
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') continue;
        if (parseFloat(style.opacity || '1') <= 0) continue;
        if (style.pointerEvents === 'none') continue;
      }
      if (typeof el.getBoundingClientRect !== 'function') continue;
      const r = el.getBoundingClientRect();
      if (!r || r.width <= 10 || r.height <= 10) continue;
      const visW = Math.min(vw, r.right) - Math.max(0, r.left);
      const visH = Math.min(vh, r.bottom) - Math.max(0, r.top);
      if (visW <= 10 || visH <= 10) continue;
      const area = visW * visH;
      if (area < bestArea) {
        bestArea = area;
        bestEl = el;
      }
    }
    if (!bestEl) return false;
    if (typeof bestEl.click === 'function') bestEl.click();
    return true;
  };

  // 不改变已有入页查找函数：先锁定同一可见节点，再滚动并重测位置。
  const scrollSelectedElementInPage = ({ targetText, selector, rect }) => {
    const getVisibleRect = (el) => {
      const vw = window.innerWidth || document.documentElement?.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement?.clientHeight || 800;
      const r = el.getBoundingClientRect();
      const x = Math.max(0, r.left);
      const y = Math.max(0, r.top);
      const width = Math.min(vw, r.right) - x;
      const height = Math.min(vh, r.bottom) - y;
      return width > 10 && height > 10 ? { x, y, width, height } : null;
    };
    for (const el of document.querySelectorAll(selector || '*')) {
      if ((el.innerText || el.textContent || '').trim() !== targetText) continue;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility)
          || parseFloat(style.opacity || '1') <= 0 || style.pointerEvents === 'none') continue;
      const current = getVisibleRect(el);
      if (!current || !Object.keys(rect).every((key) => current[key] === rect[key])) continue;
      if (typeof el.scrollIntoView !== 'function') return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      return getVisibleRect(el);
    }
    return null;
  };

  const clickVisibleByText = async (page, targetText, selector) => {
    const target = { targetText, selector };
    const rect = await page.evaluate(findVisibleElementRectInPage, target);
    if (!rect) return false;
    const scrolled = await page.evaluate(scrollSelectedElementInPage, { ...target, rect });
    if (!scrolled) return false;
    const visible = await page.evaluate(findVisibleElementRectInPage, target);
    if (!visible || !Object.keys(scrolled).every((key) => visible[key] === scrolled[key])) return false;
    if (page.mouse && typeof page.mouse.click === 'function') {
      const pt = computeClickPoint(visible);
      await page.mouse.click(pt.x, pt.y);
      return true;
    }
    return Boolean(await page.evaluate(clickMatchedVisibleElementInPage, target));
  };

  const readCards = async (locked, { accountId, waitForProbe, sanitizeText, wrapUntrustedSource }) => {
    const p = locked.page;
    let current = locked.current;
    const allTracked = [...DAILY, ...WEEKLY];
    const missingAnyCard = allTracked.some((n) => !findCardMeta(current.cards, n));
    if (missingAnyCard) {
      const expanded = await clickVisibleByText(p, '展开全部任务', '*');
      if (expanded) {
        await waitForProbe(p);
        current = await p.evaluate(extractInPage, accountId);
      }
    }

    const rawCards = (current && current.cards && typeof current.cards === 'object') ? current.cards : {};
    const dailyDone = DAILY.every((n) => isCardDone(findCardMeta(rawCards, n)));
    const weeklyDone = WEEKLY.every((n) => isCardDone(findCardMeta(rawCards, n)));

    const wrappedCards = {};
    for (const [k, v] of Object.entries(rawCards)) {
      const cleanKey = sanitizeText(k).trim().slice(0, 120);
      if (!cleanKey) continue;
      wrappedCards[cleanKey] = wrapUntrustedSource(v, 'grow.developer.huaweicloud.com/task-card');
    }

    const dailyAllCompleted = Boolean(current.signed && dailyDone);
    const state = {
      loggedIn: true,
      points: (current.points && /^\d{1,7}$/.test(String(current.points))) ? String(current.points) : null,
      signed: Boolean(current.signed),
      cards: wrappedCards,
      dailyAllCompleted,
      weeklyAllCompleted: weeklyDone,
      allCompleted: dailyAllCompleted,
      spaceId: locked.cand.id,
      page: p.label || '',
    };

    let rawDetail = '';
    try {
      const detailClicked = await clickVisibleByText(p, '积分明细', 'a,span,div,button');
      if (detailClicked) {
        await waitForProbe(p);
        rawDetail = await p.evaluate(() => {
          const t = (document.body && document.body.innerText) || '';
          return t.split('\n').filter((x) => /获得|调整/.test(x) && /\+\d+/.test(x)).slice(0, 10).join('\n');
        });
      }
      state.recentDetail = wrapUntrustedSource(rawDetail, 'grow.developer.huaweicloud.com/points-detail');
    } catch (e) {
      state.recentDetail = '明细读取失败:' + sanitizeText((e && e.message) || '');
    }

    const excerpt = [
      rawDetail,
      ...Object.entries(rawCards).map(([k, v]) => `${k}: ${v}`),
    ].filter(Boolean).join('\n');
    return { state, excerpt };
  };

  return { DAILY, WEEKLY, isCardDone, sampleHeavyTailWaitMs, computeClickPoint, humanWait, extractInPage, readCards };
})();
