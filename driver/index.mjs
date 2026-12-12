import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as sleepMs } from 'node:timers/promises';

export const MAX_RUN_STEPS = 100;
const budgets = new WeakMap();

function stepReservation(directory) {
  let cursor = 0;
  if (directory === undefined) return () => cursor < MAX_RUN_STEPS ? ++cursor : null;
  if (!isAbsolute(directory)) throw new TypeError('Run budget requires an absolute scratch directory');

  // Each marker is claimed exactly once, including across separate ego processes.
  return async () => {
    while (cursor < MAX_RUN_STEPS) {
      const step = cursor + 1;
      try {
        await mkdir(join(directory, `step-${step}`));
        cursor = step;
        return step;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        cursor = step;
      }
    }
    return null;
  };
}

export function createRunBudget({ directory } = {}) {
  const reserve = stepReservation(directory);
  let tail = Promise.resolve();
  const budget = Object.freeze({});
  budgets.set(budget, (action) => {
    const result = tail.then(async () => {
      let step;
      try {
        step = await reserve();
      } catch (error) {
        return action(null, errorDetails('budget', error));
      }
      return action(step);
    });
    tail = result.catch(() => {});
    return result;
  });
  return budget;
}

function errorDetails(stage, error) {
  return { stage, message: error?.message ?? String(error) };
}

function isMissingElement(error) {
  // Ego 2.2.1 has no structured reason code for zero matches.
  return error?.name === 'ElementResolutionError'
    && /^(?:page\.click (?:failed|timed out after \d+ms): )?(?:Locator|Selector) .+? matched 0 elements(?:\.?$|\. The page has been idle for \d+ms\b)/.test(error.message);
}

function isPoint(point) {
  return [point?.x, point?.y].every((value) => Number.isFinite(value) && value >= 0);
}

async function dispatchClick(page, result, { ref, point, hitSelector }) {
  if (ref !== undefined) {
    try {
      return await page.click(ref);
    } catch (error) {
      if (!isPoint(point) || !isMissingElement(error)) throw error;
      result.locatorError = errorDetails('click', error);
    }
  }
  if (!isPoint(point) || typeof hitSelector !== 'string' || !hitSelector.trim()) {
    throw new TypeError('Coordinate click requires finite viewport coordinates and a hit selector');
  }
  result.via = 'coordinates';
  const hit = await page.evaluate(({ x, y, selector }) =>
    Boolean(document.elementFromPoint(x, y)?.closest(selector)), { x: point.x, y: point.y, selector: hitSelector });
  if (!hit) throw new Error(`Coordinates do not hit ${hitSelector}`);
  return page.mouse.click(point.x, point.y);
}

function scrollInnermost(selector) {
  const controls = 'button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])';
  const visible = (node) => {
    const { width, height } = node.getBoundingClientRect();
    const { visibility, opacity } = getComputedStyle(node);
    return width > 0 && height > 0 && visibility === 'visible' && Number(opacity) > 0
      && (node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true);
  };
  const matches = new Set();
  for (const node of document.querySelectorAll(selector)) {
    if (!visible(node)) continue;
    // A wrapper can match the selector even when only its child is actionable.
    const inner = node.matches(controls) ? [] : [...node.querySelectorAll(controls)].filter(visible);
    for (const candidate of inner.length ? inner : [node]) matches.add(candidate);
  }
  const wrappers = new Set();
  for (const node of matches) {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) wrappers.add(parent);
  }
  const leaves = [...matches].filter((node) => !wrappers.has(node));
  if (leaves.length !== 1) throw new Error(`Selector ${selector} matched ${leaves.length} innermost visible elements`);
  const [node] = leaves;
  node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = node.getBoundingClientRect();
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(window.innerWidth, rect.right);
  const bottom = Math.min(window.innerHeight, rect.bottom);
  if (left >= right || top >= bottom) throw new Error(`Selector ${selector} is outside the viewport after scrolling`);
  const point = { x: (left + right) / 2, y: (top + bottom) / 2 };
  const hit = document.elementFromPoint(point.x, point.y);
  if (!hit || (hit !== node && !node.contains(hit))) throw new Error(`Selector ${selector} is covered at the scroll point`);
  return { point };
}

function budgetStopped(result, error) {
  return {
    ...result, ok: false, exitCode: 2,
    error: error ?? { stage: 'budget', message: `Run step limit reached (${MAX_RUN_STEPS})` },
  };
}

const snapshot = (page) => page.snapshot();

async function readAfter(result, read, page) {
  try {
    const observation = await read(page);
    if (observation === undefined) throw new Error('Readback returned no observation');
    result.observation = observation;
  } catch (error) {
    const details = errorDetails('read', error);
    if (result.error) result.readError = details;
    else result.error = details;
  }
  return { ...result, ok: !result.error, exitCode: result.error ? 1 : 0 };
}

export function createDriver(page, {
  budget, resolvePage, intervalMs = [200, 500], random = Math.random, sleep = sleepMs,
} = {}) {
  const runAction = budgets.get(budget);
  if (!runAction) throw new TypeError('A shared run budget from createRunBudget() is required');
  const [min, max] = intervalMs;
  function perform(action, details, execute) {
    return runAction(async (step, budgetError) => {
      const result = { action, step, ...details, receipt: null, observation: null };
      if (step === null) return budgetStopped(result, budgetError);
      try {
        if (max > 0) await sleep(min + Math.floor(random() * (max - min + 1)));
      } catch (error) {
        return { ...result, ok: false, exitCode: 1, error: errorDetails('pace', error) };
      }
      return execute(result);
    });
  }

  function click(target, {
    popup = false, popupTimeoutMs = 5000, read = snapshot,
  } = {}) {
    return perform('click', { via: 'element', popup: null }, async (result) => {
      let wait;
      let opened;
      try {
        if (popup) {
          wait = page.waitForEvent('popup', { timeout: popupTimeoutMs }).then(
            (page) => ({ page }), (error) => ({ error: errorDetails('popup', error) }),
          );
        }
        const receipt = await dispatchClick(page, result, target);
        if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
          throw new Error('Click did not return an action receipt');
        }
        result.receipt = receipt;
      } catch (error) {
        result.error = errorDetails(wait || !popup ? 'click' : 'popup', error);
      }
      const dialog = result.receipt?.dialog;
      if (dialog) result.error = { stage: 'dialog', message: dialog.message };
      if (wait) {
        const outcome = await wait;
        opened = outcome.page;
        result.popup = opened?.label ?? null;
        if (!opened) result.error ??= outcome.error ?? { stage: 'popup', message: 'Popup wait did not return a page' };
      }
      const popups = result.receipt?.popups;
      if (!opened && popups?.length) {
        result.popup = popups.length === 1 ? popups[0].label : null;
        if (!dialog) {
          try {
            if (!result.popup) throw new Error('Click receipt did not identify a single popup');
            opened = await resolvePage?.(result.popup);
            if (!opened) throw new Error(`Popup ${result.popup} could not be read; supply resolvePage(label)`);
          } catch (error) {
            result.error ??= errorDetails('popup', error);
          }
        }
      }
      return dialog
        ? readAfter(result, (target) => target.info(), page)
        : readAfter(result, read, opened ?? page);
    });
  }

  function scrollIntoView(selector, { read = snapshot } = {}) {
    return perform('scroll', {}, async (result) => {
      try {
        result.receipt = await page.evaluate(scrollInnermost, selector);
      } catch (error) {
        result.error = errorDetails('scroll', error);
      }
      return readAfter(result, read, page);
    });
  }

  return { click, scrollIntoView };
}
