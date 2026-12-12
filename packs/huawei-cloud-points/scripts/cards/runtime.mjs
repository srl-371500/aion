import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inspectInPage, removeMarker } from './page-view.mjs';

const growOrigin = 'https://grow.developer.huaweicloud.com';
const defaultDriver = new URL('../../../../driver/index.mjs', import.meta.url).href;
const prefix = 'CARD_RECEIPT:';
const creditByCard = { 'sign-in': 10, devspace: 30, 'harmony-browse': 10, 'harmony-star': 30, 'cloud-native': 30 };
export const isMain = (url) => process.argv[1] && pathToFileURL(process.argv[1]).href === url;
export const growDay = () => Math.floor((Date.now() + 8 * 3600000) / 86400000); // 北京时间自然日。
export const todayInGrow = () => new Date(growDay() * 86400000).toISOString().slice(0, 10);

function redact(text) {
  return String(text ?? '')
    .replace(/https?:\/\/[^\s"'<>`]+/gi, (value) => {
      try { const url = new URL(value); return url.origin + url.pathname; } catch { return '[REDACTED_URL]'; }
    })
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b(access_token|refresh_token|id_token|token|signature|sig|secret|api[_-]?key|password|passwd|session_id|sid|ticket|cookie|authorization|credential)\s*([=:：])\s*[^\s,;]+/gi, '$1$2[REDACTED]')
    .replace(/\b(?:hid|gcw|GT|hwid)[_-][\w-]+\b/gi, '[REDACTED_ACCOUNT]')
    .replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\b(?:1[3-9]\d{9}|\d{17}[\dXx]|(?:\d{1,3}\.){3}\d{1,3})\b/g, '[REDACTED]');
}

function baseReceipt(card) {
  return { card, at: new Date().toISOString(), status: 'failed', ok: false, exitCode: 1,
    criterion: null, evidence: [], actions: [], cleanupPages: [] };
}

function errorReceipt(receipt, stage, error) {
  receipt.error = { stage, message: redact(error?.message ?? error).slice(0, 1000) };
  receipt.exitCode = error?.exitCode === 2 ? 2 : 1;
  receipt.status = 'failed';
  receipt.ok = false;
  return receipt;
}

function creditedRows(rows, title, amount) {
  const target = title.replace(/\s/g, '');
  return rows.flatMap((line) => {
    const reward = line.match(/^(.+?)\s*获得\s*[+＋]\s*(\d+)(?=\s|$)/s);
    if (reward?.[1].replace(/\s/g, '') !== target || Number(reward[2]) !== amount) return [];
    const date = line.match(/\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}:\d{2}(?::\d{2})?)\b/);
    if (!date) return [];
    const [, year, month, day, time] = date;
    const on = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
    const key = `${on} ${time.replace(/^\d(?=:)/, '0$&')}`;
    return [{ on, key, text: `${title} 获得 +${amount} ${key}` }];
  });
}

function cardCount(meta) {
  const count = meta.trim().match(/^(?:已完成\s*)?(\d+)\s*[/／]\s*(\d+)$/);
  if (!count) return null;
  const current = Number(count[1]);
  const total = Number(count[2]);
  if (![current, total].every(Number.isSafeInteger) || current > total || total < 1) return null;
  return { current, total, done: current === total };
}

export async function cardEntry(card, { grow, task, driverModule, budgetDir, casePath, sleep = delay, random = Math.random } = {}, execute) {
  const receipt = baseReceipt(card.id);
  const owned = new Map();
  const keep = new Set();
  const own = (tab) => { if (tab?.label && tab.label !== grow?.label) owned.set(tab.label, tab); };
  let stage = '准备';
  let page = grow;
  let evidenceAtStage = 0;
  function at(next, target = grow) {
    stage = next;
    page = target;
    evidenceAtStage = receipt.evidence.length;
  }
  function observe(target, text) {
    if (text) receipt.evidence.push({ stage, source: target.label, untrusted: true, text: redact(text).slice(0, 1200) });
  }
  const inspect = (target, view, arg, mark) => target.evaluate(inspectInPage, { view, arg, mark });
  function guard(target, observation) {
    observe(target, observation.text);
    if (observation.blocked) throw Error('页面出现登录、安全校验或网络拦停');
    return observation;
  }
  async function cardState(next) {
    at(next);
    const state = guard(grow, await inspect(grow, 'card', card));
    if (!state.found) throw Error('未找到唯一的任务卡');
    return { ...state, count: cardCount(state.meta) };
  }

  try {
    const href = driverModule ? pathToFileURL(driverModule).href : defaultDriver;
    const { createDriver, createRunBudget } = await import(href);
    const budget = createRunBudget({ directory: budgetDir });
    const resolvePage = (label) => task.page(label);
    const driverFor = (target) => createDriver(target, { budget, resolvePage, intervalMs: [900, 2600], sleep, random });
    function record(result) {
      receipt.actions.push({ action: result.action, step: result.step, via: result.via, popup: result.popup ?? null });
    }
    function check(result) {
      if (result.ok) return;
      throw Object.assign(Error(result.error?.message ?? '驱动未返回完整回执'), { exitCode: result.exitCode });
    }
    async function clickMarked(target, descriptor, selector, options) {
      const driver = driverFor(target);
      let point = descriptor.point;
      if (!options.semantic && (options.scroll || !point)) {
        const scroll = await driver.scrollIntoView(selector, { read: (p) => inspect(p, 'scene') });
        record(scroll);
        if (!scroll.ok) observe(target, scroll.observation?.text);
        check(scroll);
        point = scroll.receipt.point;
      }
      const result = await driver.click(options.semantic ? { ref: `loc=css:${selector}` } : { point, hitSelector: selector }, {
        popup: options.popup,
        popupTimeoutMs: options.popupTimeoutMs,
        read: (p) => inspect(p, 'scene'),
      });
      record(result);
      for (const { label } of result.receipt?.popups ?? []) if (label) own(resolvePage(label));
      const opened = result.popup ? resolvePage(result.popup) : null;
      own(opened);
      return { result, opened };
    }
    async function readAndClose(target, details) {
      const mark = randomUUID();
      const selector = `[data-aion-card-target="${mark}"]`;
      const modal = await inspect(target, 'dialog', {}, mark);
      if (!modal.present) return { text: '' };
      const rows = modal.details && modal.rows && details ? creditedRows(modal.rows, details.title, details.amount) : null;
      observe(target, modal.text);
      if (!modal.found) throw Error('弹窗已读，未找到安全且唯一的关闭按钮');
      try {
        const { result } = await clickMarked(target, modal, selector, { semantic: true });
        check(result);
        if ((await inspect(target, 'dialog')).present) throw Error('点击关闭后弹窗仍存在');
      } finally { await target.evaluate(removeMarker, { selector }).catch(() => {}); }
      if (/请先登录|扫码登录|请输入验证码|请完成安全验证|您还未完成实名认证|访问受限/.test(modal.text)) throw Error('页面出现登录或安全校验拦停');
      return { text: modal.text, rows };
    }
    async function click(target, next, view, arg, options = {}) {
      at(next, target);
      const mark = randomUUID();
      const selector = `[data-aion-card-target="${mark}"]`;
      try {
        const modal = await inspect(target, 'dialog');
        if (modal.present) await readAndClose(target);
        const descriptor = guard(target, await inspect(target, view, view === 'card' ? { ...card, ...arg } : arg, mark));
        if (!descriptor.found) throw Error('未找到安全且唯一的可见目标');
        const { result, opened } = await clickMarked(target, descriptor, selector, options);
        page = opened ?? target;
        const native = result.receipt?.dialog ?? result.observation?.dialog;
        let modalText = '';
        if (native) {
          modalText = native.message ?? '';
          observe(target, modalText);
          await target.dismissDialog();
          if (!options.signIn || !/签到成功/.test(modalText)) check(result);
        } else if (result.exitCode !== 2) {
          if (result.ok && options.waitForDetails) {
            try {
              await target.waitForFunction(inspectInPage, { view: 'dialog', wait: true }, { timeout: 5000 });
            } catch (error) {
              if (error.name !== 'TimeoutError' && !/waitForFunction.*tim(?:ed out|eout)|^Timeout waiting for page state/i.test(error.message)) throw error;
            }
            guard(target, await inspect(target, 'scene'));
          }
          const modal = await readAndClose(target, options.waitForDetails);
          modalText = modal.text;
          if (opened) await readAndClose(opened);
          if (options.waitForDetails && result.ok) return { page, rows: modal.rows };
        }
        if (!native || !options.signIn || !/签到成功/.test(modalText)) {
          if (!result.ok) observe(page, result.observation?.text);
          check(result);
        }
        if (result.observation?.blocked) guard(page, result.observation);
        return { page, modalText };
      } finally { await target.evaluate(removeMarker, { selector }).catch(() => {}); }
    }
    async function read(target, next, view, arg) {
      at(next, target);
      return guard(target, await inspect(target, view, arg));
    }
    async function route(target, next, expected) {
      at(next, target);
      await target.waitForFunction(({ origin, path, hash, source }) => {
        const url = new URL(location.href);
        return url.origin === origin && (path === undefined || url.pathname === path)
          && (hash === undefined || url.hash === hash)
          && (source === undefined || url.searchParams.get('utm_source') === source);
      }, expected, { timeout: 12000 });
    }
    async function wait(target, next, view, arg, timeout = 12000) {
      at(next, target);
      // The explicit wait below is for the page to render, not a second action.
      await target.waitForFunction(view, arg, { timeout });
    }
    async function waitView(target, next, view, arg = {}, timeout = 12000) {
      at(next, target);
      await target.waitForFunction(inspectInPage, { view, arg, wait: true }, { timeout });
    }
    async function dwell(min, max = min) {
      await sleep(min + Math.floor(random() * (max - min + 1)));
    }
    async function readback(shouldReload = () => true) {
      let current = await cardState('卡面回读');
      let reloaded = false;
      if (current.count?.current === 0 && current.count.total === 1 && shouldReload(current)) {
        at('0/1 重载');
        await grow.reload();
        await waitForCard(grow, card.title);
        current = await cardState('重载后回读');
        reloaded = true;
      }
      return { current, reloaded };
    }
    async function verify() {
      const { current, reloaded } = await readback();
      return { status: current.count?.done ? 'completed' : 'pending_credit', criterion: { count: current.count, reloaded } };
    }
    async function pointsRows(title, amount) {
      const arg = { labels: ['积分明细'], selector: 'a, span, div, button, [role="button"]' };
      const control = await read(grow, '找积分明细入口', 'control', arg);
      if (!control.found) return null;
      const { rows } = await click(grow, '读毕关闭积分明细', 'control', arg, { semantic: true, waitForDetails: { title, amount } });
      return rows ?? null;
    }
    const flow = { grow, casePath, readback, click, read, route, wait, waitView, dwell, verify,
      newPage: async () => { at('新建临时页'); const tab = await task.newPage(); own(tab); return tab; },
      keep: (tab) => { if (owned.has(tab?.label)) keep.add(tab.label); },
      goto: async (tab, url) => { at('打开案例列表', tab); await tab.goto(url); },
      closeModal: async (tab, next) => { at(next, tab); return (await readAndClose(tab)).text; },
    };
    at('等待任务卡');
    await waitForCard(grow, card.title);
    const before = await cardState('入口卡面');
    let result;
    if (card.signIn ? before.signed : before.count?.done) {
      result = { status: 'already_done', criterion: card.signIn ? { signed: true } : { count: before.count } };
    } else if (!card.signIn && !before.count) {
      result = { status: 'not_confirmed', criterion: { count: null } };
    } else {
      const day = todayInGrow();
      const amount = creditByCard[card.id];
      const previous = await pointsRows(card.title, amount);
      result = await execute(flow, before);
      if (['completed', 'pending_credit'].includes(result.status)) {
        const rows = todayInGrow() === day ? await pointsRows(card.title, amount) : null;
        const known = new Set(previous?.map((row) => row.key));
        const added = previous !== null && todayInGrow() === day ? rows?.find((row) => row.on === day && !known.has(row.key)) : undefined;
        const criterion = { ...result.criterion };
        result.criterion = criterion;
        const cardDone = criterion.signed === true || criterion.count?.done === true;
        if (added && cardDone) {
          if (result.status !== 'completed' || card.id === 'cloud-native') Object.assign(criterion, { credit: 'points_detail', creditRow: added.text });
          if (card.signIn) criterion.delta = amount; // 明细行已核对的签到奖励，不是余额差。
          result.status = 'completed';
          result.detail = `积分明细新增行：${added.text}`;
        } else if (cardDone) {
          result.status = 'pending_credit';
          result.detail = '卡面已确认，尚未核到积分明细新增行，待终检；不要重复操作。';
        } else {
          result.status = 'not_confirmed';
          result.detail = added ? `卡面未确认；积分明细新增行：${added.text}` : '卡面未确认完成，也未核到积分明细新增行；不要重复操作。';
        }
      }
    }
    Object.assign(receipt, result);
    receipt.ok = ['completed', 'already_done', 'pending_credit'].includes(receipt.status);
    receipt.exitCode = receipt.ok ? 0 : 1;
  } catch (error) {
    if (page && error?.exitCode !== 2 && receipt.evidence.length === evidenceAtStage) {
      try { observe(page, (await inspect(page, 'scene')).text); } catch { /* Keep the original error. */ }
    }
    errorReceipt(receipt, stage, error);
  } finally {
    for (const [label, tab] of [...owned].reverse()) {
      if (keep.has(label)) { receipt.cleanupPages.push(label); continue; }
      try { await tab.close(); }
      catch (error) {
        receipt.cleanupPages.push(tab.label);
        (receipt.cleanupErrors ??= []).push({ page: tab.label, message: redact(error.message) });
        if (receipt.ok) errorReceipt(receipt, '清理临时页', error);
      }
    }
  }
  return receipt;
}

async function waitForCard(grow, title) {
  await grow.waitForFunction((name) => [...document.querySelectorAll('.card-title')].some((el) => el.innerText.trim() === name)
    || /请先登录|账号登录|登录\/注册查看|ERR_|无法访问此/.test(document.body?.innerText ?? ''), title, { timeout: 15000 });
}

export async function runInEgo(run, args, browser) {
  const state = (await browser.listTaskSpaces()).find((space) => space.id === args.spaceId);
  if (!state) throw Error('未找到指定的既有任务空间');
  const task = state.ownership === 'user' ? await browser.claimTaskSpace(state.id)
    : state.ownership === 'agentDelegatedToUser' ? await browser.takeOverTaskSpace(state.id)
      : state.ownership === 'agent' ? await browser.taskSpace(state.id) : null;
  if (!task) throw Error('指定任务空间不可操作');
  const tabs = await task.tabs();
  const growTab = tabs.find((tab) => {
    if (args.page && tab.label !== args.page) return false;
    try { return new URL(tab.url).origin === growOrigin; } catch { return false; }
  });
  if (!growTab) throw Error('指定空间没有匹配的成长中心页');
  const grow = growTab.label ? task.page(growTab.label) : await task.adopt(growTab.page);
  return run({ ...args, task, grow });
}

export async function command(moduleUrl, card) {
  let receipt;
  try {
    const { values } = parseArgs({ options: {
      space: { type: 'string' }, page: { type: 'string' }, 'budget-dir': { type: 'string' },
      driver: { type: 'string' }, 'case-path': { type: 'string' },
    } });
    const spaceId = Number(values.space);
    const budgetDir = values['budget-dir'];
    const driverModule = values.driver ?? process.env.AION_DRIVER_MODULE;
    if (!/^\d+$/.test(values.space ?? '') || !Number.isSafeInteger(spaceId) || !isAbsolute(budgetDir ?? '')
      || (driverModule && !isAbsolute(driverModule))) {
      throw Error('用法：node <入口>.mjs --space <id> --budget-dir <本轮既有绝对目录> [--page <label>] [--driver <绝对路径>] [--case-path <路径>]');
    }
    const args = { spaceId, page: values.page, budgetDir, driverModule, casePath: values['case-path'] };
    const script = `const {run} = await import(${JSON.stringify(moduleUrl)});
const {runInEgo} = await import(${JSON.stringify(import.meta.url)});
try {
  const result = await runInEgo(run, ${JSON.stringify(args)}, {listTaskSpaces, taskSpace, claimTaskSpace, takeOverTaskSpace});
  console.log(${JSON.stringify(prefix)} + JSON.stringify(result));
} catch (error) {
  console.log(${JSON.stringify(prefix)} + JSON.stringify({startupError: error.message}));
}`;
    const child = spawnSync(process.env.EGO_BROWSER_CLI || 'ego-browser', ['nodejs'], {
      input: script, encoding: 'utf8', windowsHide: true, timeout: 300_000,
    });
    if (child.error) throw child.error;
    const output = `${child.stdout ?? ''}\n${child.stderr ?? ''}`;
    const rows = output.split(/\r?\n/).filter((line) => line.startsWith(prefix));
    if (rows.length !== 1) throw Error(output.trim().slice(-1000) || `ego 退出 ${child.status}，没有 JSON 回执`);
    receipt = JSON.parse(rows[0].slice(prefix.length));
    if (receipt.startupError) throw Error(receipt.startupError);
    if (child.status !== 0 && receipt.ok) errorReceipt(receipt, 'ego 退出', `ego 退出 ${child.status}`);
  } catch (error) {
    receipt = errorReceipt(baseReceipt(card), '入口', error);
  }
  console.log(JSON.stringify(receipt));
  process.exitCode = receipt.exitCode;
}
