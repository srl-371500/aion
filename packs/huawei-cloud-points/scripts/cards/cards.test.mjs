import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run as signIn } from './sign-in.mjs';
import { run as devspace } from './devspace.mjs';
import { run as harmonyBrowse } from './harmony-browse.mjs';
import { run as harmonyStar } from './harmony-star.mjs';
import { run as cloudNative } from './cloud-native.mjs';
import { card, creditRow, fixture, h, pointDetails, signInPage } from './fake-page.mjs';

const driverModule = process.env.AION_DRIVER_MODULE;
const clock = Number(process.env.AION_TEST_CLOCK ?? Math.floor(Date.now() / 86400000) * 86400000 + 4.5 * 3600000);
const entries = { 'sign-in': signIn, devspace, 'harmony-browse': harmonyBrowse, 'harmony-star': harmonyStar, 'cloud-native': cloudNative };

async function run(t, entry, screen, options) {
  t.mock.timers.enable({ apis: ['Date'], now: clock });
  const world = fixture(screen, { driverModule, ...options });
  const receipt = await entries[entry](world.options);
  assert.equal(receipt.at, new Date(clock).toISOString());
  assert.equal(JSON.parse(JSON.stringify(receipt)).status, receipt.status);
  return { ...world, receipt };
}

test('签到回执有已签到原文、+10 和读毕关闭的弹窗', async (t) => {
  const screen = signInPage();
  const { receipt, elapsed } = await run(t, 'sign-in', screen);
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.delta, 10);
  assert.ok(receipt.evidence.some((x) => x.text.includes('签到成功')));
  assert.ok(receipt.evidence.some((x) => x.text.includes('已签到')));
  assert.equal(screen.dialog, null);
  assert.ok(elapsed() >= 1800, '动作之间有随机间隔');
});

test('签到回执等到卡面更新，余额缺失时用今日签到入账明细，不再点签到', async (t) => {
  const screen = { impressions: 0, signed: false, showDetails: false };
  screen.wait = () => { if (screen.impressions === 1) screen.signed = true; };
  screen.body = () => h('body', '', {},
    card(0, screen.signed ? '已完成 1/1' : '已完成 0/1', h('button', screen.signed ? '已签到' : '签到', { action: () => { screen.impressions++; } })),
    ...pointDetails(screen, screen.signed ? [creditRow(0, 10, 2420)] : [], 'showDetails'));
  const { receipt } = await run(t, 'sign-in', screen);
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.credit, 'points_detail');
  assert.equal(screen.impressions, 1);
  assert.equal(screen.showDetails, false);
});

test('DevSpace 走成长中心和体验版，驻留 90 秒，0/1 重载后按计数判完成', async (t) => {
  const hub = 'https://hands-on-agent.developer.huaweicloud.com/#tasks';
  const dev = 'https://developer.huaweicloud.com/devspace?utm_source=officeagent';
  const trial = 'https://devstation.developer.huaweicloud.com/aidevspace?utm_source=officeagent';
  const screen = { selected: false, readyAt: Infinity, reloads: 0 };
  screen.body = () => h('body', '', {}, card(1, screen.reloads ? '1/1' : '已完成 0/1',
    h('button', '去完成', { action: ({ mouse }) => { assert.ok(mouse); return { popup: hub }; } })),
    ...pointDetails(screen, screen.reloads && Number.isFinite(screen.readyAt) ? [creditRow(1, 30, 3180)] : []));
  screen.reload = () => { screen.reloads++; };
  const routes = {
    [hub]: () => h('body', '', {}, h('a', '前往AI DevSpace实践', { href: dev, rect: { top: 2395 } }),
      h('a', '前往AI DevSpace实践', { href: dev, action: { popup: dev } })),
    [dev]: () => h('body', '', {},
      h('div', '', { class: screen.selected ? 'card active' : 'card', action: () => { screen.selected = true; } }, h('h3', '体验版', { class: 'card-title' })),
      h('div', '持久化版', { class: 'card', action: () => assert.fail('不可点持久化版') }),
      h('button', '立即进入', { action: ({ elapsed }) => {
        assert.ok(screen.selected); screen.readyAt = elapsed; return { url: trial };
      } })),
    [trial]: () => h('body', '剩余时长 01:44'),
  };
  const { receipt, elapsed, pages } = await run(t, 'devspace', screen, { routes });
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.deepEqual(receipt.criterion, { count: { current: 1, total: 1, done: true }, reloaded: true });
  assert.ok(elapsed() - screen.readyAt >= 90_000);
  assert.equal(screen.reloads, 1);
  assert.ok(receipt.evidence.some((x) => x.text === '剩余时长 01:44'));
  assert.equal(pages.size, 2, '只保留成长中心和待上层关停的工作台');
  assert.equal(receipt.cleanupPages.length, 1);
});

test('签到回读一直为 0/1 时重载一次，不复点', async (t) => {
  const screen = { clicks: 0, reloads: 0 };
  screen.body = () => h('body', '', {}, card(0, '已完成 0/1', h('button', '签到', { action: () => { screen.clicks++; } })));
  screen.reload = () => { screen.reloads++; };
  const { receipt } = await run(t, 'sign-in', screen);
  assert.equal(receipt.status, 'not_confirmed', JSON.stringify(receipt));
  assert.match(receipt.evidence.at(-1).text, /已完成 0\/1/);
  assert.equal(screen.clicks, 1);
  assert.equal(screen.reloads, 1);
});

const harmony = 'https://harmonybp.developer.huaweicloud.com';
const harmonyPath = '/cases/7a8b9c0d1e2f3344556677889900aabb';
const harmonyList = () => h('body', '', {}, h('a', '案例', { href: `${harmony}${harmonyPath}` }));

test('鸿蒙浏览案例至少驻留 30 秒；0/1 重载后仍未完成则返回现场', async (t) => {
  const screen = { reloads: 0, opened: false };
  screen.body = () => h('body', '', {}, card(2, '已完成 0/1', h('button', '去完成')));
  screen.reload = () => { screen.reloads++; };
  const routes = {
    [`${harmony}/cases`]: harmonyList,
    [`${harmony}${harmonyPath}`]: () => { screen.opened = true; return h('body', '鸿蒙案例详情'); },
  };
  const { receipt, elapsed, pages } = await run(t, 'harmony-browse', screen, { routes });
  assert.equal(screen.opened, true);
  assert.ok(elapsed() >= 30_000);
  assert.equal(receipt.status, 'not_confirmed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.reloaded, true);
  assert.equal(receipt.criterion.count.current, 0);
  assert.match(receipt.evidence.at(-1).text, /已完成 0\/1/);
  assert.equal(screen.reloads, 1);
  assert.equal(pages.size, 1);
});

test('鸿蒙浏览达到停留判据后，卡面 1/1 即完成，不要求「已完成」字样', async (t) => {
  const screen = { reloads: 0, opened: false };
  screen.body = () => h('body', '', {}, card(2, screen.reloads && screen.opened ? '1/1' : '0/1', h('button', '去完成')),
    ...pointDetails(screen, screen.reloads && screen.opened ? [creditRow(2, 10, 3160)] : []));
  screen.reload = () => { screen.reloads++; };
  const routes = {
    [`${harmony}/cases`]: harmonyList,
    [`${harmony}${harmonyPath}`]: () => { screen.opened = true; return h('body', '鸿蒙案例详情'); },
  };
  const { receipt, elapsed, pages } = await run(t, 'harmony-browse', screen, { routes });
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.count.current, 1);
  assert.ok(elapsed() >= 30_000);
  assert.equal(pages.size, 1);
});

test('Star 从案例详情跳到仓库，只真点可见且宽度大于 20 的 Star，星数 +1', async (t) => {
  const repo = 'https://gitcode.com/harmony-practice-center/AdventureWheel';
  const screen = { starred: false, reloads: 0 };
  screen.body = () => h('body', '', {}, card(3, screen.reloads ? '1/1' : '已完成 0/1', h('button', '去完成')),
    ...pointDetails(screen, screen.reloads && screen.starred ? [creditRow(3, 30, 3180)] : []));
  screen.reload = () => { screen.reloads++; };
  const ignore = () => assert.fail('点到了隐藏、太窄或已 Starred 的节点');
  const routes = {
    [`${harmony}/cases`]: harmonyList,
    [`${harmony}${harmonyPath}`]: () => h('body', '', {}, h('a', '查看代码仓', { href: repo, action: { popup: repo } })),
    [repo]: () => h('body', '', {}, h('div', '', { class: 'repo-action-group--star' },
      h('span', 'Star', { class: 'status-btn__text', rect: { width: 0, height: 0 }, action: ignore }),
      h('span', 'Star', { class: 'status-btn__text', rect: { width: 20 }, action: ignore }),
      h('span', screen.starred ? 'Starred' : 'Star', { class: 'status-btn__text', action: ({ mouse }) => {
        assert.ok(mouse); assert.ok(!screen.starred); screen.starred = true;
      } }), h('span', screen.starred ? '2097' : '2096'))),
  };
  const { receipt, pages } = await run(t, 'harmony-star', screen, { routes });
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.deepEqual(receipt.criterion.star, { before: 2096, after: 2097, delta: 1, starred: true });
  assert.ok(receipt.criterion.reloaded);
  assert.equal(pages.size, 1);
});

test('已 Starred 的仓不取消，原样返回给上层换案例', async (t) => {
  const repo = 'https://gitcode.com/harmony-practice-center/AdventureWheel';
  const screen = { body: () => h('body', '', {}, card(3, '0/1', h('button', '去完成'))) };
  const routes = {
    [`${harmony}/cases`]: harmonyList,
    [`${harmony}${harmonyPath}`]: () => h('body', '', {}, h('a', '查看代码仓', { href: repo, action: { popup: repo } })),
    [repo]: () => h('body', '', {}, h('div', '', { class: 'repo-action-group--star' },
      h('span', 'Starred', { class: 'status-btn__text', action: () => assert.fail('不可取消 Star') }), h('span', '2097'))),
  };
  const { receipt, pages } = await run(t, 'harmony-star', screen, { routes });
  assert.equal(receipt.status, 'not_confirmed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.star.starred, true);
  assert.match(receipt.evidence.at(-1).text, /Starred/);
  assert.equal(pages.size, 1);
});

test('签到成功弹窗在卡变已签到后才出现，也要读完关闭', async (t) => {
  const screen = signInPage();
  const body = screen.body;
  let clicked = false;
  screen.body = () => {
    const dom = body();
    if (!screen.signed) dom.querySelector('button').attrs.action = () => { clicked = true; };
    return dom;
  };
  screen.wait = () => {
    if (!clicked) return;
    screen.signed = true;
    screen.points = 2420;
    screen.dialog = '签到成功\n+10';
  };
  const { receipt } = await run(t, 'sign-in', screen);
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.ok(receipt.evidence.some((x) => x.text.includes('签到成功')));
  assert.equal(screen.dialog, null);
});

function cloudPage({ detailCredit = false, wrongVersion = false, oldRow = false } = {}) {
  const base = 'https://aidevbp.developer.huaweicloud.com';
  const practice = `${base}/practices/p_9cdff127`;
  const trial = 'https://devstation.developer.huaweicloud.com/aidevspace?utm_source=aidevbp';
  const screen = { detailAt: 0, workspaceAt: Infinity, reloads: 0, details: false };
  const cardDone = () => screen.reloads && (!detailCredit || !oldRow && Number.isFinite(screen.workspaceAt));
  screen.body = () => h('body', '', {}, card(4, cardDone() ? '已完成 1/1' : '已完成 0/1',
    h('button', '去完成', { action: ({ mouse }) => { assert.ok(mouse); return { popup: `${base}/#tasks` }; } })),
    ...pointDetails(screen, oldRow || (screen.reloads && Number.isFinite(screen.workspaceAt)) ? [creditRow(4, 30, 2010, '03:28')] : []));
  screen.reload = () => { screen.reloads++; };
  const routes = {
    [`${base}/#tasks`]: () => h('body', '', {}, h('a', '实践广场', { href: `${base}/practices` })),
    [`${base}/practices`]: () => h('body', '', {},
      h('article', '费用：30 元', {}, h('a', '付费案例', { href: `${base}/practices/p_paid`, action: () => assert.fail('不可点付费案例') })),
      h('article', '费用：无', {}, h('a', 'DevBridge 隧道公网分享 Web 应用', { href: practice, action: ({ elapsed }) => {
        screen.detailAt = elapsed; return { url: practice };
      } }))),
    [practice]: () => h('body', '案例详情\n费用：无', {}, h('div', '', { action: () => assert.fail('不可点包裹层') },
      h('button', '开始实践', { class: 'start-button', rect: { top: 2395 }, action: ({ mouse, elapsed }) => {
        assert.ok(mouse); assert.ok(elapsed - screen.detailAt >= 20_000);
        screen.workspaceAt = elapsed; return { popup: trial };
      } }))),
    [trial]: () => h('body', wrongVersion ? '当前版本：持久化版\n剩余时长 01:44' : '剩余时长 01:44'),
  };
  return { screen, routes };
}

test('云原生只走免费案例，详情先驻留和滚动，工作台驻留 90 秒后收回执', async (t) => {
  const { screen, routes } = cloudPage();
  const { receipt, elapsed, pages } = await run(t, 'cloud-native', screen, { routes });
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.ok(elapsed() - screen.workspaceAt >= 90_000);
  assert.match(receipt.evidence.find((x) => x.stage === '选免费案例').text, /费用：无/);
  assert.equal(screen.reloads, 1);
  assert.equal(pages.size, 2);
});

test('云原生重载为 1/1 时，采信本次新增的今日 +30 明细并保留证据，读完关闭', async (t) => {
  const { screen, routes } = cloudPage({ detailCredit: true });
  const { receipt } = await run(t, 'cloud-native', screen, { routes });
  assert.equal(receipt.status, 'completed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.credit, 'points_detail');
  assert.equal(screen.details, false);
  assert.equal(screen.reloads, 1);
});

test('云原生重复出现旧明细时不误报完成', async (t) => {
  const { screen, routes } = cloudPage({ detailCredit: true, oldRow: true });
  const { receipt } = await run(t, 'cloud-native', screen, { routes });
  assert.equal(receipt.status, 'not_confirmed', JSON.stringify(receipt));
  assert.equal(receipt.criterion.count.current, 0);
  assert.equal(screen.details, false);
});

test('工作台明确显示持久化版就拦停，原文随回执，留给上层关停', async (t) => {
  const { screen, routes } = cloudPage({ wrongVersion: true });
  const { receipt, elapsed } = await run(t, 'cloud-native', screen, { routes });
  assert.equal(receipt.status, 'failed', JSON.stringify(receipt));
  assert.ok(receipt.evidence.some((x) => x.text.includes('当前版本：持久化版')));
  assert.ok(elapsed() - screen.workspaceAt < 90_000);
  assert.equal(receipt.cleanupPages.length, 1);
});

test('五个命令入口参数缺失也各返回一行 JSON，不启动浏览器', () => {
  for (const name of Object.keys(entries)) {
    const file = fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
    const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    const receipt = JSON.parse(result.stdout.trim());
    assert.equal(receipt.card, name);
    assert.match(receipt.error.message, /--budget-dir/);
    assert.deepEqual(receipt.actions, []);
  }
});
