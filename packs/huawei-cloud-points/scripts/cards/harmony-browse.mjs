import { cardEntry, isMain, command, growDay } from './runtime.mjs';

const card = { id: 'harmony-browse', title: '每日浏览一个鸿蒙案例' };
export const harmonyOrigin = 'https://harmonybp.developer.huaweicloud.com';

export async function openHarmonyCase(flow, { rotate = false } = {}) {
  const page = await flow.newPage();
  await flow.goto(page, `${harmonyOrigin}/cases`);
  await flow.route(page, '确认鸿蒙案例列表', { origin: harmonyOrigin, path: '/cases' });
  await flow.wait(page, '等鸿蒙案例链接', () => [...document.querySelectorAll('a[href]')].some((el) =>
    /^\/cases\/[0-9a-f]{32}\/?$/i.test(new URL(el.href).pathname)));
  const { link } = await flow.read(page, '选鸿蒙案例', 'case-link', { kind: 'harmony', path: flow.casePath, offset: rotate ? growDay() : 0 });
  if (!link) throw Error('列表未找到对应的可见鸿蒙案例');
  const opened = await flow.click(page, '打开鸿蒙案例详情', 'case-link', { kind: 'harmony', path: link.path });
  await flow.route(opened.page, '确认鸿蒙案例详情', { origin: harmonyOrigin, path: link.path });
  return { page: opened.page, path: link.path };
}

export function run(options) {
  return cardEntry(card, options, async (flow) => {
    const { page } = await openHarmonyCase(flow);
    await flow.wait(page, '等案例正文', () => document.body?.innerText?.trim().length > 0);
    await flow.dwell(30000, 38000);
    return flow.verify();
  });
}

if (isMain(import.meta.url)) await command(import.meta.url, card.id);
