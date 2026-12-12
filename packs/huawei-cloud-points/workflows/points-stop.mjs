const host = 'https://devstation.developer.huaweicloud.com';
const workspace = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.origin === host && /^\/aidevspace\/?$/.test(parsed.pathname);
  } catch { return false; }
};

// Ego snapshots include the cross-origin environment frame. Never infer a stop
// target from a sibling, a naked coordinate, or a substring such as「释放」。
function controls(snapshot, pattern, roles = 'button') {
  const result = [];
  const lines = snapshot.split(/\r?\n/);
  const node = new RegExp(`^(\\s*)(?:${roles})(?: "([^"]*)")? \\[ref=(\\d+)[,\\]](.*)$`);
  for (const [index, line] of lines.entries()) {
    const match = node.exec(line);
    if (!match || /\[disabled\]|\[aria-disabled=true\]|不可用/.test(match[4])) continue;
    const child = lines[index + 1]?.match(/^(\s+)text "([^"]+)"\s*$/);
    const label = match[2] ?? (child && child[1].length > match[1].length ? child[2] : '');
    if (label && pattern.test(label)) result.push({ ref: `ref=${match[3]}`, label });
  }
  return result;
}

function environmentFrame(snapshot) {
  const lines = snapshot.split(/\r?\n/);
  const frames = [];
  for (const [index, line] of lines.entries()) {
    const match = /^(\s*)iframe(?:\s|$)/.exec(line);
    if (!match) continue;
    let end = index + 1;
    while (end < lines.length && (!lines[end].trim() || lines[end].match(/^\s*/)[0].length > match[1].length)) end++;
    const contents = lines.slice(index + 1, end).join('\n');
    if (/共\s*\d+\s*个环境/.test(contents)) frames.push(contents);
  }
  return frames.length === 1 ? frames[0] : '';
}

function state(snapshot) {
  const frame = environmentFrame(snapshot);
  const counts = controls(frame, /^运行中\s*\d+$/, 'button|tab');
  const labels = [...new Set([...frame.matchAll(/(?:text |button |tab )"运行中\s*(\d+)"/g)].map((match) => Number(match[1])))];
  const candidates = new Set([...labels, ...counts.map(({ label }) => Number(label.match(/\d+/)[0]))]);
  return { frame, counts, count: candidates.size === 1 ? [...candidates][0] : null };
}

export async function stopEnvironments(browser, { spaceId, ownedPages = [] } = {}) {
  if (!Number.isSafeInteger(spaceId)) return '未核实：预检未锁定空间，不猜、不接管其他空间。';
  const spaces = await browser.listTaskSpaces();
  const space = spaces.find((item) => item.id === spaceId);
  if (!space) return '未核实：已锁定空间不再存在；未新建、未停止。';
  const task = space.ownership === 'agent' ? await browser.taskSpace(space.id)
    : space.ownership === 'agentDelegatedToUser' ? await browser.takeOverTaskSpace(space.id)
    : space.ownership === 'user' ? await browser.claimTaskSpace(space.id) : null;
  if (!task) return '未核实：既有积分空间不可操作；未停止。';
  const tabs = await task.tabs();
  const workspaces = tabs.filter((tab) => workspace(tab.url));
  if (!workspaces.length) return '未核实：既有积分空间没有 DevStation 管理入口；未为收尾启动环境。';
  const tab = workspaces.find((item) => ownedPages.includes(item.label)) ?? workspaces[0];
  const page = tab.label ? task.page(tab.label) : await task.adopt(tab.page);
  const snapshot = () => page.snapshot({ scope: 'full_page' });
  const click = (control) => page.click(control.ref, { label: `点击${control.label}` });
  let view = await snapshot();
  if (state(view).count === null) {
    const open = controls(view, /^环境管理$/);
    if (open.length !== 1) return '未核实：没有唯一的「环境管理」按钮；未停止。';
    await click(open[0]);
    for (let i = 0; i < 5; i++) {
      view = await snapshot();
      if (state(view).count !== null) break;
      await page.waitForTimeout(700);
    }
  }
  const initial = state(view);
  if (initial.count === null) return '未核实：管理列表未给出运行中数量；未停止。';
  let count = initial.count;
  if (count > 0) {
    if (initial.counts.length !== 1) return `运行中 ${count}：未找到唯一的「运行中」筛选；未停止。`;
    await click(initial.counts[0]);
    await page.waitForTimeout(700);
  }
  // Loop cannot exceed the initially observed population. Every action re-resolves its ref.
  let reason = '';
  for (let i = 0; i < initial.count && i < 10 && count > 0; i++) {
    view = await snapshot();
    const filtered = state(view);
    if (filtered.count !== count) { reason = '；筛选后计数无法核对，未继续停止'; break; }
    let frame = filtered.frame;
    let buttons = controls(frame, /^停止$/, 'button|menuitem');
    if (!buttons.length) {
      const menus = controls(frame, /^更多操作$/);
      if (menus.length === 1) {
        await click(menus[0]);
        frame = state(await snapshot()).frame;
        buttons = controls(frame, /^停止$/, 'button|menuitem');
      }
    }
    if (!buttons.length) {
      reason = count === 1 && /\bAI Shell\b/.test(frame) && !controls(frame, /^更多操作$/).length ? '；仅见 AI Shell，无停止按钮' : '；没有可明确定位的停止按钮';
      break;
    }
    const receipt = await click(buttons[0]);
    if (receipt?.dialog) {
      await page.dismissDialog();
      reason = '；出现原生弹框，未替用户确认';
      break;
    }
    // Wait for the list to confirm the previous stop before touching another ref.
    let updated = null;
    for (let n = 0; n < 6; n++) {
      await page.waitForTimeout(1000);
      view = await snapshot();
      updated = state(view).count;
      if (updated !== null && updated < count) break;
    }
    if (updated === null || updated >= count) { reason = '；停止后未观察到运行数减少'; break; }
    count = updated;
  }
  if (!reason && count > 0) reason = '；达到关停检查上限，仍有残留';
  if (count === 0 || reason === '；仅见 AI Shell，无停止按钮') {
    for (const tab of tabs.filter((item) => ownedPages.includes(item.label) && item.openedBy === 'agent')) {
      try { await task.page(tab.label).close(); }
      catch { reason += `；本轮临时页 ${tab.label} 未能关闭`; }
    }
  }
  return `运行中 ${initial.count} → ${count}，已确认停止 ${initial.count - count}${reason}。`;
}
