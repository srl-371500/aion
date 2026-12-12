// 这段由 ego 序列化进页面；网页数据只用于匹配固定控件与回执。
export function inspectInPage({ view, arg = {}, mark, wait = false }) {
  const text = (node) => node?.innerText ?? '';
  const clean = (node) => text(node).trim();
  const all = (root, css) => [...root.querySelectorAll(css)];
  const visible = (node) => {
    const { width, height } = node.getBoundingClientRect();
    const { visibility, opacity, display } = getComputedStyle(node);
    return width > 0 && height > 0 && display !== 'none' && visibility === 'visible' && Number(opacity) > 0
      && !node.closest('[hidden], [aria-hidden="true"]')
      && (node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true);
  };
  const pointAt = (node, minWidth = 10) => {
    const r = node.getBoundingClientRect();
    const x = Math.max(0, r.left);
    const y = Math.max(0, r.top);
    const w = Math.min(window.innerWidth, r.right) - x;
    const h = Math.min(window.innerHeight, r.bottom) - y;
    return w > minWidth && h > 10 ? { x: x + w / 2, y: y + h / 2 } : null;
  };
  const control = 'button, a[href], [role="button"]';
  const enabled = (el) => !el.closest('[disabled], [aria-disabled="true"]');
  const unique = (nodes) => nodes.length === 1 ? nodes[0] : null;
  function target(nodes, minWidth, requireViewport = false) {
    const candidates = nodes.filter((el) => visible(el) && enabled(el) && el.getBoundingClientRect().width > minWidth
      && (!requireViewport || pointAt(el, minWidth)));
    const leaf = unique(candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other))));
    if (!leaf) return { found: false, matches: candidates.length };
    if (mark) {
      if (leaf.getAttribute('data-aion-card-target') !== null) return { found: false, markerInUse: true };
      leaf.setAttribute('data-aion-card-target', mark);
    }
    return { found: true, point: pointAt(leaf, minWidth) };
  }

  const body = text(document.body);
  const excerpt = (re) => body.split(/\r?\n/).filter((line) => re.test(line)).slice(0, 12).join('\n');
  const alerts = excerpt(/请先登录|登录\/注册查看|账号登录|扫码登录|验证码|实名认证|安全验证|访问受限|ERR_|未连接到互联网|无法访问此|Page budget reached/);
  const explicitBlock = excerpt(/请先登录|登录\/注册查看|请输入验证码|请完成安全验证|您还未完成实名认证|访问受限|ERR_|未连接到互联网|无法访问此/);
  const dialogNodes = all(document, '[role="dialog"], dialog[open], .el-dialog, .ant-modal').filter(visible);
  const dialog = unique(dialogNodes.filter((el) => !dialogNodes.some((other) => el !== other && el.contains(other))));
  const details = Boolean(dialog && clean(dialog.querySelector('.tiny-dialog-box__title, h2')) === '积分明细');
  const modal = { text: details ? '积分明细' : dialog ? text(dialog) : dialogNodes.map(text).join('\n'), present: dialogNodes.length > 0 };
  if (view === 'dialog') {
    const table = details ? all(dialog, 'tr, [role="row"]').filter(visible).map(text) : [];
    const lines = details ? text(dialog).split(/\r?\n/) : [];
    const rows = (table.length ? table : lines).filter((line) => /\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/.test(line));
    const loaded = details && (rows.length > 0 || lines.some((line) => /^(?:暂无数据|暂无记录)$/.test(line.trim())));
    if (wait) return Boolean(loaded || explicitBlock);
    modal.details = details;
    if (loaded) modal.rows = rows.filter((line) => line.includes('获得')).slice(0, 30);
    if (!mark) return modal;
    const safeClose = ['关闭', 'Close', '取消', '知道了', '我知道了'];
    if (/^(?:签到成功|积分明细)(?:\s|$)/.test(modal.text.trim())) safeClose.push('确定');
    const closes = dialog ? all(dialog, `${control}, .el-dialog__headerbtn, .ant-modal-close`).filter((el) => {
      const label = clean(el);
      return safeClose.includes(label) || (!label && (safeClose.includes(el.getAttribute('aria-label'))
        || el.matches('.el-dialog__headerbtn, .ant-modal-close')));
    }) : [];
    return { ...modal, ...(mark ? target(closes, 0) : {}) };
  }
  if (view === 'scene') return { text: modal.text || alerts || body.slice(0, 240), blocked: Boolean(explicitBlock) };
  if (view === 'card') {
    const matching = all(document, '.task-card').filter((el) => visible(el) && clean(el.querySelector('.card-title')) === arg.title);
    const card = unique(matching);
    const signed = arg.signIn && card && all(card, control).some((el) => visible(el) && clean(el) === '已签到');
    return {
      found: Boolean(card), text: explicitBlock || (card ? text(card) : modal.text || alerts || excerpt(/签到|DevSpace|鸿蒙|云原生|任务|积分/)),
      meta: text(card?.querySelector('.card-meta')), signed: Boolean(signed),
      blocked: Boolean(explicitBlock),
      ...(mark && card ? target(all(card, control).filter((el) => arg.buttons.includes(clean(el))), 0) : {}),
    };
  }
  const isTrial = (el) => clean(el.querySelector('.card-title')) === '体验版' || clean(el) === '体验版';
  if (view === 'trial') {
    const trials = all(document, '.card').filter((el) => visible(el) && isTrial(el));
    const trial = unique(trials);
    return { ...(mark ? target(trials, 10) : {}), selected: Boolean(trial?.matches('.card.active')),
      text: trial ? text(trial) : modal.text || alerts || excerpt(/体验版|持久化版|立即进入/), blocked: Boolean(explicitBlock) };
  }
  if (view === 'countdown') {
    const raw = body.match(/剩余时长[\s：:]*\d{1,3}:\d{2}(?::\d{2})?/)?.[0] ?? '';
    const paid = excerpt(/持久化版|付费|订购/).split('\n').find((line) =>
      /^(?:持久化版|(?:当前)?(?:版本|规格)\s*[:：]\s*持久化版|(?:确认)?(?:付费|订购))\s*$/.test(line.trim()));
    if (wait) return Boolean(raw || paid || explicitBlock);
    return { text: paid || raw || modal.text || alerts || excerpt(/剩余|体验版|持久化版/),
      ready: Boolean(raw), notTrial: Boolean(paid), blocked: Boolean(explicitBlock) };
  }
  const feeLines = (raw) => raw.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^费用\s*[:：]/.test(line));
  const freeFee = (lines) => lines.length === 1 && /^费用\s*[:：]\s*无$/.test(lines[0]);
  if (view === 'case-link') {
    const rules = {
      harmony: ['https://harmonybp.developer.huaweicloud.com', /^\/cases\/[0-9a-f]{32}\/?$/i],
      repo: ['https://gitcode.com', /^\/harmony-practice-center\/[A-Za-z0-9_.-]+\/?$/],
      cloud: ['https://aidevbp.developer.huaweicloud.com', /^\/practices\/p_[a-z0-9]+\/?$/],
    };
    const [origin, pattern] = rules[arg.kind];
    const links = new Map();
    for (const el of all(document, 'a[href]').filter(visible)) {
      let url;
      try { url = new URL(el.href); } catch { continue; }
      if (url.origin !== origin || !pattern.test(url.pathname) || url.username || url.password
        || url.search || url.hash || (arg.path && url.pathname !== arg.path)) continue;
      let raw = text(el);
      if (arg.kind === 'cloud') {
        let container = el;
        while (container && feeLines(text(container)).length === 0) container = container.parentElement;
        if (!container || container === document.body || !freeFee(feeLines(text(container)))
          || all(container, 'a[href]').some((a) => a !== el && pattern.test(new URL(a.href).pathname))) continue;
        raw = text(container);
      }
      if (!links.has(url.pathname)) links.set(url.pathname, { el, raw });
    }
    const candidates = [...links.entries()];
    const [path, match] = (arg.kind === 'repo' && candidates.length !== 1 ? null
      : candidates[(arg.offset ?? 0) % candidates.length]) ?? [];
    return { link: match ? { path } : null, ...(mark ? target(match ? [match.el] : [], 0) : {}),
      text: match ? match.raw : modal.text || alerts || excerpt(/案例|实践|费用/), blocked: Boolean(explicitBlock) };
  }
  if (view === 'star') {
    const groups = all(document, '.repo-action-group--star').filter(visible);
    const labels = (group) => all(group, '.status-btn__text, button, span, div').filter((el) =>
      /^(Star|Starred)$/.test(clean(el)) && visible(el) && pointAt(el, 20));
    const group = unique(groups.filter((el) => labels(el).length > 0));
    const possible = group ? labels(group) : [];
    const leaves = possible.filter((el) => !possible.some((other) => other !== el && el.contains(other)));
    const button = unique(leaves);
    const raw = group ? text(group) : modal.text || alerts || excerpt(/\bStar(?:red)?\b/);
    const numbers = [...raw.matchAll(/(?:^|\s)(\d{1,3}(?:,\d{3})+|\d+)(?=\s|$)/g)];
    const count = numbers.length === 1 ? Number(numbers[0][1].replaceAll(',', '')) : null;
    if (wait) return Boolean((button && count !== null) || explicitBlock);
    return { found: Boolean(button), starred: clean(button) === 'Starred', count, text: raw, blocked: Boolean(explicitBlock),
      ...(mark ? target(button && clean(button) === 'Star' ? [button] : [], 20, true) : {}) };
  }
  if (view === 'control') {
    const fee = arg.requireFree ? feeLines(body) : [];
    const selected = arg.requireTrial ? unique(all(document, '.card.active').filter(visible)) : null;
    const exact = all(document, arg.selector ?? control).filter((el) => {
      if (!arg.labels.includes(clean(el)) || (arg.requireFree && !freeFee(fee))) return false;
      if (arg.requireTrial && (!selected || !isTrial(selected) || (el.closest('.card') && !selected.contains(el)))) return false;
      if (!arg.link || (arg.link.optional && !el.matches('a[href]'))) return true;
      try {
        const url = new URL(el.href);
        return url.origin === arg.link.origin && url.pathname === arg.link.path
          && !url.username && !url.password && (arg.link.source === undefined || url.searchParams.get('utm_source') === arg.link.source);
      } catch { return false; }
    });
    const primary = arg.primary ? exact.filter((el) => el.matches(arg.primary) && visible(el) && enabled(el)) : [];
    const result = target(primary.length ? primary : exact, arg.minWidth ?? 0, arg.inView);
    return { ...result, text: modal.text || alerts || excerpt(/实践|体验版|持久化版|剩余时长|积分明细|费用|开始/), blocked: Boolean(explicitBlock) };
  }
  return { text: alerts, blocked: Boolean(explicitBlock) };
}

export function removeMarker({ selector }) {
  document.querySelector(selector)?.removeAttribute('data-aion-card-target');
}
