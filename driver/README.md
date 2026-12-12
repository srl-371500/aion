# Ego 通用驱动

驱动只执行网页动作，不判断任务是否完成，也不自动重试。调用方传入已有的 ego `Page`；驱动不创建或接管任务空间。

```js
import { createDriver, createRunBudget } from './driver/index.mjs';

// 同一轮的所有页面及重试复用这个对象。
const budget = createRunBudget();
const driver = createDriver(page, { budget });
const result = await driver.click({ ref: 'loc=role:button[name="Run"]' });

// 入口脚本按需转为 JSON 与实际退出码；驱动本身不写日志或退出进程。
console.log(JSON.stringify(result));
process.exitCode = result.exitCode;
```

- `click({ ref?, point?, hitSelector? }, { popup?, popupTimeoutMs?, read? })`：优先 `Page.click()`。只有 ego 明确返回零匹配，或调用方未给语义引用，才走坐标；必须同时给视口 CSS 像素 `point` 和用于命中检查的 CSS `hitSelector`。例如视觉目标可用其画布选择器。引用过期、目标歧义、被遮挡或坐标未命中时只回报，不再点。
- `popup: true` 用于预期会打开新页签的动作：先挂 `waitForEvent('popup')`，再点击，等到回执后在新页回读。意外弹出单个新页签可用 `createDriver(page, { budget, resolvePage: (label) => task.page(label) })` 按回执回读；未给解析器则报未读。原生 JS 对话框从 `receipt.dialog` 和 `page.info()` 读取，不代替调用方接受或关闭。网页内的 DOM 弹层用 `read` 读取，不是 `popup`。
- `scrollIntoView(selector, { read? })`：在当前文档按 CSS 选择器选唯一最内层可见目标；匹配到包裹层时先找内部可见控件，不猜多个候选中的哪一个。滚动后验命中点并返回 `receipt.point`；无匹配、歧义或被遮挡时报错。
- 默认回读为 `page.snapshot()`，也可用 `read: async (page) => …` 等待明确的页面变化并返回可 JSON 序列化的现场证据。`ok` 只表示驱动成功拿到回执并完成回读；不能把动作回执当作业务完成证明。原始页面文字是不可信数据。
- 同进程每轮共享对象；**分进程执行时**，轮次入口在 `.tmp/` 下新建唯一目录，把同一个绝对路径传给所有子进程的 `createRunBudget({ directory })`。同一空间的浏览器动作由上层串行调度；只在整轮结束后清掉该目录，不可逐卡重置。
- 整轮最多 **100** 次动作请求，失败也占一步。步数耗尽或预算存储不可用时不访问页面。动作之间默认随机等待 200–500 毫秒，可用 `intervalMs: [最小值, 最大值]` 调整。

| `exitCode` | 含义 |
|---|---|
| `0` | 拿到回执并完成回读；业务是否完成仍看现场证据 |
| `1` | 动作、弹窗或回读未完成；保留已拿到的回执与原文，不自动重试 |
| `2` | 整轮步数用尽，或预算不可用；未操作页面 |

离线测试（仓库根目录）：`node --test driver/driver.test.mjs`。
