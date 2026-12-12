// 只有积分明细弹窗的可见「当前积分」字段是余额来源。
const pointsDialogInPage = (action) => {
  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    return el.getClientRects().length > 0 && style.visibility === 'visible'
      && style.display !== 'none' && Number(style.opacity || '1') > 0
      && el.getAttribute?.('aria-hidden') !== 'true' && !el.hidden;
  };
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((el) => isVisible(el)
    && el.querySelector('.tiny-dialog-box__title')?.innerText.trim() === '积分明细');
  if (action === 'visible') return dialogs.length > 0;
  if (action === 'closed') return dialogs.length === 0;
  if (action === 'close') {
    const ambiguous = [];
    for (const dialog of dialogs) {
      const buttons = [...dialog.querySelectorAll('button[aria-label="Close"]')].filter(isVisible);
      if (buttons.length === 1) buttons[0].click();
      else ambiguous.push(buttons.length);
    }
    if (ambiguous.length) throw new Error(`「积分明细」关闭按钮数量：${ambiguous.join(', ')}`);
    return dialogs.length > 0;
  }
  if (dialogs.length !== 1) throw new Error(`可见「积分明细」弹窗数量：${dialogs.length}`);

  const [dialog] = dialogs;
  const labels = [...dialog.querySelectorAll('.current-points')].filter(isVisible);
  const points = labels.length === 1
    ? labels[0].innerText.trim().match(/^当前积分\s*[:：]?\s*(\d{1,7})$/)?.[1] ?? null
    : null;
  const issue = labels.length !== 1 ? `弹窗内「当前积分」字段数量：${labels.length}`
    : points === null ? '弹窗内「当前积分」格式不符' : '';
  const rawDetail = dialog.innerText.split('\n').filter((x) => /获得|调整/.test(x) && /\+\d+/.test(x)).slice(0, 10).join('\n');
  return { points, issue, rawDetail };
};

export async function readBalance(page, { openDetails, waitForProbe, sanitizeText }) {
  const result = { points: null, issue: '', rawDetail: '', closeFailed: false };
  const errorText = (error) => sanitizeText(String(error?.message || error)).slice(0, 200);
  try {
    const alreadyOpen = await page.evaluate(pointsDialogInPage, 'visible');
    if (!alreadyOpen && !await openDetails()) {
      result.issue = '未找到可点击的「积分明细」';
    } else {
      await page.waitForFunction(pointsDialogInPage, 'visible', { timeout: 5000 });
      await waitForProbe(page);
      Object.assign(result, await page.evaluate(pointsDialogInPage, 'read'));
    }
  } catch (error) {
    result.issue = '「积分明细」读取失败：' + errorText(error);
  } finally {
    try {
      const closeClicked = await page.evaluate(pointsDialogInPage, 'close');
      if (closeClicked) await page.waitForFunction(pointsDialogInPage, 'closed', { timeout: 5000 });
    } catch (error) {
      result.closeFailed = true;
      result.points = null;
      result.issue = [result.issue, '「积分明细」关闭失败：' + errorText(error)].filter(Boolean).join('；');
    }
  }
  return result;
}

// 收尾只接收同一空间的有效探针余额，不从报告或卡片文字猜值。
export function balanceFromProbe(state, { exitCode, stopped = false, pinned } = {}) {
  const spaceId = state?.spaceId == null ? '' : String(state.spaceId).trim();
  const pinnedId = pinned == null ? '' : String(pinned).trim();
  if (exitCode !== 0 || stopped || state?.needsControl || state?.status !== 'ok' || state.loggedIn !== true
    || !spaceId || (pinned !== undefined && spaceId !== pinnedId)) return null;
  return typeof state.points === 'string' && /^\d{1,7}$/.test(state.points) ? state.points : null;
}
