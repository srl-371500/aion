import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createDriver, createRunBudget } from './index.mjs';

const options = () => ({ budget: createRunBudget(), intervalMs: [0, 0] });

test('arms the popup waiter before the click and reads the new page after both receipts', async () => {
  let dispatch;
  const events = [];
  const popup = {
    label: 'p2',
    async snapshot() { events.push('read popup'); return 'Ready'; },
  };
  const page = {
    waitForEvent(event, { timeout }) {
      events.push(`${event} ${timeout}`);
      return new Promise((resolve) => { dispatch = resolve; });
    },
    async click(ref) {
      events.push(`click ${ref}`);
      dispatch(popup);
      const receipt = { popups: [{ label: 'p2', targetId: 'target-2' }] };
      return receipt;
    },
  };
  const result = await createDriver(page, options()).click({ ref: '@10' }, { popup: true, popupTimeoutMs: 500 });
  assert.deepEqual(events, ['popup 500', 'click @10', 'read popup']);
  assert.deepEqual(result, {
    action: 'click', step: 1, via: 'element', popup: 'p2', ok: true, exitCode: 0,
    receipt: { popups: [{ label: 'p2', targetId: 'target-2' }] }, observation: 'Ready',
  });
});

test('reads an unexpected popup via its receipt or reports that the new page is unread', async () => {
  const page = {
    async click() { return { popups: [{ label: 'p3' }] }; },
    async snapshot() { return 'Source page'; },
  };
  const result = await createDriver(page, {
    ...options(), resolvePage: (label) => ({ async snapshot() { return `New ${label}`; } }),
  }).click({ ref: '@3' });
  assert.equal(result.popup, 'p3');
  assert.equal(result.observation, 'New p3');
  assert.equal(result.exitCode, 0);

  const unread = await createDriver(page, options()).click({ ref: '@3' });
  assert.equal(unread.popup, 'p3');
  assert.equal(unread.error.stage, 'popup');
  assert.equal(unread.exitCode, 1);
});

test('a popup timeout preserves the click receipt and reads the opener', async () => {
  const message = 'page.waitForEvent("popup") timed out after 100ms';
  const page = {
    waitForEvent() { return Promise.reject(new Error(message)); },
    async click() { return {}; },
    async snapshot() { return 'Still on opener'; },
  };
  const result = await createDriver(page, options()).click({ ref: '@3' }, { popup: true, popupTimeoutMs: 100 });
  assert.deepEqual(result.receipt, {});
  assert.equal(result.observation, 'Still on opener');
  assert.deepEqual(result.error, { stage: 'popup', message });
  assert.equal(result.exitCode, 1);
});

test('a receipt without an observation is not a success', async () => {
  const page = { async click() { return {}; } };
  const driver = createDriver(page, options());
  const unread = await driver.click({ ref: '@2' }, { read: async () => undefined });
  assert.equal(unread.exitCode, 1);
  assert.equal(unread.error.stage, 'read');
  assert.deepEqual(unread.receipt, {});
  const observed = await driver.click({ ref: '@2' }, { read: async () => false });
  assert.equal(observed.observation, false);
  assert.equal(observed.exitCode, 0);
});

test('a missing click receipt fails and still reads current state', async () => {
  const page = {
    async click() {},
    async snapshot() { return 'The form is still open'; },
  };
  const result = await createDriver(page, options()).click({ ref: '@6' });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 1);
  assert.equal(result.error.message, 'Click did not return an action receipt');
  assert.equal(result.receipt, null);
  assert.equal(result.observation, 'The form is still open');
});

test('returns a native dialog receipt and reads its state without answering it', async () => {
  const dialog = { type: 'confirm', message: 'Proceed?' };
  const page = {
    async click() { return { dialog }; },
    async info() { return { dialog }; },
  };
  const result = await createDriver(page, options()).click({ ref: '@12' });
  assert.equal(result.exitCode, 1);
  assert.deepEqual(result.receipt, { dialog });
  assert.deepEqual(result.observation, { dialog });
  assert.deepEqual(result.error, { stage: 'dialog', message: 'Proceed?' });
});

function fakeDom(document, globals = {}) {
  return async (fn, arg) => structuredClone(runInNewContext(`(${fn.toString()})(arg)`, { arg, document, ...globals }));
}

const hitTarget = () => ({ closest: (selector) => selector === '#target' ? {} : null });

test('refuses a coordinate that hits empty space or an intervening element', async () => {
  let hit = null;
  let clicks = 0;
  const page = {
    evaluate: fakeDom({ elementFromPoint: () => hit }),
    mouse: { async click() { clicks++; return {}; } },
    async snapshot() { return 'Unchanged'; },
  };
  const driver = createDriver(page, options());
  const target = { point: { x: 10, y: 10 }, hitSelector: '#target' };
  for (hit of [null, { closest: () => null }]) {
    const result = await driver.click(target);
    assert.equal(result.exitCode, 1);
    assert.equal(result.receipt, null);
    assert.equal(result.observation, 'Unchanged');
  }
  assert.equal(clicks, 0);
});

test('uses supplied coordinates only when ego confirms there was no semantic match', async () => {
  const events = [];
  const page = {
    async click(ref) {
      events.push(ref);
      if (ref !== '@6') {
        throw Object.assign(new Error('page.click timed out after 813ms: Locator loc=css:#missing matched 0 elements'), {
          name: 'ElementResolutionError',
        });
      }
      return {};
    },
    evaluate: fakeDom({ elementFromPoint: hitTarget }),
    mouse: { async click(x, y) { events.push([x, y]); return {}; } },
    async snapshot() { events.push('read'); return 'Marked'; },
  };
  const driver = createDriver(page, options());
  const fallback = { point: { x: 12, y: 34 }, hitSelector: '#target' };
  assert.equal((await driver.click({ ref: '@6', ...fallback })).via, 'element');
  const result = await driver.click({ ref: 'loc=css:#missing', ...fallback });
  assert.deepEqual(events, ['@6', 'read', 'loc=css:#missing', [12, 34], 'read']);
  assert.equal(result.via, 'coordinates');
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.receipt, {});
  assert.equal(result.observation, 'Marked');
});

test('falls back for ego zero-match errors but not when an overlay intercepts input', async () => {
  let pointerClicks = 0;
  const errors = {
    '#missing': 'page.click timed out after 161ms: Selector #missing matched 0 elements',
    '#idle': 'page.click failed: Selector #idle matched 0 elements. The page has been idle for 20814ms with no DOM changes and no network requests in flight, so the target is not about to appear. Check the selector against a fresh snapshot, or use page.waitForSelector() when the element is expected later.',
    '#covered': 'page.click timed out after 502ms: Selector #covered matched 1 elements, but none can receive input; <div> intercepts pointer events',
  };
  const page = {
    async click(ref) { throw Object.assign(new Error(errors[ref]), { name: 'ElementResolutionError' }); },
    evaluate: fakeDom({ elementFromPoint: hitTarget }),
    mouse: { async click() { pointerClicks++; return {}; } },
    async snapshot() { return 'Overlay visible'; },
  };
  const driver = createDriver(page, options());
  const fallback = { point: { x: 50, y: 20 }, hitSelector: '#target' };
  for (const ref of ['#missing', '#idle']) {
    assert.equal((await driver.click({ ref, ...fallback })).exitCode, 0);
  }
  const blocked = await driver.click({ ref: '#covered', ...fallback });
  assert.equal(blocked.exitCode, 1);
  assert.equal(blocked.error.message, errors['#covered']);
  assert.equal(blocked.observation, 'Overlay visible');
  assert.equal(pointerClicks, 2);
});

test('scrolls the innermost visible match and measures its center after scrolling', async () => {
  const events = [];
  let scrolled = false;
  const outer = {
    parentElement: null,
    matches: () => false,
    querySelectorAll: () => [inner, hidden],
    getBoundingClientRect: () => ({ width: 600, height: 500 }),
  };
  const inner = {
    parentElement: outer,
    matches: () => true,
    contains: () => false,
    getBoundingClientRect() {
      const top = scrolled ? 30 : 1000;
      return { left: 20, right: 60, top, bottom: top + 20, width: 40, height: 20 };
    },
    scrollIntoView() { events.push('scroll inner'); scrolled = true; },
  };
  const hidden = { parentElement: inner, getBoundingClientRect: () => ({ width: 0, height: 0 }) };
  const page = {
    evaluate: fakeDom({
      querySelectorAll(selector) { return selector === '.wrapper' ? [outer] : [outer, inner, hidden]; },
      elementFromPoint(x, y) { assert.deepEqual([x, y], [40, 40]); return inner; },
    }, {
      window: { innerWidth: 600, innerHeight: 500 },
      getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
    }),
    async snapshot() { events.push('read'); return 'In view'; },
  };
  const driver = createDriver(page, options());
  for (const selector of ['.target', '.wrapper']) {
    scrolled = false;
    const result = await driver.scrollIntoView(selector);
    assert.equal(result.exitCode, 0, result.error?.message);
    assert.deepEqual(result.receipt, { point: { x: 40, y: 40 } });
    assert.equal(result.observation, 'In view');
  }
  assert.deepEqual(events, ['scroll inner', 'read', 'scroll inner', 'read']);
});

test('failed attempts spend the shared run budget and exhaustion touches neither page', async () => {
  let clicks = 0;
  let reads = 0;
  const budget = createRunBudget();
  const page = {
    async click() { clicks++; throw new Error('Covered by another element'); },
    async snapshot() { reads++; return 'Still covered'; },
  };
  const first = createDriver(page, { budget, intervalMs: [0, 0] });
  const second = createDriver(page, { budget, intervalMs: [0, 0] });
  for (let step = 1; step <= 100; step++) {
    const result = await (step % 2 ? first : second).click({ ref: '@1' });
    assert.equal(result.step, step);
    assert.equal(result.exitCode, 1);
    assert.equal(result.error.message, 'Covered by another element');
  }
  const result = await second.scrollIntoView('.target');
  assert.equal(result.step, null);
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 2);
  assert.equal(result.error.stage, 'budget');
  assert.deepEqual([clicks, reads], [100, 100]);
});

test('queues actions that share a run and draws a fresh interval before each one', async () => {
  const events = [];
  let releaseRead;
  let startRead;
  const reading = new Promise((resolve) => { startRead = resolve; });
  const firstRead = new Promise((resolve) => { releaseRead = resolve; });
  const page = {
    async click(ref) { events.push(ref); return {}; },
    async snapshot() { events.push('read'); return 'Done'; },
  };
  const samples = [0, 0.99999];
  const config = {
    budget: createRunBudget(), intervalMs: [20, 60], random: () => samples.shift(),
    async sleep(ms) { events.push(ms); },
  };
  const first = createDriver(page, config).click({ ref: '@1' }, {
    read() { events.push('first read'); startRead(); return firstRead; },
  });
  const second = createDriver(page, config).click({ ref: '@2' });
  await reading;
  try {
    assert.deepEqual(events, [20, '@1', 'first read']);
  } finally {
    releaseRead('First observed');
    await Promise.all([first, second]);
  }
  assert.deepEqual(events, [20, '@1', 'first read', 60, '@2', 'read']);
});

test('separate Node processes obey the same run cap, including their exit status', async (t) => {
  const { execFile } = await import('node:child_process');
  const { mkdir, mkdtemp, rm, rmdir } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { promisify } = await import('node:util');
  const scratch = new URL('../.tmp/', import.meta.url);
  const createdScratch = await mkdir(scratch, { recursive: true });
  let directory;
  t.after(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    if (createdScratch) await rmdir(scratch).catch((error) => {
      if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error;
    });
  });
  directory = await mkdtemp(fileURLToPath(new URL('budget-test-', scratch)));
  const script = `
    import { createRunBudget, createDriver } from ${JSON.stringify(new URL('./index.mjs', import.meta.url).href)};
    const budget = createRunBudget({ directory: process.argv[1] });
    let clicks = 0;
    const page = { async click() { clicks++; return {}; }, async snapshot() { return 'Read'; } };
    const driver = createDriver(page, { budget, intervalMs: [0, 0] });
    const steps = [];
    let result;
    for (let i = 0; i < Number(process.argv[2]); i++) {
      result = await driver.click({ ref: '@1' });
      if (!result.ok) break;
      steps.push(result.step);
    }
    console.log(JSON.stringify({ steps, clicks, result }));
    process.exitCode = result.exitCode;
  `;
  const run = async (count) => {
    const args = ['--input-type=module', '-e', script, directory, String(count)];
    const outcome = await promisify(execFile)(process.execPath, args).catch((error) => error);
    return { code: outcome.code ?? 0, ...JSON.parse(outcome.stdout) };
  };
  const runs = await Promise.all([run(50), run(50)]);
  assert.deepEqual(runs.map(({ code, clicks }) => [code, clicks]), [[0, 50], [0, 50]]);
  const steps = runs.flatMap((run) => run.steps).sort((a, b) => a - b);
  assert.deepEqual(steps, Array.from({ length: 100 }, (_, i) => i + 1));
  const exhausted = await run(1);
  assert.equal(exhausted.clicks, 0);
  assert.equal(exhausted.code, 2);
  assert.equal(exhausted.result.error.stage, 'budget');
});
