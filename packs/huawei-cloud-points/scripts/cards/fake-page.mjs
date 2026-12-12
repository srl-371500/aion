// 不替换驱动，在 ego Page/TaskSpace 边界提供一棵最小的离线 DOM。
export const GROW = 'https://grow.developer.huaweicloud.com/';
export const daily = ['每日签到', '体验 AI DevSpace', '每日浏览一个鸿蒙案例', 'Star一个鸿蒙案例代码仓', '体验AI云原生实践案例'];

class Element {
  constructor(tag, text, attrs, children) {
    Object.assign(this, { tag, text, attrs, children });
    this.rect = { left: 1400, top: 75, width: 40, height: 24, ...attrs.rect };
    for (const child of children) child.parentElement = this;
  }
  get hidden() { return this.attrs.hidden === true; }
  get innerText() { return [this.text, ...this.children.filter((x) => !x.hidden).map((x) => x.innerText)].filter(Boolean).join('\n'); }
  get textContent() { return this.innerText; }
  get href() { return new URL(this.attrs.href, globalThis.location.href).href; }
  matches(selector) {
    return selector.split(',').some((part) => {
      let rest = part.trim();
      const tag = rest.match(/^[\w-]+/);
      if (tag) {
        if (tag[0] !== this.tag) return false;
        rest = rest.slice(tag[0].length);
      }
      const classes = this.attrs.class?.split(' ') ?? [];
      while (rest) {
        const cls = rest.match(/^\.([\w-]+)/);
        const attr = rest.match(/^\[([\w-]+)(?:="([^"]*)")?\]/);
        if (cls && classes.includes(cls[1])) rest = rest.slice(cls[0].length);
        else if (attr && this.getAttribute(attr[1]) !== null && (attr[2] === undefined || this.getAttribute(attr[1]) === attr[2])) rest = rest.slice(attr[0].length);
        else return false;
      }
      return true;
    });
  }
  closest(selector) { return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null); }
  querySelectorAll(selector) { return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  getAttribute(name) { return this.attrs[name] === undefined ? null : String(this.attrs[name]); }
  setAttribute(name, value) { this.attrs[name] = value; }
  removeAttribute(name) { delete this.attrs[name]; }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  checkVisibility() { return !this.hidden && !this.parentElement?.closest('[hidden]'); }
  getBoundingClientRect() {
    const { left, top, width, height } = this.rect;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  scrollIntoView() { this.rect.top = 75; }
}

export function h(tag, text = '', attrs = {}, ...children) { return new Element(tag, text, attrs, children); }

export function fixture(screen, { driverModule, routes = {}, random = () => 0.5, casePath } = {}) {
  let elapsed = 0;
  let next = 1;
  const pages = new Map();
  // Remains inspectable so cleanup tests can distinguish owned and pre-existing pages.
  const closed = [];
  function create(label, url = 'about:blank') {
    const page = {
      label,
      url: async () => url,
      goto: async (target) => { url = target; mounts(); },
      reload: async () => { screen.reload?.(); mounts(); },
      close: async () => { closed.push(label); pages.delete(label); },
      info: async () => ({ dialog: screen.native ?? null }),
      dismissDialog: async () => { screen.native = null; },
      waitForEvent: () => new Promise((resolve, reject) => { page.popup = { resolve, reject }; }),
      waitForFunction: async (fn, arg) => {
        if (await page.evaluate(fn, arg)) return true;
        screen.wait?.();
        mounts();
        if (!await page.evaluate(fn, arg)) throw Error('Timeout waiting for page state');
        return true;
      },
      evaluate: async (fn, arg) => {
        globalThis.document = doc;
        globalThis.location = new URL(url);
        globalThis.window = { innerWidth: 1695, innerHeight: 1050 };
        globalThis.getComputedStyle = () => ({ visibility: 'visible', opacity: '1', display: 'block' });
        try { return fn(arg); } finally {
          delete globalThis.document;
          delete globalThis.location;
          delete globalThis.window;
          delete globalThis.getComputedStyle;
        }
      },
      click: async (ref) => click(doc.querySelector(ref.replace(/^loc=css:/, ''))),
      mouse: { click: async (x, y) => click(doc.elementFromPoint(x, y), true) },
    };
    let doc;
    const mounts = () => {
      const route = url === GROW ? screen.body : routes[url];
      const body = route?.() ?? h('body');
      doc = {
        body,
        querySelectorAll: (selector) => body.querySelectorAll(selector),
        querySelector: (selector) => body.querySelector(selector),
        elementFromPoint: (x, y) => body.querySelectorAll('[data-aion-card-target]').find((node) => {
          const r = node.getBoundingClientRect();
          return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
        }) ?? null,
      };
    };
    async function click(el, mouse = false) {
      if (!el) throw Error('fixture: target not found');
      const popup = page.popup;
      page.popup = null;
      const action = el.attrs.action ?? (el.attrs.href ? { url: el.attrs.href } : null);
      const state = typeof action === 'function' ? action({ elapsed, mouse }) : action;
      let opened;
      if (state?.popup) {
        opened = create(`p${++next}`, new URL(state.popup, url).href);
        popup?.resolve(opened);
      } else {
        popup?.reject(Error('No popup in receipt'));
      }
      if (state?.url) url = new URL(state.url, url).href;
      mounts();
      return { dialog: screen.native, popups: opened ? [{ label: opened.label }] : [] };
    }
    pages.set(label, page);
    mounts();
    return page;
  }
  const grow = create('p1', GROW);
  const task = {
    page: (label) => pages.has(label) ? { ...pages.get(label) } : undefined,
    newPage: async () => create(`p${++next}`),
  };
  return {
    options: { grow, task, driverModule, casePath, random, sleep: async (ms) => { elapsed += ms; } },
    elapsed: () => elapsed,
    pages,
    closed,
  };
}

export function card(index, state, button) {
  return h('section', '', { class: 'task-card' },
    h('h3', daily[index], { class: 'card-title' }), h('p', state, { class: 'card-meta' }), button);
}

const growDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });

export function creditRow(index, amount, balance, time = '12:30') {
  const date = growDate.format(new Date());
  return h('tr', '', {}, ...[daily[index], '获得', `+${amount}`, String(balance), `${date} ${time}`].map((value) => h('td', value)));
}

export function pointDetails(screen, rows, field = 'details') {
  return [h('button', '积分明细', { action: () => { screen[field] = true; } }),
    ...(screen[field] ? [h('div', '', { role: 'dialog' }, h('h2', '积分明细', { class: 'tiny-dialog-box__title' }),
      rows.length ? h('table', '', {}, h('tbody', '', {}, ...rows)) : h('p', '暂无记录'),
      h('button', '', { 'aria-label': 'Close', action: () => { screen[field] = false; } }))] : [])];
}

export function signInPage() {
  const screen = { signed: false, dialog: null, details: false, points: 2410 };
  screen.body = () => h('body', '', {}, h('p', `我的积分 ${screen.points}`),
    card(0, '', h('button', screen.signed ? '已签到' : '签到', { action: () => {
      screen.signed = true;
      screen.points = 2420;
      screen.dialog = '签到成功\n+10';
    } })),
    ...(screen.dialog ? [h('div', screen.dialog, { role: 'dialog' },
      h('button', '关闭', { action: () => { screen.dialog = null; } }))] : []),
    ...pointDetails(screen, screen.signed ? [creditRow(0, 10, screen.points)] : []));
  return screen;
}
