import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks, stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pointsRound, DAILY, WEEKLY } from './points-runner.mjs';
import { stopEnvironments } from './points-stop.mjs';

const workflowURLs = new Set([
  new URL('./huawei-cloud-daily-points.dwf.ts', import.meta.url).href,
  new URL('./huawei-cloud-weekly-points.dwf.ts', import.meta.url).href,
]);
// 执行实际工作流，只替换宿主边界，不复制流程。
const loader = registerHooks({ load(url, context, next) {
  if (!workflowURLs.has(url)) return next(url, context);
  const script = readFileSync(new URL(url), 'utf8');
  const body = stripTypeScriptTypes(`async function flow(world, phase, agent, artifact, args, run) {\n${script}\n}`);
  return { format: 'module', source: `${body}\nexport default flow;`, shortCircuit: true };
} });
const require = createRequire(import.meta.url);
const flows = {
  daily: require('./huawei-cloud-daily-points.dwf.ts').default,
  weekly: require('./huawei-cloud-weekly-points.dwf.ts').default,
};
loader.deregister();
const day = process.env.POINTS_TEST_DAY ?? '2026-12-08';
const runId = 'dwfrun-00000000-0000-0000-0000-000000000001';
const grow = { spaceId: 0, page: 'p1', loggedIn: true, points: '3150' };
const ok = { status: 'completed', detail: '1/1' };
const failure = { status: 'failed', detail: '未找到唯一目标' };
const finished = { title: '积分任务结果', markdown: '## 收尾计时' };
const noAgent = () => { throw Error('不应派人'); };
const wire = (value) => ({ exitCode: 0, stdout: JSON.stringify(value), stderr: '' });
const operations = (calls) => calls.map(([op]) => op);

async function runFlow(kind, world, { agents = noAgent, publish = () => {}, args = {} } = {}) {
  const cards = [];
  const artifact = { markdown(id, text) { publish(); cards.push([id, text]); } };
  const result = await flows[kind](world, () => {}, agents, artifact, args, { id: runId });
  return { cards, result };
}

// 来源：ADR-0012 §4、当轮票面「每条路径一次」。退出及发布失败是离线注入，不是实机回报。
for (const kind of ['daily', 'weekly']) {
  for (const [route, steps] of [
    ['无缺项', []], ['冒烟', []], ['预检拦停', []], ['预检入口异常', []], ['正常派卡', ['advance']],
    ['调度入口异常', ['advance']], ['预算耗尽', ['advance']], ['至调度上限', Array(20).fill('advance')],
    ['报告发布失败', []], ['收尾异常', []], ['记录异常', []],
  ]) test(`${kind}：${route}，恰好调用一次收尾`, async () => {
    const calls = [];
    let asks = 0;
    const world = { async run(cmd, argv) {
      const [flag, launch, separator, op, period, id, sop, arg] = argv;
      assert.equal(cmd, 'node');
      assert.deepEqual([flag, separator, period, id, sop], ['-e', '--', kind, runId, `docs/${kind}-sop.md`]);
      assert.match(launch, /ZCODE_WORKFLOW_DIR/);
      calls.push([op, arg]);
      if (op === 'start') {
        assert.equal(arg, route === '冒烟' ? 'smoke' : 'live');
        if (route === '预检入口异常') throw Error('预检超时');
        return wire(steps.length ? { next: kind === 'daily' ? 'card' : 'weekly', step: 1 } : { status: route === '预检拦停' ? 'stopped' : 'done' });
      }
      if (op === 'advance') {
        if (route === '调度入口异常') return { exitCode: 1, stderr: '调度失败' };
        return wire(route === '至调度上限' ? { next: 'card', step: 2 } : { status: route === '预算耗尽' ? 'budget' : 'done' });
      }
      if (op === 'finish') {
        if (route === '收尾异常') return { exitCode: 1, stderr: '收尾失败' };
        return wire(finished);
      }
      assert.equal(op, 'settle');
      if (route === '记录异常') throw Error('记录超时');
      return wire({ status: arg ? 'report_error' : 'done', timing: { finished: arg ? null : `${day}T01:00:03Z` } });
    } };
    const task = runFlow(kind, world, {
      args: { smoke: route === '冒烟' ? 'on' : 'off' },
      agents: () => ({ async ask() { asks++; return ok; } }),
      publish() { if (route === '报告发布失败') throw Error('报告存储失败'); },
    });
    if (route === '收尾异常' || route === '记录异常') await assert.rejects(task, /收尾失败|记录超时/);
    else {
      const { cards, result } = await task;
      assert.deepEqual(cards, route === '报告发布失败' ? [] : [['report', finished.markdown]]);
      assert.equal(result.timing.finished, route === '报告发布失败' ? null : `${day}T01:00:03Z`);
    }
    assert.deepEqual(operations(calls), ['start', ...steps, 'finish', ...(route === '收尾异常' ? [] : ['settle'])]);
    const closingError = calls.find(([op]) => op === 'finish')[1];
    if (/^(预检入口异常|调度入口异常|至调度上限)$/.test(route)) assert.match(closingError, /预检超时|调度失败|调度上限/);
    else assert.equal(closingError, '');
    if (route === '报告发布失败') assert.match(calls.at(-1)[1], /报告存储失败/);
    if (!steps.length) assert.equal(asks, 0);
  });
}

// 启动真实 Node 入口；缺配置应走守卫和收尾，且不会启动 Python 或打开浏览器。
test('按环境变量启动包内执行器，缺少 PYTHON 时仍落一份收尾', async () => {
  const dir = fileURLToPath(new URL('./', import.meta.url));
  const tmp = join(dir, '..', '_tmp');
  mkdirSync(tmp, { recursive: true });
  const root = mkdtempSync(join(tmp, 'workflow-test-'));
  const env = { ...process.env, ZCODE_WORKFLOW_DIR: dir, HUAWEI_PROJECT_ROOT: root, PYTHON: '' };
  const fixed = `${day}T01:00:03.000Z`;
  const clock = `data:text/javascript,${encodeURIComponent(`import { mock } from "node:test"; mock.timers.enable({ apis: ["Date"], now: Date.parse(${JSON.stringify(fixed)}) });`)}`;
  const calls = [];
  for (const kind of ['daily', 'weekly']) {
    const { cards, result } = await runFlow(kind, { async run(cmd, argv) {
      calls.push([argv[3]]);
      const child = spawnSync(process.execPath, ['--import', clock, ...argv], { env, cwd: root, encoding: 'utf8', timeout: 10000 });
      return { exitCode: child.status, stdout: child.stdout ?? '', stderr: child.stderr || child.error?.message || '' };
    } });
    assert.equal(result.status, 'guard');
    assert.equal(result.timing.finished, fixed);
    assert.equal(result.record, join(root, '_tmp', 'workflow-runs', kind, `${runId}.json`));
    assert.match(cards[0][1], /未配置 PYTHON/);
    assert.match(cards[0][1], /预检未锁定空间/);
    assert.equal(JSON.parse(readFileSync(result.record, 'utf8')).timing.finished, result.timing.finished);
  }
  assert.deepEqual(operations(calls), ['start', 'finish', 'settle', 'start', 'finish', 'settle']);
});

function probe(cards = DAILY, done = []) {
  return { exitCode: 0, state: { ...grow, status: 'ok', signed: done.includes('sign-in'),
    cards: Object.fromEntries(cards.map(({ id, title }) => [title, `10积分 已完成 ${done.includes(id) ? '1/1' : '0/1'}`])) } };
}

// 来源：ADR-0012 §2、ADR-0014 §1；离线回执覆盖正常、隔离补跑、预算和红线。
for (const kind of ['daily', 'weekly']) test(`${kind}：失败隔离、终局补跑、预算和红线共用收尾`, async () => {
  const cards = kind === 'daily' ? DAILY : WEEKLY;
  for (const [scenario, expected, count] of [['retry', 'done', 3], ['budget', 'budget', 1], ['security', 'stopped', 1]]) {
    let advances = 0, stops = 0;
    const receipt = () => {
      advances++;
      return scenario === 'security' ? { status: 'stopped', stop: 'security', detail: '请完成安全验证' } : advances === 1 ? failure : ok;
    };
    const round = pointsRound({ kind, probe: async () => probe(cards, cards.slice(2).map(({ id }) => id)), card: receipt,
      available: () => scenario !== 'budget' || advances < 1,
      stopEnv: async () => { stops++; return '运行中 0'; } });
    const state = await round.start();
    while (round.view(state).next) {
      const next = round.view(state).next;
      await round.advance(state, next === 'decide' ? { action: 'retry' } : next === 'weekly' ? receipt() : undefined);
    }
    const closing = await round.finish(state);
    assert.equal(closing.status, expected);
    assert.equal(advances, count);
    assert.equal(stops, 1);
  }
});

test('Star 有动作回执但卡面延迟时，不换仓再点', async () => {
  // 来源：上轮工作流回归夹具；本例未执行真实 Star。
  let clicks = 0;
  const round = pointsRound({ kind: 'daily', probe: async () => probe(DAILY, DAILY.filter(({ id }) => id !== 'harmony-star').map(({ id }) => id)),
    card: async () => { clicks++; return { status: 'not_confirmed', criterion: { star: { starred: true, delta: 1 } } }; } });
  const state = await round.start();
  while (round.view(state).next) await round.advance(state, { action: 'retry' });
  const report = await round.finish(state);
  assert.equal(clicks, 1);
  assert.match(report.markdown, /pending_credit/);
});

test('收尾先关停，并按假时钟记录终检与报告就绪时间', async (t) => {
  const start = `${day}T01:00:00.000Z`;
  t.mock.timers.enable({ apis: ['Date'], now: new Date(start) });
  const tick = (ms) => t.mock.timers.tick(ms);
  const round = pointsRound({ kind: 'daily', probe: async () => { tick(50); return probe(DAILY, DAILY.slice(1).map(({ id }) => id)); }, card: async () => ok,
    stopEnv: async () => { tick(100); throw Error('关停入口异常'); }, archive: async () => { tick(200); return '无候选'; },
    activity: async () => { tick(400); return '已读缓存'; } });
  const state = await round.start();
  await round.advance(state);
  const { timing, markdown } = await round.finish(state);
  assert.equal(timing.started, start);
  assert.equal(timing.stopDone, `${day}T01:00:00.150Z`);
  assert.equal(timing.finalProbeDone, `${day}T01:00:00.200Z`);
  assert.equal(timing.reportReady, `${day}T01:00:00.800Z`);
  assert.equal(timing.finished, null);
  assert.match(markdown, /关停入口异常/);
});

// 来源：2026-12-08／2027-01-01 离线复现收尾余额（3150 → 3160）。
test('收尾只报告两次余额，终检未核实时不拿开局余额或奖励顶替', async () => {
  const detail = `积分明细新增行：每日浏览一个鸿蒙案例 获得 +10 ${day} 12:30`;
  const balances = [
    [true, '3160', '3160'], [true, null, '未读到'], [false, '3150', '3150'],
    [true, '+10', '未读到'],
    [true, '3160', '未读到', { status: undefined }],
    [true, '3160', '未读到', { loggedIn: false }],
    [true, '3160', '未读到', { spaceId: 1 }],
    [true, '3160', '3160', { cards: {} }],
  ];
  for (const [hasTask, after, expected, finalState] of balances) {
    let probes = 0, cards = 0;
    const round = pointsRound({ kind: 'daily', probe: async () => {
      const opening = ++probes === 1;
      const done = DAILY.filter(({ id }) => !opening || !hasTask || id !== 'harmony-browse').map(({ id }) => id);
      const result = probe(DAILY, done);
      if (!opening) Object.assign(result.state, { points: after }, finalState);
      return result;
    }, card: async () => { cards++; return { ...ok, detail }; } });
    const state = await round.start();
    assert.equal(state.next, hasTask ? 'card' : null);
    if (hasTask) await round.advance(state);
    assert.equal(state.next, null);
    const { status, markdown } = await round.finish(state);
    assert.deepEqual([probes, cards, status], [2, Number(hasTask), 'done']);
    assert.ok(markdown.includes(`\n## 积分余额\n\n- 预检余额：3150\n- 收尾余额：${expected}\n\n`));
    assert.doesNotMatch(markdown, /差额|本轮净入账/);
    if (hasTask) assert.ok(markdown.includes(detail));
  }
});

test('只在锁定空间的环境管理里点「停止」，不点「释放」', async () => {
  // 来源：现役 SOP「收尾：环境关停检查」；参考上轮假浏览器夹具，未点击实机。
  assert.match(await stopEnvironments({}), /预检未锁定空间/);
  const calls = [];
  const frame = (count) => `iframe [ref=5]\n  text "共 2 个环境"\n  button "运行中 ${count}" [ref=6]`;
  const page = { snapshot: async () => !calls.length ? 'button "环境管理" [ref=4]' : calls.length < 3 ? `${frame(1)}\n  button "释放" [ref=7]\n  button "停止" [ref=11]` : frame(0),
    click: async (ref) => { calls.push(ref); }, waitForTimeout: async () => {} };
  const task = { tabs: async () => [{ label: 'p2', url: 'https://devstation.developer.huaweicloud.com/aidevspace' }], page: () => page };
  const report = await stopEnvironments({ listTaskSpaces: async () => [{ id: 0, ownership: 'agent' }], taskSpace: async () => task }, { spaceId: 0 });
  assert.deepEqual(calls, ['ref=4', 'ref=6', 'ref=11']);
  assert.match(report, /运行中 1 → 0，已确认停止 1/);
});

test('反例：今日新增 +10 明细不能顶替仍为 0/1 的卡面', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${day}T01:00:00.000Z`) });
  const [{ run: signIn }, { card, creditRow, fixture, h, pointDetails }] = await Promise.all([
    import('../scripts/cards/sign-in.mjs'), import('../scripts/cards/fake-page.mjs'),
  ]);
  const screen = { clicks: 0, reloads: 0, details: false };
  screen.body = () => h('body', '', {},
    card(0, '已完成 0/1', h('button', '签到', { action: () => { screen.clicks++; } })),
    ...pointDetails(screen, screen.clicks ? [creditRow(0, 10, 3160)] : []));
  screen.reload = () => { screen.reloads++; };
  const receipt = await signIn(fixture(screen).options);
  assert.equal(receipt.status, 'not_confirmed', JSON.stringify(receipt));
  assert.match(receipt.detail, /卡面未确认；积分明细新增行：每日签到 获得 \+10/);
  assert.equal(screen.clicks, 1);
  assert.equal(screen.reloads, 1);
});

test('反例：动作回执没有判据字段时返回未确认，不抛空值异常', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${day}T01:00:00.000Z`) });
  const [{ cardEntry }, { card, fixture, h, pointDetails }] = await Promise.all([
    import('../scripts/cards/runtime.mjs'), import('../scripts/cards/fake-page.mjs'),
  ]);
  const screen = { details: false };
  screen.body = () => h('body', '', {}, card(0, '已完成 0/1', h('button', '签到')), ...pointDetails(screen, []));
  const receipt = await cardEntry({ id: 'sign-in', title: '每日签到', signIn: true }, fixture(screen).options,
    async () => ({ status: 'pending_credit', criterion: null }));
  assert.equal(receipt.status, 'not_confirmed', JSON.stringify(receipt));
  assert.equal(receipt.error, undefined);
});

test('反例：读余额模块统一拦截退出码、拦停、异空间与空空间号', async () => {
  const { balanceFromProbe } = await import('../scripts/lib/balance-reader.mjs');
  const state = { ...grow, status: 'ok' };
  const context = { exitCode: 0, stopped: false, pinned: 0 };
  for (const [label, statePatch, contextPatch] of [
    ['非零退出码', {}, { exitCode: 1 }],
    ['缺退出码', {}, { exitCode: undefined }],
    ['拦停', {}, { stopped: 'security' }],
    ['需要接管', { needsControl: true }, {}],
    ['不同空间', { spaceId: 1 }, {}],
    ['空串空间', { spaceId: '' }, {}],
    ['空白空间', { spaceId: '  ' }, {}],
    ['状态无效', { status: undefined }, {}],
    ['未登录', { loggedIn: false }, {}],
  ]) assert.equal(balanceFromProbe({ ...state, ...statePatch }, { ...context, ...contextPatch }), null, label);
  assert.equal(balanceFromProbe({ ...state, spaceId: ' 0 ' }, { ...context, pinned: '0' }), '3150');
});

test('反例：补跑不插探针，停止和预算耗尽也保留收尾探针', async () => {
  for (const [scenario, expected, advancesExpected] of [['retry', 'done', 2], ['stopped', 'stopped', 1], ['budget', 'budget', 1]]) {
    let probes = 0, advances = 0;
    const round = pointsRound({ kind: 'daily', probe: async () => {
      const opening = ++probes === 1;
      return probe(DAILY, DAILY.filter(({ id }) => !opening || id !== 'harmony-browse').map(({ id }) => id));
    }, card: async () => {
      advances++;
      if (scenario === 'stopped') return { status: 'stopped', stop: 'security', detail: '请完成安全验证' };
      if (scenario === 'budget') return { status: 'failed', exitCode: 2, detail: '整轮点击预算已耗尽' };
      return advances === 1 ? failure : ok;
    } });
    const state = await round.start();
    while (round.view(state).next) {
      const next = round.view(state).next;
      await round.advance(state, next === 'decide' ? { action: 'retry' } : undefined);
    }
    const report = await round.finish(state);
    assert.equal(probes, 2, scenario);
    assert.equal(advances, advancesExpected, scenario);
    assert.equal(report.status, expected, scenario);
    assert.match(report.markdown, /预检余额：3150\n- 收尾余额：3150/);
  }
});
