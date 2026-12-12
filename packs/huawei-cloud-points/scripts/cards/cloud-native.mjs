import { cardEntry, isMain, command } from './runtime.mjs';
import { stayInWorkspace } from './devspace.mjs';

const card = { id: 'cloud-native', title: '体验AI云原生实践案例' };
const origin = 'https://aidevbp.developer.huaweicloud.com';

export function run(options) {
  return cardEntry(card, options, async (flow) => {
    const { page: hub } = await flow.click(flow.grow, '从成长中心进云原生实践中心', 'card', { buttons: ['去完成'] }, { popup: true, scroll: true });
    await flow.route(hub, '确认云原生实践中心', { origin, path: '/', hash: '#tasks' });
    const { page: plaza } = await flow.click(hub, '进入实践广场', 'control', {
      labels: ['实践广场'], selector: 'a[href], button, [role="button"]',
      link: { origin, path: '/practices', optional: true },
    });
    await flow.route(plaza, '确认实践广场', { origin, path: '/practices' });
    await flow.wait(plaza, '等广场案例', () => /费用/.test(document.body?.innerText ?? ''));
    const { link } = await flow.read(plaza, '选免费案例', 'case-link', { kind: 'cloud', path: flow.casePath });
    if (!link) throw Error('未找到明确标注「费用：无」的案例');
    const { page: detail } = await flow.click(plaza, '打开免费案例详情', 'case-link', { kind: 'cloud', path: link.path });
    await flow.route(detail, '确认免费案例详情', { origin, path: link.path });
    await flow.wait(detail, '等案例正文和开始实践', () => (document.body?.innerText?.trim().length ?? 0) > 0
      && [...document.querySelectorAll('button')].some((el) => el.innerText.trim() === '开始实践'));
    await flow.dwell(20000, 30000);
    const { page: workspace } = await flow.click(detail, '滚至并点击开始实践', 'control', {
      labels: ['开始实践'], selector: 'button', primary: 'button.start-button', requireFree: true, minWidth: 10,
    }, { popup: true, popupTimeoutMs: 6000, scroll: true });
    await stayInWorkspace(flow, workspace, 'aidevbp');
    return flow.verify();
  });
}

if (isMain(import.meta.url)) await command(import.meta.url, card.id);
