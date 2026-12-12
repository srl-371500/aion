const definitions = (pairs) => pairs.map(([id, title]) => ({ id, title }));
export const DAILY = definitions([
  ['sign-in', '每日签到'], ['harmony-star', 'Star一个鸿蒙案例代码仓'], ['harmony-browse', '每日浏览一个鸿蒙案例'],
  ['devspace', '体验 AI DevSpace'], ['cloud-native', '体验AI云原生实践案例'],
]);
export const WEEKLY = definitions([
  ['star-agent', '每周Star一个Agent开发实践中心代码仓'], ['issue-agent', '每周给Agent开发实践中心代码仓提 Issue'],
  ['weekly-case', '每周实践一次鸿蒙案例'], ['issue-cloud', '给AI云原生开发实践中心提 Issue'],
]);
export const labels = { daily: '每日', weekly: '每周' };
export const WEEKLY_ATTEMPTS = WEEKLY.length * 2; // 首轮 + 终局；周卡没有五卡驱动，限制派工次数而不是浏览器步数。
export const reasons = { login: '登录态丢失', security: '安检拦停', network: '断网', payment: '触及收费或持久化版', release: '触及释放环境' };
const good = new Set(['completed', 'already_done', 'pending_credit']);

export function safe(value, limit = 1200) {
  return String(value ?? '').replace(/https?:\/\/[^\s"'<>`]+/gi, (text) => {
    try { const url = new URL(text); return url.origin + url.pathname; } catch { return '[网址已隐藏]'; }
  }).replace(/\b(?:Bearer\s+\S+|(?:authorization|cookie|access_token|refresh_token|api[_-]?key|secret|password|credential|token|sig|ticket)\s*[=:：]\s*[^\s,;]+)/gi, '[已脱敏]')
    .replace(/\b(?:hid|gcw|GT|hwid)[_-][\w-]+\b|\b[\w.%+-]+@[\w.-]+\.[a-z]{2,}\b|\b(?:1[3-9]\d{9}|\d{17}[\dXx]|(?:\d{1,3}\.){3}\d{1,3})\b/gi, '[已脱敏]').slice(0, limit);
}

function cardMeta(cards, title) {
  const key = title.replace(/\s/g, '');
  const card = Object.entries(cards ?? {}).find(([name, value]) => [name, value?.title, value?.name]
    .some((item) => typeof item === 'string' && item.replace(/\s/g, '') === key))?.[1];
  const meta = typeof card === 'string' ? card : typeof card?.meta === 'string' ? card.meta : '';
  const wrapped = meta.match(/^<<<UNTRUSTED_WEB_DATA[^\r\n]*>>>\r?\n([\s\S]*)\r?\n<<<END_UNTRUSTED_WEB_DATA>>>$/);
  return (wrapped?.[1] ?? meta).trim();
}

export function classify(result, cards, pinnedId) {
  const input = result.state ?? {};
  const spaceId = /^\d+$/.test(String(input.spaceId ?? '')) && Number.isSafeInteger(Number(input.spaceId)) ? Number(input.spaceId) : undefined;
  const before = { spaceId, page: /^p\d+$/.test(input.page ?? '') ? input.page : '', signed: input.signed === true,
    points: typeof input.points === 'string' ? input.points : null,
    recentDetail: safe(input.recentDetail), cards: Object.fromEntries(cards.map(({ id, title }) => [id, safe(cardMeta(input.cards, title), 180)])) };
  let stop;
  if (result.exitCode === 7 || input.status === 'security_blocked' || (input.securityCheck?.enabled && input.securityCheck.verdict !== 'safe')) stop = 'security';
  else if (result.exitCode === 2 || input.networkError || input.status === 'network_offline') stop = 'network';
  else if (result.exitCode === 3 || input.status === 'not_logged_in' || (result.exitCode === 0 && input.loggedIn === false)) stop = 'login';
  const items = cards.map((card) => {
    const meta = before.cards[card.id];
    if (!meta || /读不到/.test(meta)) return { ...card, done: null };
    if (card.id === 'sign-in' && before.signed) return { ...card, done: true };
    const count = meta.match(/(?:^|\s)(\d+)\s*[/／]\s*(\d+)\s*$/);
    if (count && Number(count[2]) > 0 && Number(count[1]) <= Number(count[2])) return { ...card, done: count[1] === count[2] };
    return { ...card, done: /去完成|去实践|去提\s*Issue|去签到|立即签到/.test(meta) ? false : null };
  });
  const issue = safe(result.error || input.issue || '');
  if (stop) return { before, stop, message: `${reasons[stop]}，未继续做卡。${issue}` };
  if (result.exitCode !== 0 || (input.status && input.status !== 'ok') || input.loggedIn !== true || input.needsControl || spaceId === undefined || !before.page) {
    return { before, message: `预检未通过（退出码 ${result.exitCode ?? '未知'}），未做卡。${issue}` };
  }
  if (pinnedId !== undefined && spaceId !== pinnedId) return { before, message: '复检空间与开跑空间不同，未继续做卡。' };
  if (items.some(({ done }) => done === null)) return { before, message: `卡面未读全，不猜也不做：${items.filter(({ done }) => done === null).map(({ title }) => title).join('、')}` };
  return { before, items };
}

function terminalStop(receipt, evidence) {
  if (receipt.status === 'stopped' && Object.hasOwn(reasons, receipt.stop)) return receipt.stop;
  if (/安全校验|安全验证|验证码|访问受限|实名认证|安检拦停/.test(evidence)) return 'security';
  if (/ERR_[A-Z_]+|net::ERR|ENOTFOUND|ECONNREFUSED|未连接到互联网|无法访问此网站|断网/.test(evidence)) return 'network';
  if (/请先登录|扫码登录|账号登录|登录\/注册查看|登录态丢失/.test(evidence)) return 'login';
  if (/工作台未确认是体验版|当前版本\s*[:：]\s*持久化版|(?:确认付费|确认订购)/.test(evidence)) return 'payment';
  if (/页面要求释放|需释放环境|确认释放环境/.test(evidence)) return 'release';
}

export function cardResult(raw = {}) {
  const original = safe([raw.error?.message || raw.detail || raw.invocationError, ...(Array.isArray(raw.evidence) ? raw.evidence.slice(-3).map((item) => item?.text) : [])].filter(Boolean).join('\n'));
  const stop = !good.has(raw.status) && terminalStop(raw, original);
  const capped = raw.exitCode === 2;
  const starred = raw.criterion?.star;
  const awaitingCredit = raw.status === 'not_confirmed' && starred?.starred === true && starred.delta === 1;
  const status = stop ? 'stopped' : capped ? 'budget' : awaitingCredit ? 'pending_credit' : good.has(raw.status) ? raw.status : 'failed';
  return { status, stop, detail: original || (awaitingCredit ? '已观察到 Starred 与计数 +1，等卡面刷新' : safe(raw.status || '没有可核回执')),
    pages: Array.isArray(raw.cleanupPages) ? raw.cleanupPages.filter((page) => /^p\d+$/.test(page)) : [] };
}

export const casePath = (id, path) => typeof path === 'string' && (
  (id === 'harmony-star' || id === 'harmony-browse') && /^\/cases\/[a-f\d]{32}\/?$/i.test(path)
  || id === 'cloud-native' && /^\/practices\/p_[a-z\d]+\/?$/i.test(path)) ? path : '';
