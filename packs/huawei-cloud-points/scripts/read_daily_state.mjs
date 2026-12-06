// 固定只读检查：不领取、不选择模型、不创建空间。
// 适配 grow.developer.huaweicloud.com；支持零必填配置通用判登录与可选环境变量覆盖。
const env = (typeof process !== 'undefined' && process && process.env) ? process.env : {};
const ENV_SPACE_NAME = String(env.HUAWEI_SPACE_NAME || '').trim();
const ENV_ACCOUNT_ID = String(env.HUAWEI_ACCOUNT_ID || '').trim();

const spaces = await listTaskSpaces();
const DAILY = ['每日签到', '体验 AI DevSpace', '每日浏览一个鸿蒙案例', 'Star一个鸿蒙案例代码仓', '体验AI云原生实践案例'];
const isHuaweiSpace = s => /成长中心|grow|AI Agent|开发者空间|华为云|huaweicloud/i.test(String(s.name || ''))
  || (s.recentTabTitles || []).some(t => /成长中心|grow|AI Agent|开发者空间|华为云|huaweicloud/i.test(t));

let preferred = null;
if (ENV_SPACE_NAME) {
  preferred = spaces.find(s => s.name === ENV_SPACE_NAME)
    || spaces.find(s => s.name && s.name.startsWith(ENV_SPACE_NAME))
    || null;
} else {
  preferred = spaces.find(s => isHuaweiSpace(s) && s.ownership !== 'user')
    || spaces.find(isHuaweiSpace)
    || (spaces.length === 1 ? spaces[0] : null);
}

const isNetworkErrorText = text => /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_ABORTED|ERR_CONNECTION_CLOSED|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_ADDRESS_UNREACHABLE|DNS_PROBE_FINISHED|net::ERR_|chrome-error:\/\/|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|未连接到互联网|无法访问此网站|无法访问此页面|检查网络连接|TimeoutError|Timeout\s+\d+ms\s+exceeded/i.test(String(text || ''));
const isLoginPageUrl = url => /auth\.huaweicloud\.com/i.test(String(url || ''));

const state = {
  loggedIn: false,
  needsControl: false,
  status: 'ok',
  networkError: false,
  points: null,
  signed: false,
  cards: {},
  recentDetail: '',
  allCompleted: false,
  issue: '',
};

if (!preferred) {
  state.status = 'missing_space';
  state.issue = ENV_SPACE_NAME
    ? `未找到名称匹配 "${ENV_SPACE_NAME}" 的 EGO 任务空间`
    : '未找到包含华为云成长中心页面的 EGO 任务空间（可先在 EGO 中打开华为云页面，或设置 HUAWEI_SPACE_NAME）';
} else if (preferred.ownership === 'agentDelegatedToUser') {
  try {
    await takeOverTaskSpace(preferred.id);
    preferred.ownership = 'agent';
  } catch (e) {
    state.needsControl = true;
    state.status = 'needs_control';
    state.issue = '接管空间失败：' + String(e && e.message || e).slice(0, 200);
  }
} else if (preferred.ownership === 'user') {
  try {
    await claimTaskSpace(preferred.id);
    preferred.ownership = 'agent';
  } catch (e) {
    state.needsControl = true;
    state.status = 'needs_control';
    state.issue = '接回空间失败：' + String(e && e.message || e).slice(0, 200);
  }
}

if (!state.issue && !state.needsControl) {
  const task = await taskSpace(preferred.id);
  const tabs = await task.tabs();
  const t = tabs.find(tab => (tab.url || '').includes('grow.developer.huaweicloud.com'))
    || tabs.find(tab => (tab.url || '').includes('auth.huaweicloud.com'));
  const p = t
    ? (t.label ? task.page(t.label) : await task.adopt(t.page))
    : await task.newPage();

  let current = { loggedIn: false, points: null, signed: false, cards: {} };
  try {
    await p.goto('https://grow.developer.huaweicloud.com/', { timeout: 30000 });
    await p.waitForFunction(() => {
      const t = (document.body && document.body.innerText) || '';
      const href = String(location.href || '');
      return /^chrome-error:\/\//i.test(href)
        || /auth\.huaweicloud\.com/i.test(href)
        || t.includes('每日签到')
        || /登录\/注册查看您的积分|请先登录|华为账号登录|密码登录|扫码登录/.test(t)
        || /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|未连接到互联网|无法访问此网站/.test(t);
    }, undefined, { timeout: 20000 });

    await p.waitForFunction((accountId) => {
      const t = (document.body && document.body.innerText) || '';
      const href = String(location.href || '');
      if (accountId && t.includes(accountId)) return true;
      if (/auth\.huaweicloud\.com/i.test(href)) return true;
      if (/登录\/注册查看您的积分|请先登录|华为账号登录|立即登录/.test(t)) return true;
      return (/已签到/.test(t) || /(\d{1,6})\s*积分\s*\n?\s*积分明细/.test(t))
        && !/登录\/注册查看您的积分/.test(t);
    }, ENV_ACCOUNT_ID, { timeout: 20000 }).catch(() => {});
  } catch (e) {
    const errMsg = String(e && e.message || e);
    let pageUrl = '';
    try { pageUrl = String((typeof p.url === 'function' ? p.url() : '') || ''); } catch (_) {}
    state.spaceId = preferred.id;
    state.page = p.label;
    if (isLoginPageUrl(pageUrl)) {
      state.status = 'not_logged_in';
      state.networkError = false;
      state.loggedIn = false;
      state.issue = '华为云账号未登录（位于登录页）：' + pageUrl;
    } else if (isNetworkErrorText(errMsg) || /^chrome-error:\/\//i.test(pageUrl)) {
      state.status = 'network_offline';
      state.networkError = true;
      state.loggedIn = false;
      state.issue = '断网或网络异常（无法访问华为云成长中心）：' + errMsg.slice(0, 200);
    } else {
      state.status = 'unknown_error';
      state.loggedIn = false;
      state.issue = '预检页面加载异常：' + errMsg.slice(0, 200);
    }
  }

  if (!state.issue) {
    await p.waitForTimeout(1500);
    const extract = (accountId) => {
      const txt = (document.body && document.body.innerText) || '';
      const pageUrl = String(location.href || '');
      const cards = {};
      for (const c of document.querySelectorAll('.task-card')) {
        const title = (c.querySelector('.card-title')?.textContent || '').trim();
        if (!title) continue;
        const meta = (c.querySelector('.card-meta')?.textContent || '').trim().replace(/\s+/g, ' ');
        cards[title] = meta;
      }
      const ptsM = txt.match(/(\d{1,6})\s*积分\s*\n?\s*积分明细/) || txt.match(/(\d{1,6})\s*积分/);
      const hasOfflinePage = /^chrome-error:\/\//i.test(pageUrl)
        || /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|DNS_PROBE_FINISHED|未连接到互联网|无法访问此网站|无法访问此页面/i.test(txt);
      const hasLoginPrompt = /登录\/注册查看您的积分|请先登录|立即登录|账号登录|华为账号登录|密码登录|扫码登录/.test(txt)
        || /auth\.huaweicloud\.com/i.test(pageUrl);
      const hasTaskUi = txt.includes('每日签到') || Object.keys(cards).length > 0;
      const hasSignedOrPoints = /已签到/.test(txt)
        || Boolean(ptsM)
        || Object.values(cards).some(v => /已完成\s*\d+\/\d+/.test(v));
      const hasTopLoginLinks = /登录\s*[|｜/]\s*注册/.test(txt);
      const loggedIn = !hasOfflinePage
        && !hasLoginPrompt
        && (accountId
          ? txt.includes(accountId)
          : (hasSignedOrPoints || (hasTaskUi && !hasTopLoginLinks)));
      return {
        loggedIn,
        points: ptsM ? ptsM[1] : null,
        signed: /已签到/.test(txt),
        cards,
        pageUrl,
        hasOfflinePage,
        hasLoginPrompt,
        hasTaskUi,
      };
    };

    current = await p.evaluate(extract, ENV_ACCOUNT_ID);
    if (current.loggedIn && DAILY.some(n => !Object.hasOwn(current.cards, n))) {
      const hasExpand = await p.evaluate(() => [...document.querySelectorAll('*')].some(e => (e.innerText || '').trim() === '展开全部任务'));
      if (hasExpand) {
        await p.click('text="展开全部任务"', { label: '展开每日任务状态' });
        await p.waitForTimeout(3000);
        current = await p.evaluate(extract, ENV_ACCOUNT_ID);
      }
    }

    Object.assign(state, {
      loggedIn: current.loggedIn,
      points: current.points,
      signed: current.signed,
      cards: current.cards,
      spaceId: preferred.id,
      page: p.label,
    });

    if (current.hasOfflinePage) {
      state.status = 'network_offline';
      state.networkError = true;
      state.loggedIn = false;
      state.issue = '断网或网络异常（浏览器错误页）：' + current.pageUrl;
    } else if (current.loggedIn) {
      state.status = 'ok';
      state.networkError = false;
    } else if (current.hasLoginPrompt) {
      state.status = 'not_logged_in';
      state.networkError = false;
      state.loggedIn = false;
      state.issue = '华为云账号未登录（页面提示登录/注册或位于登录页）';
    } else if (!current.hasTaskUi) {
      state.status = 'network_offline';
      state.networkError = true;
      state.loggedIn = false;
      state.issue = '断网或页面未正常加载（未出现任务卡也未出现登录提示）：' + current.pageUrl;
    } else {
      state.status = 'not_logged_in';
      state.networkError = false;
      state.loggedIn = false;
      state.issue = '华为云账号未登录（未检测到已登录账号与签到状态）';
    }

    const dailyDone = DAILY.every(n => current.cards[n] && current.cards[n].includes('已完成 1/1'));
    state.allCompleted = state.status === 'ok' && current.loggedIn && current.signed && dailyDone;
  }

  if (current.loggedIn) {
    try {
      await p.evaluate(() => {
        const e = [...document.querySelectorAll('a,span,div,button')].filter(x => (x.innerText || '').trim() === '积分明细');
        if (e.length) e[e.length - 1].click();
      });
      await p.waitForTimeout(5000);
      state.recentDetail = await p.evaluate(() => {
        const t = document.body.innerText || '';
        return t.split('\n').filter(x => /获得|调整/.test(x) && /\+\d+/.test(x)).slice(0, 10).join('\n');
      });
    } catch (e) {
      state.recentDetail = '明细读取失败:' + (e && e.message || '');
    }
  }
}

console.log('STATE_JSON:' + JSON.stringify(state));
