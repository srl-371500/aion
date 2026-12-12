import { cardEntry, isMain, command } from './runtime.mjs';

const card = { id: 'devspace', title: '体验 AI DevSpace' };

export async function stayInWorkspace(flow, page, source) {
  const origin = 'https://devstation.developer.huaweicloud.com';
  await flow.route(page, '确认工作台来源', { origin });
  flow.keep(page); // 容器仅由整轮的统一收尾停；只关本卡的中间页。
  await flow.route(page, '确认体验工作台', { origin, path: '/aidevspace', source });
  await flow.waitView(page, '等剩余时长', 'countdown', {}, 30000);
  const workspace = await flow.read(page, '工作台倒计时', 'countdown');
  if (workspace.notTrial || !workspace.ready) throw Error('工作台未确认是体验版倒计时');
  await flow.dwell(90000);
}

export function run(options) {
  return cardEntry(card, options, async (flow) => {
    const { page: hub } = await flow.click(flow.grow, '从成长中心进实践中心', 'card', { buttons: ['去完成'] }, { popup: true, scroll: true });
    await flow.route(hub, '确认实践中心', { origin: 'https://hands-on-agent.developer.huaweicloud.com', path: '/', hash: '#tasks' });
    const { page: dev } = await flow.click(hub, '前往AI DevSpace实践', 'control', {
      selector: 'a[href]', labels: ['前往AI DevSpace实践'], inView: true, minWidth: 10,
      link: { origin: 'https://developer.huaweicloud.com', path: '/devspace', source: 'officeagent' },
    }, { popup: true });
    await flow.route(dev, '确认版本选择页', { origin: 'https://developer.huaweicloud.com', path: '/devspace', source: 'officeagent' });
    await flow.click(dev, '选择体验版', 'trial', {}, { scroll: true });
    const selected = await flow.read(dev, '确认体验版已选中', 'trial');
    if (!selected.selected) throw Error('体验版未处于 card active 选中态');
    const { page: workspace } = await flow.click(dev, '进入选中的体验版', 'control', { labels: ['立即进入'], requireTrial: true }, { semantic: true });
    await stayInWorkspace(flow, workspace, 'officeagent');
    return flow.verify();
  });
}

if (isMain(import.meta.url)) await command(import.meta.url, card.id);
