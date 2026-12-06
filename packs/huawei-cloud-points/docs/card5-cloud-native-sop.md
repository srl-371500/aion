# 第 5 卡「体验AI云原生实践案例 +30」实操 SOP

> 卡片精确名称：**`体验AI云原生实践案例`**（中间无空格、无「开发」二字）
> 分值：+30（每日 5 项之一）

## 完整九步链路

1. **匹配并点击任务卡**：在 `https://grow.developer.huaweicloud.com/` 首页找到标题严格为「体验AI云原生实践案例」的卡片，现场计算最内层「去完成」按钮中心坐标并执行真实鼠标点击（不可跨脚本缓存坐标）。
2. **确认落地广场任务页**：确认新开标签页进入 `https://aidevbp.developer.huaweicloud.com/#tasks`。
3. **选择免费案例**：进入实践广场，任选一个标注「费用：无」的案例进入详情页（**不要写死具体案例 ID**，广场案例会动态增减）。
4. **详情页停留与滚动**：在案例详情页**停留 ≥ 20 秒**，并向下滚动页面让「开始实践」按钮进入视口。
5. **真点击「开始实践」**：先执行 `scrollIntoView({ block: 'center' })`，优先取 `button.start-button`（退路为 `textContent.trim() === '开始实践'`）的最内层元素中心坐标真实点击；点完等待 3.5~6 秒检查是否弹出新标签页。
6. **进入体验版环境**：确认新开标签落入 `devstation/aidevspace?utm_source=aidevbp`（默认应为体验版；**严禁选择持久化版**）。
7. **等待倒计时并驻留**：等待页面出现「剩余时长」倒计时，在环境内**驻留 90 秒**。
8. **回读确认状态**：切回 grow 页面回读「体验AI云原生实践案例」卡片，确认变为「已完成 1/1」（若驻留刚结束仍显示 `0/1`，先重载一次页面再判，避免在延迟窗口误判）。
9. **统一关停环境**：在收尾阶段打开 DevStation「环境管理」，筛选「运行中 N」后逐卡点击**「停止」**（**绝对禁止点击「释放」**）。

---

## 关键避坑清单

- **找不到「开始实践」多因未滚动**：该按钮位于长详情页偏下方，必须先 `scrollIntoView({ block: 'center' })` 再取 `getBoundingClientRect()`。
- **点完未开新标签＝点到包裹层**：外层容器矩形往往很宽，点击无响应；务必逐层定位到最内层 `button` 或精确文本节点且保证元素宽高大于 `10×10`、位于视口内。
- **判定延迟**：驻留 90 秒后卡面可能滞后更新，先 `reload()` 一次再复核，不要直接判失败。
- **体验版 vs 持久化版**：持久化版会消耗大量核时额度，发现默认不是体验版或提示付费时立刻停机汇报。

---

## 可复用 EGO 脚本参考片段

### 1. 单脚本内接管空间（避免跨脚本崩溃）

当任务空间归属为 `agentDelegatedToUser` 时，直接调用 `taskSpace()` 会导致运行时硬停崩溃，必须先判归属再接管，且与后续页面操作放在同一脚本中：

```js
const spaces = await listTaskSpaces();
const target = spaces.find((x) => x.id === spaceId);
const task = target.ownership === 'agentDelegatedToUser'
  ? await takeOverTaskSpace(target.id)
  : target.ownership === 'user'
    ? await claimTaskSpace(target.id)
    : await taskSpace(target.id);
```

### 2. 幂等检查与最内层按钮坐标定位

```js
// 读卡面，已完成即跳过
const cardState = await page.evaluate(() => {
  const t = document.body.innerText || '';
  const i = t.indexOf('体验AI云原生实践案例');
  return i < 0 ? 'NOT_FOUND' : t.slice(i, i + 60).replace(/\n+/g, ' | ');
});
if (/已完成\s*1\/1/.test(cardState)) {
  console.log('SKIP: 本卡今日已完成');
}

// 锁最内层卡片并找视口内「去完成」中心坐标
const btnPos = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('div,section,article')].filter((el) => {
    const tx = el.innerText || '';
    const r = el.getBoundingClientRect();
    return tx.includes('体验AI云原生实践案例') && tx.includes('去完成')
      && r.height > 50 && r.height < 500;
  });
  cards.sort((a, b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height);
  const card = cards[0];
  if (!card) return null;
  for (const el of card.querySelectorAll('button,a,span,div')) {
    if ((el.textContent || '').trim() === '去完成') {
      const r = el.getBoundingClientRect();
      if (r.width > 10 && r.height > 10 && r.y > 0 && r.y < window.innerHeight) {
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
    }
  }
  return null;
});
```

### 3. 随机操作间隔

```js
const nap = async (a = 900, b = 2600) =>
  new Promise((r) => setTimeout(r, a + Math.random() * (b - a)));
```
