import { cardEntry, isMain, command } from './runtime.mjs';

const card = { id: 'sign-in', title: '每日签到', signIn: true };

export function run(options) {
  return cardEntry(card, options, async (flow) => {
    await flow.click(flow.grow, '签到', 'card', { buttons: ['签到', '立即签到'] }, { semantic: true, signIn: true });
    await flow.wait(flow.grow, '等待签到卡面刷新', (title) => [...document.querySelectorAll('.task-card')].some((el) =>
      el.querySelector('.card-title')?.innerText.trim() === title
      && [...el.querySelectorAll('button, [role="button"]')].some((button) => button.innerText.trim() === '已签到')), card.title, 5000)
      .catch((error) => {
        if (error.name !== 'TimeoutError' && !/waitForFunction.*tim(?:ed out|eout)|^Timeout waiting for page state/i.test(error.message)) throw error;
      });
    await flow.closeModal(flow.grow, '读毕关闭签到弹窗');
    const { current: after, reloaded } = await flow.readback((state) => !state.signed);
    return { status: 'pending_credit', criterion: { signed: after.signed, count: after.count, reloaded } };
  });
}

if (isMain(import.meta.url)) await command(import.meta.url, card.id);
