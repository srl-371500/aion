// 固定只读检查：不领取、不选择模型、不创建空间。
// 适配 grow.developer.huaweicloud.com；支持三层防误抢空间锁定、业务态优先判登录、每日/每周完成拆分、0×0 过滤与重尾等待。
const env = (typeof process !== 'undefined' && process && process.env) ? process.env : {};
const ENV_SPACE_NAME = String(env.HUAWEI_SPACE_NAME || '').trim();
const ENV_ACCOUNT_ID = String(env.HUAWEI_ACCOUNT_ID || '').trim();
const SKIP_WAIT = /^(1|true|yes)$/i.test(String(env.HUAWEI_PREFLIGHT_SKIP_WAIT || '').trim());
const ENV_JUDGE_API_URL = String(env.HUAWEI_JUDGE_API_URL || '').trim();
const ENV_JUDGE_API_KEY = String(env.HUAWEI_JUDGE_API_KEY || '').trim();
const ENV_JUDGE_MODEL = String(env.HUAWEI_JUDGE_MODEL || '').trim();
const ENV_JUDGE_TIMEOUT_MS = Math.max(500, Number(env.HUAWEI_JUDGE_TIMEOUT_MS) || 3000);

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

const OUTPUT_WHITELIST = [
  'loggedIn',
  'needsControl',
  'status',
  'networkError',
  'points',
  'signed',
  'cards',
  'recentDetail',
  'dailyAllCompleted',
  'weeklyAllCompleted',
  'allCompleted',
  'spaceId',
  'page',
  'issue',
  'singleSpaceFallback',
  'notice',
  'securityCheck',
];

const SENSITIVE_QUERY_KEY_RE = /^(?:token|sig|sign|signature|auth|authorization|ticket|code|state|nonce|session|session_id|sid|cookie|secret|key|api_key|apikey|pass|password|passwd|cred|credential|callback|redirect|redirect_uri|return|return_url|service|expires|st|access_token|refresh_token|id_token)$/i;

const sanitizeUrl = (raw) => {
  const input = String(raw || '').trim();
  if (!input) return '';
  try {
    const u = new URL(input);
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (!SENSITIVE_QUERY_KEY_RE.test(k)) {
        kept.push([k, v]);
      }
    }
    u.search = '';
    for (const [k, v] of kept) {
      u.searchParams.append(k, v);
    }
    if (u.hash && /(?:token|sig|sign|signature|auth|ticket|secret|key|session|sid|pass|cred)=/i.test(u.hash)) {
      u.hash = '';
    }
    return u.toString();
  } catch (_) {
    return input
      .replace(/([?&#])(token|sig|sign|signature|auth|authorization|ticket|code|state|nonce|session|session_id|sid|cookie|secret|key|api_key|apikey|pass|password|passwd|cred|credential|callback|redirect|redirect_uri|return|return_url|service|expires|st|access_token|refresh_token|id_token)=[^&#\s]*/gi, '$1$2=[REDACTED]')
      .replace(/[?&]+$/, '');
  }
};

const sanitizeText = (text) => {
  let out = String(text || '');
  if (!out) return '';
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (m) => sanitizeUrl(m));
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  out = out.replace(
    /\b(access_token|refresh_token|id_token|token|signature|sig|secret|api_key|apikey|password|passwd|session_id|sid|ticket|cookie|authorization|credential)\s*([:=])\s*([^\s,;'"`]+)/gi,
    '$1$2[REDACTED]',
  );
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  out = out.replace(/\b(?!127\.0\.0\.1\b)(?!0\.0\.0\.0\b)(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g, '[REDACTED_IP]');
  return out;
};

const wrapUntrustedSource = (text, sourceLabel) => {
  const sanitized = sanitizeText(text).trim();
  if (!sanitized) return '';
  return `<<<UNTRUSTED_WEB_DATA source="${sourceLabel}">>>\n${sanitized}\n<<<END_UNTRUSTED_WEB_DATA>>>`;
};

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

const humanWait = async (page, rng = Math.random) => {
  const ms = sampleHeavyTailWaitMs(rng);
  if (SKIP_WAIT) return ms;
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

const isDedicatedPointsSpace = (s) => /积分|成长中心/i.test(String((s && s.name) || ''));
const hasGrowTab = (s) => Array.isArray(s && s.recentTabTitles)
  && s.recentTabTitles.some((t) => /成长中心|grow\.developer\.huaweicloud\.com/i.test(String(t || '')));
const isHuaweiSpace = (s) => /成长中心|grow|AI Agent|开发者空间|华为云|huaweicloud/i.test(String((s && s.name) || ''))
  || (Array.isArray(s && s.recentTabTitles)
    && s.recentTabTitles.some((t) => /成长中心|grow|AI Agent|开发者空间|华为云|huaweicloud/i.test(String(t || ''))));

const ownershipRank = (s) => {
  const o = s && s.ownership;
  if (o === 'agent') return 3;
  if (o === 'agentDelegatedToUser') return 2;
  if (o === 'user') return 1;
  return 0;
};

const rankCandidateSpaces = (spaces, envSpaceName = '') => {
  const list = Array.isArray(spaces) ? spaces : [];
  const target = String(envSpaceName || '').trim();
  if (target) {
    const exact = list.filter((s) => s && s.name === target);
    const prefix = list.filter((s) => s && s.name !== target && s.name && s.name.startsWith(target));
    return [...exact, ...prefix];
  }

  const tier1 = list
    .filter((s) => s && isDedicatedPointsSpace(s))
    .sort((a, b) => {
      const pointsDiff = Number(/积分/i.test(String(b.name || ''))) - Number(/积分/i.test(String(a.name || '')));
      if (pointsDiff !== 0) return pointsDiff;
      const ownDiff = ownershipRank(b) - ownershipRank(a);
      if (ownDiff !== 0) return ownDiff;
      return Number(hasGrowTab(b)) - Number(hasGrowTab(a));
    });

  const tier2 = list
    .filter((s) => s && !isDedicatedPointsSpace(s) && isHuaweiSpace(s) && s.ownership !== 'user')
    .sort((a, b) => {
      const ownDiff = ownershipRank(b) - ownershipRank(a);
      if (ownDiff !== 0) return ownDiff;
      return Number(hasGrowTab(b)) - Number(hasGrowTab(a));
    });

  const combined = [...tier1, ...tier2];
  if (combined.length === 0 && list.length === 1 && list[0]) {
    return [{ ...list[0], _singleSpaceFallback: true, _originalOwnership: list[0].ownership }];
  }
  return combined;
};

const checkOptionalJudgeApi = async (excerpt) => {
  if (!ENV_JUDGE_API_URL) {
    return { enabled: false, verdict: 'skipped' };
  }
  if (typeof fetch !== 'function') {
    return { enabled: true, verdict: 'error', reason: 'fetch_unavailable' };
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ENV_JUDGE_TIMEOUT_MS) : null;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (ENV_JUDGE_API_KEY) {
      headers.Authorization = `Bearer ${ENV_JUDGE_API_KEY}`;
    }
    const res = await fetch(ENV_JUDGE_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: ENV_JUDGE_MODEL || 'default',
        text: sanitizeText(excerpt).slice(0, 2000),
      }),
      signal: controller ? controller.signal : undefined,
    });
    if (!res || !res.ok) {
      return { enabled: true, verdict: 'error', reason: `http_${res ? res.status : 'unknown'}` };
    }
    const data = await res.json();
    const verdict = data && data.verdict
      ? String(data.verdict)
      : (data && data.safe === false ? 'unsafe' : 'safe');
    return {
      enabled: true,
      verdict,
      reason: sanitizeText((data && data.reason) || ''),
    };
  } catch (_) {
    return { enabled: true, verdict: 'error', reason: 'judge_api_unavailable' };
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const buildWhitelistedState = (raw) => {
  const out = {};
  for (const key of OUTPUT_WHITELIST) {
    if (Object.hasOwn(raw, key)) {
      out[key] = raw[key];
    }
  }
  return out;
};

if (typeof globalThis !== 'undefined' && globalThis.__HUAWEI_PREFLIGHT_TEST_HOOKS__) {
  Object.assign(globalThis.__HUAWEI_PREFLIGHT_TEST_HOOKS__, {
    DAILY,
    WEEKLY,
    OUTPUT_WHITELIST,
    sanitizeUrl,
    sanitizeText,
    wrapUntrustedSource,
    isCardDone,
    sampleHeavyTailWaitMs,
    computeClickPoint,
    rankCandidateSpaces,
    checkOptionalJudgeApi,
  });
  if (!globalThis.__HUAWEI_PREFLIGHT_TEST_HOOKS__.onlyExport) {
    // full execution continues below
  }
}

const SKIP_MAIN_EXEC = Boolean(
  typeof globalThis !== 'undefined'
  && globalThis.__HUAWEI_PREFLIGHT_TEST_HOOKS__
  && globalThis.__HUAWEI_PREFLIGHT_TEST_HOOKS__.onlyExport === true,
);

const isNetworkErrorText = (text) => /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_ABORTED|ERR_CONNECTION_CLOSED|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_ADDRESS_UNREACHABLE|DNS_PROBE_FINISHED|net::ERR_|chrome-error:\/\/|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|未连接到互联网|无法访问此网站|无法访问此页面|检查网络连接|TimeoutError|Timeout\s+\d+ms\s+exceeded/i.test(String(text || ''));
const isLoginPageUrl = (url) => /auth\.huaweicloud\.com/i.test(String(url || ''));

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

const clickVisibleByText = async (page, targetText, selector) => {
  const rect = await page.evaluate(findVisibleElementRectInPage, { targetText, selector });
  if (!rect || rect.width <= 10 || rect.height <= 10) return false;
  if (page && page.mouse && typeof page.mouse.click === 'function') {
    const pt = computeClickPoint(rect);
    await page.mouse.click(pt.x, pt.y);
    return true;
  }
  const clicked = await page.evaluate(clickMatchedVisibleElementInPage, { targetText, selector });
  return Boolean(clicked);
};

if (!SKIP_MAIN_EXEC) {
  const spaces = await listTaskSpaces();
  const candidates = rankCandidateSpaces(spaces, ENV_SPACE_NAME);
  const usedSingleSpaceFallback = candidates.length === 1 && Boolean(candidates[0]._singleSpaceFallback);
  const singleSpaceFallbackNotice = usedSingleSpaceFallback
    ? (candidates[0]._originalOwnership === 'user'
      ? '单空间回退提醒：浏览器仅剩唯一 1 个用户操控空间，已按单空间规则回退接管；如需隔离日常浏览，建议新建「华为云每日积分」专用空间。'
      : '单空间回退提醒：浏览器仅剩唯一 1 个非专用空间，已按单空间规则回退锁定；建议新建「华为云每日积分」专用空间。')
    : '';
  const skippedUserHuawei = !ENV_SPACE_NAME
    && Array.isArray(spaces)
    && spaces.some((s) => s && s.ownership === 'user' && !isDedicatedPointsSpace(s) && isHuaweiSpace(s));

  const state = {
    loggedIn: false,
    needsControl: false,
    status: 'ok',
    networkError: false,
    points: null,
    signed: false,
    cards: {},
    recentDetail: '',
    dailyAllCompleted: false,
    weeklyAllCompleted: false,
    allCompleted: false,
    spaceId: '',
    page: '',
    issue: '',
    singleSpaceFallback: usedSingleSpaceFallback,
    notice: singleSpaceFallbackNotice,
    securityCheck: { enabled: Boolean(ENV_JUDGE_API_URL), verdict: ENV_JUDGE_API_URL ? 'pending' : 'skipped' },
  };

  if (candidates.length === 0) {
    state.status = 'missing_space';
    state.issue = ENV_SPACE_NAME
      ? `未找到名称匹配 "${ENV_SPACE_NAME}" 的 EGO 任务空间`
      : (skippedUserHuawei
        ? '未找到可用且已登录的华为云每日积分任务空间（已保护用户操控中的普通华为云窗口，不强抢、不自动新开空空间）'
        : '未找到包含华为云成长中心页面的 EGO 任务空间（可先在 EGO 中打开华为云页面，或设置 HUAWEI_SPACE_NAME）');
  } else {
    if (usedSingleSpaceFallback) {
      console.error('[PREFLIGHT:SINGLE_SPACE_FALLBACK] ' + singleSpaceFallbackNotice);
    }
    let locked = null;
    const failures = [];

    for (const cand of candidates) {
      if (cand.ownership === 'agentDelegatedToUser') {
        try {
          if (typeof takeOverTaskSpace !== 'function') {
            throw new Error('takeOverTaskSpace unavailable');
          }
          await takeOverTaskSpace(cand.id);
          cand.ownership = 'agent';
        } catch (e) {
          failures.push({
            priority: 2,
            status: 'needs_control',
            needsControl: true,
            networkError: false,
            spaceId: cand.id,
            page: '',
            issue: '接管空间失败：' + sanitizeText(String((e && e.message) || e)).slice(0, 200),
          });
          continue;
        }
      } else if (cand.ownership === 'user') {
        try {
          await claimTaskSpace(cand.id);
          cand.ownership = 'agent';
        } catch (e) {
          failures.push({
            priority: 2,
            status: 'needs_control',
            needsControl: true,
            networkError: false,
            spaceId: cand.id,
            page: '',
            issue: '接回空间失败：' + sanitizeText(String((e && e.message) || e)).slice(0, 200),
          });
          continue;
        }
      }

      const task = await taskSpace(cand.id);
      const tabs = await task.tabs();
      const t = tabs.find((tab) => (tab.url || '').includes('grow.developer.huaweicloud.com'))
        || tabs.find((tab) => (tab.url || '').includes('auth.huaweicloud.com'));
      const p = t
        ? (t.label ? task.page(t.label) : await task.adopt(t.page))
        : await task.newPage();

      let navError = null;
      try {
        await p.goto('https://grow.developer.huaweicloud.com/', { timeout: 30000 });
        await p.waitForFunction(() => {
          const txt = (document.body && document.body.innerText) || '';
          const href = String(location.href || '');
          return /^chrome-error:\/\//i.test(href)
            || /auth\.huaweicloud\.com/i.test(href)
            || txt.includes('每日签到')
            || /登录\/注册查看您的积分|请先登录|华为账号登录|密码登录|扫码登录/.test(txt)
            || /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|未连接到互联网|无法访问此网站/.test(txt);
        }, undefined, { timeout: 20000 });

        await p.waitForFunction((accountId) => {
          const txt = (document.body && document.body.innerText) || '';
          const href = String(location.href || '');
          if (accountId && txt.includes(accountId)) return true;
          if (/auth\.huaweicloud\.com/i.test(href)) return true;
          const hasBiz = /已签到/.test(txt)
            || /(?:我的积分|可用积分|当前积分)\s*[:：]?\s*\d{1,7}/.test(txt)
            || /(?:^|[^\d+\-＋－])\d{1,7}\s*积分\s*[\r\n\s]*积分明细/.test(txt);
          if (hasBiz) return true;
          return /登录\/注册查看您的积分|请先登录|华为账号登录/.test(txt);
        }, ENV_ACCOUNT_ID, { timeout: 20000 }).catch(() => {});
      } catch (e) {
        navError = e;
      }

      if (navError) {
        const errMsg = sanitizeText(String((navError && navError.message) || navError));
        let pageUrl = '';
        try { pageUrl = sanitizeUrl((typeof p.url === 'function' ? p.url() : '') || ''); } catch (_) {}
        if (isLoginPageUrl(pageUrl)) {
          failures.push({
            priority: 3,
            status: 'not_logged_in',
            needsControl: false,
            networkError: false,
            spaceId: cand.id,
            page: p.label || '',
            issue: '华为云账号未登录（位于登录页）：' + pageUrl,
          });
          continue;
        }
        if (isNetworkErrorText(errMsg) || /^chrome-error:\/\//i.test(pageUrl)) {
          failures.push({
            priority: 4,
            status: 'network_offline',
            needsControl: false,
            networkError: true,
            spaceId: cand.id,
            page: p.label || '',
            issue: '断网或网络异常（无法访问华为云成长中心）：' + errMsg.slice(0, 200),
          });
          break;
        }
        failures.push({
          priority: 1,
          status: 'unknown_error',
          needsControl: false,
          networkError: false,
          spaceId: cand.id,
          page: p.label || '',
          issue: '预检页面加载异常：' + errMsg.slice(0, 200),
        });
        continue;
      }

      await humanWait(p);
      const current = await p.evaluate(extractInPage, ENV_ACCOUNT_ID);
      const safeUrl = sanitizeUrl(current && current.pageUrl);
      if (current && current.hasOfflinePage) {
        failures.push({
          priority: 4,
          status: 'network_offline',
          needsControl: false,
          networkError: true,
          spaceId: cand.id,
          page: p.label || '',
          issue: '断网或网络异常（浏览器错误页）：' + safeUrl,
        });
        break;
      }

      if (current && current.loggedIn) {
        locked = { cand, page: p, current };
        break;
      }

      if (current && (current.hasLoginPrompt || current.hasTaskUi)) {
        failures.push({
          priority: 3,
          status: 'not_logged_in',
          needsControl: false,
          networkError: false,
          spaceId: cand.id,
          page: p.label || '',
          issue: isLoginPageUrl(safeUrl)
            ? '华为云账号未登录（位于登录页）：' + safeUrl
            : '华为云账号未登录（未检测到有效积分或签到业务态）',
        });
      } else {
        failures.push({
          priority: 4,
          status: 'network_offline',
          needsControl: false,
          networkError: true,
          spaceId: cand.id,
          page: p.label || '',
          issue: '断网或页面未正常加载（未出现任务卡也未出现登录提示）：' + safeUrl,
        });
        break;
      }
    }

    if (!locked) {
      failures.sort((a, b) => b.priority - a.priority);
      const bestFail = failures[0] || {
        status: 'not_logged_in',
        needsControl: false,
        networkError: false,
        spaceId: '',
        page: '',
        issue: '未检测到已登录的华为云任务空间',
      };
      state.status = bestFail.status;
      state.needsControl = bestFail.needsControl;
      state.networkError = bestFail.networkError;
      state.loggedIn = false;
      state.spaceId = bestFail.spaceId;
      state.page = bestFail.page;
      state.issue = sanitizeText(bestFail.issue);
    } else {
      const p = locked.page;
      let current = locked.current;
      const allTracked = [...DAILY, ...WEEKLY];
      const missingAnyCard = allTracked.some((n) => !findCardMeta(current.cards, n));
      if (missingAnyCard) {
        const expanded = await clickVisibleByText(p, '展开全部任务', '*');
        if (expanded) {
          await humanWait(p);
          current = await p.evaluate(extractInPage, ENV_ACCOUNT_ID);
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

      state.loggedIn = true;
      state.needsControl = false;
      state.status = 'ok';
      state.networkError = false;
      state.points = (current.points && /^\d{1,7}$/.test(String(current.points))) ? String(current.points) : null;
      state.signed = Boolean(current.signed);
      state.cards = wrappedCards;
      state.dailyAllCompleted = Boolean(state.loggedIn && state.signed && dailyDone);
      state.weeklyAllCompleted = Boolean(state.loggedIn && weeklyDone);
      state.allCompleted = state.dailyAllCompleted;
      state.spaceId = locked.cand.id;
      state.page = p.label || '';
      state.issue = '';

      let rawDetail = '';
      try {
        const detailClicked = await clickVisibleByText(p, '积分明细', 'a,span,div,button');
        if (detailClicked) {
          await humanWait(p);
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
      state.securityCheck = await checkOptionalJudgeApi(excerpt);
    }
  }

  console.log('STATE_JSON:' + JSON.stringify(buildWhitelistedState(state)));
}
