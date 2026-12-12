import { cardEntry, isMain, command } from './runtime.mjs';
import { openHarmonyCase } from './harmony-browse.mjs';

const card = { id: 'harmony-star', title: 'Star一个鸿蒙案例代码仓' };

export function run(options) {
  return cardEntry(card, options, async (flow) => {
    const { page: detail, path: casePath } = await openHarmonyCase(flow, { rotate: true });
    const { link } = await flow.read(detail, '读详情页仓链接', 'case-link', { kind: 'repo' });
    if (!link) throw Error('详情页没有唯一的 GitCode 案例仓链接');
    const { page: repo } = await flow.click(detail, '从详情页进 GitCode 仓', 'case-link', { kind: 'repo', path: link.path });
    await flow.route(repo, '确认 GitCode 仓而非组织页', { origin: 'https://gitcode.com', path: link.path });
    await flow.waitView(repo, '等可见的仓库 Star 控件', 'star');
    const before = await flow.read(repo, 'Star 前读状态', 'star');
    const star = { before: before.count, after: null, delta: null, starred: before.starred };
    if (!before.found || before.starred || before.count === null) return { status: 'not_confirmed', criterion: { casePath, star } };
    await flow.click(repo, '真点击可见 Star', 'star');
    await flow.dwell(900, 2600);
    const after = await flow.read(repo, 'Star 后读状态', 'star');
    star.after = after.count;
    star.delta = after.count === null ? null : after.count - before.count;
    star.starred = after.starred;
    if (!after.starred || star.delta !== 1) return { status: 'not_confirmed', criterion: { casePath, star } };
    const verified = await flow.verify();
    return { ...verified, criterion: { ...verified.criterion, casePath, star } };
  });
}

if (isMain(import.meta.url)) await command(import.meta.url, card.id);
