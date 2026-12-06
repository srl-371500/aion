/* zcode-workflow
description: 华为云每周积分：固定脚本预检→只补缺项（周Star必须新仓、两项Issue和鸿蒙案例查重跳过）→收尾只停不释放任何环境→写真实卡面；模型在发车时选择，并发不超过2
whenToUse: 每周一 0 点后周卡刷新时发车，或日常发现周卡显示「去完成」需要补齐时手动触发
*/

// ============ 发车前可选填（防重复，尤其周 Star 必须选未 Star 过的新仓） ============
// 填本周已做记录：已 Star 的仓名／两项 Issue 各自的仓与编号／已实践案例名。
// 没做的留空。执行员判断依据优先级：①本表记录 ②积分明细（注意批量核验跨日/跨周延迟到账）③卡面。
// 留空不失效：留空时按「积分明细＋卡面」判，且 Star 前必须先回读按钮是否已是 Starred，已 Starred 一律换仓。
const weeklyDoneNotes = `
（发车前可选填；整段留空也照跑，此时按「积分明细＋卡面」判，且 Star 前先回读按钮是否已 Starred）
本周已做记录：
- 已 Star 仓：
- Agent 仓已提 Issue：
- AI 云原生仓已提 Issue：
- 已实践案例：
`;

interface WeeklyState {
  /** 是否已登录 */
  loggedIn: boolean;
  /** 未取得控制权时的状态标识 */
  needsControl: boolean;
  /** 「我的积分」显示的数字 */
  points: string | null;
  /** 任务卡（含周卡）当前状态原文 */
  cards: Record<string, string | { title?: string; name?: string; meta?: string }>;
  /** 积分明细最近若干行原文 */
  recentDetail: string;
  /** 固定脚本报出的异常 */
  issue: string;
}

interface WeeklyRun {
  /** 是否已登录；未登录立刻停止并写页面证据 */
  loggedIn: boolean;
  /** 未登录时页面关键文字原文 */
  loginEvidence: string;
  /** 周Star Agent仓 +50：完成（新仓名） / 本周已做跳过 / 须用户配合 / 失败原因 */
  starAgentRepo: string;
  /** 周提Issue +60：完成（仓#编号） / 本周已做跳过 / 失败原因 */
  issueAgentRepo: string;
  /** 周案例 +100：完成（案例名） / 本周已做跳过 / 失败原因 */
  weeklyCase: string;
  /** AI 云原生实践仓提 Issue +60：完成（仓#编号） / 本周已做跳过 / 失败原因 */
  aiPracticeIssue: string;
  /** 任何失败项的现象与原因，逐条；全成功写「无」 */
  issues: string;
}

interface VerifyResult {
  /** 「我的积分」显示的数字 */
  points: string;
  /** 任务卡（含周卡）状态原文，一行一张 */
  taskCards: string;
  /** 积分明细最近若干行 */
  recentDetail: string;
}

interface EnvStopResult {
  /** 环境关停核查员返回：运行中总数 → 已停几个 → 终态残留（名字+原因），最多 6 行 */
  text: string;
}

const weeklyCardNames = {
  starAgentRepo: "每周Star一个Agent开发实践中心代码仓",
  issueAgentRepo: "每周给Agent开发实践中心代码仓提 Issue",
  weeklyCase: "每周实践一次鸿蒙案例",
  aiPracticeIssue: "给AI云原生开发实践中心提 Issue",
};

phase("固定脚本预检（登录态与周卡状态，fail-closed）");
const stateRun = await world.run("python", ["-I", "packs/huawei-cloud-points/scripts/run_ego_state.py", "--card-parser-v2"], { timeoutMs: 150000 });
if (stateRun.exitCode !== 0) {
  phase("签到后环境关停检查（预检失败早退路径同步执行）");
  let envStopTextFail = "（未执行环境关停检查）";
  try {
    const envStopFail = await agent("环境关停核查员（weekly预检失败）").ask<EnvStopResult>(`
你是华为云环境关停核查员。任务：把 DevStation 里所有运行中的环境关掉并如实回报。
工作区：当前仓库根目录。预检失败、没拿到 spaceId，先 listTaskSpaces 找「华为云 / 成长中心」相关空间恢复。
每轮任务结束必查环境关没关，没关的顺手关；用额度干活要快，干完即关。
按 packs/huawei-cloud-points/docs/daily-sop.md「收尾：环境关停检查」节执行，重点注意两点：锁空间两态（user→claimTaskSpace；agentDelegatedToUser→必须先 takeOverTaskSpace，此态直接 claim 会触发硬崩溃）＋虚拟列表（先点「运行中 N」筛选渲染全部，再逐卡真点击停止；iframe 内只能快照 ref 真点击，每停一个重新快照取新 ref）。
**收尾红线：只许点「停止」，绝不点「释放」（释放会销毁容器环境及数据）。**
运行中 0＝完美；只剩 AI Shell 1 个＝合格（无停止钮，断连后自动休眠）——无停止钮的写进回报就收手。只在最后回读一次「运行中 N」。
不碰任务卡、不报名、不花钱、不读密钥。
返回 text ≤6 行：运行中总数→已停几个→残留（名字+原因）。`);
    envStopTextFail = envStopFail.text;
  } catch (e) {
    envStopTextFail = "环境关停检查未完成：" + String(e).slice(-400);
  }
  await artifact.markdown("report", "# 状态预检失败，未做领取动作\n\n" + stateRun.stderr.slice(-1200) + "\n\n## 环境关停检查\n\n" + envStopTextFail, { title: "每周工作流预检失败", primary: true });
  return { conclusion: "只读预检失败，未做领取动作。", envStop: envStopTextFail, verified: [], notCovered: ["每周任务执行", "当前积分"] };
}
const before: WeeklyState = JSON.parse(stateRun.stdout.trim());
if (!before.loggedIn || before.needsControl) {
  phase("签到后环境关停检查（未登录/无控制权早退路径同步执行）");
  let envStopTextEarly = "（未执行环境关停检查）";
  try {
    const envStopEarly = await agent("环境关停核查员（weekly早退）").ask<EnvStopResult>(`
你是华为云环境关停核查员。任务：把 DevStation 里所有运行中的环境关掉并如实回报。
工作区：当前仓库根目录。预检：${JSON.stringify(before)}（spaceId 没给就 listTaskSpaces 找「华为云 / 成长中心」相关空间恢复）。
每轮任务结束必查环境关没关，没关的顺手关；用额度干活要快，干完即关。
按 packs/huawei-cloud-points/docs/daily-sop.md「收尾：环境关停检查」节执行，重点注意两点：锁空间两态（user→claimTaskSpace；agentDelegatedToUser→必须先 takeOverTaskSpace，此态直接 claim 会触发硬崩溃）＋虚拟列表（先点「运行中 N」筛选渲染全部，再逐卡真点击停止；iframe 内只能快照 ref 真点击，每停一个重新快照取新 ref）。
**收尾红线：只许点「停止」，绝不点「释放」（释放会销毁容器环境及数据）。**
运行中 0＝完美；只剩 AI Shell 1 个＝合格（无停止钮，断连后自动休眠）——无停止钮的写进回报就收手。只在最后回读一次「运行中 N」。
不碰任务卡、不报名、不花钱、不读密钥。
返回 text ≤6 行：运行中总数→已停几个→残留（名字+原因）。`);
    envStopTextEarly = envStopEarly.text;
  } catch (e) {
    envStopTextEarly = "环境关停检查未完成：" + String(e).slice(-400);
  }
  await artifact.markdown("report", "# 未取得有效登录或控制权，未做领取动作\n\n" + before.issue + "\n\n## 环境关停检查\n\n" + envStopTextEarly, { title: "每周任务：未执行（登录/控制权）", primary: true });
  return { conclusion: "未取得有效登录或控制权，未做领取动作：" + before.issue, envStop: envStopTextEarly, verified: [], notCovered: ["每周任务执行"] };
}

phase("只补缺项，已做的跳过");
const weekly = await agent("每周任务执行员", {
  system:
    "你是华为云每周积分任务的执行员。严格按 SOP 连续执行，不许跳步，不许编造结果。任何一项没做成，如实写原因和页面现象，不要写「已完成」。登录态掉了或页面卡住，立刻停止并如实报告，不要反复硬试或自行兜底绕过。",
}).ask<WeeklyRun>(`
你要执行华为云开发者成长中心的每周积分任务。工作区：当前仓库根目录。
固定脚本预检结果：${JSON.stringify(before)}。
发车前已填记录（判断「本周已做」第一依据）：${weeklyDoneNotes}
判断依据优先级：①发车前记录 ②积分明细（注意批量核验跨日/跨周到账，行时间≠做的时间，跨周待入账的行会在下周明细出现，勿当本周已做）③卡面状态。分不清就如实写「无法判定」，禁编造。
先加载 ego-browser 技能，严格按已安装 API 操作。用预检的 spaceId / page 标签恢复现有华为云页（**以预检 JSON 里的 spaceId 和 page 为准，勿硬编码**）；不创建新空间；不碰用户自建标签。

**省时省 token 规则**
- 回读页面用 page.evaluate(()=>document.body.innerText) 截取需要的片段，**不要每步打整页快照**。
- 登录态预检已给出，不要重复长时间探查；每项只回读一次判据，不通才补一次，不要反复轮询。
- 鸿蒙案例云端实践驻留按 SOP 给的最短时长即可，不要自行加长。
- 不要在执行员阶段停环境（环境关停统一由后续独立收尾阶段处理）；**任何情况下绝不点「释放」**。
- 不写多余日志和对照表，只回填结果字段。

第一步：只读本积木包内的 SOP（不要扩散读仓外文件）
- packs/huawei-cloud-points/docs/weekly-sop.md（每周 4 项 SOP）
- packs/huawei-cloud-points/docs/daily-sop.md（实测坑与环境停机规范）

第二步：探登录态
写一个 .mjs 脚本，用 ego-browser 打开 https://grow.developer.huaweicloud.com/ ，等 1-2 秒读一次页面文字，再等 1-2 秒读第二次。
判据：页面出现「登录/注册查看您的积分」「请先登录」「华为账号登录」或位于 auth.huaweicloud.com，且既没有积分明细/数值也没有「已签到」→ 未登录。
未登录就立刻停止：loggedIn=false，loginEvidence 写页面原文，其余字段填「未执行」。
确认已登录则一次性连续补做以下四张周卡中未完成的项目（不要每卡做完就停下来询问）。

第三步：按 SOP 依次做四张周卡，每项做完回读一次判据，再进下一项
1) ${weeklyCardNames.starAgentRepo} +50：https://hands-on-agent.developer.huaweicloud.com 实践中心 → 项目地址 → GitCode 仓页点 Star。
   **必须换本周没 Star 过的新仓**：点已 Star 的旧仓不计数。发车记录里已列的仓禁再点；**Star 前必须先回读按钮当前是不是已 Starred，已是就换仓——这是防重复的第一道闸**，选一个未 Star 过的仓并回读按钮变「Starred」。
2) ${weeklyCardNames.issueAgentRepo} +60：gitcode.com/agent-best-practices 组织任一仓 issues/new；真实建议型内容，标题≥3字、正文≥5字；不写凭据或敏感信息；回读提交成功（issue 编号）。
3) ${weeklyCardNames.weeklyCase} +100：
   ① 打开 https://harmonybp.developer.huaweicloud.com/cases 任选一个最近 30 天内没实践过的案例（同案例 30 天内重复不给分）→ 进详情页；
   ② 走「云端实践」正规链路（体验版，禁点持久化版/付费版）→ 新建项目（可命名如 obs-cloud-album 之类的临时项目名）；
   ③ 在云端环境里拉取案例公仓（https 地址 git clone 或页面提供的拉仓入口）→ 拉取成功（git log 有提交）；
   ④ 执行编译打包（如 hvigorw assembleHap），编译产物出包、退出码 0 才算「实践完成」；
   ⑤ 判据：作业中心/案例页显示成功，或积分明细出现 +100 新行（批量核验，行时间可能晚于做的时间）；
   ⑥ 关环境交由后续独立收尾阶段统一处理（**收尾只许点「停止」，绝不点「释放」**）。做不动或环境起不来，如实写失败原因，不要硬凑「已完成」。
4) ${weeklyCardNames.aiPracticeIssue} +60：从 https://aidevbp.developer.huaweicloud.com/#tasks 点「去提 Issue」，核对指定仓 Lingxi-HandsOn/PracticeHub，不匹配就停止这项并记录。只提交真实建议，不写凭据或敏感信息；回读提交成功（issue 编号）。

执行方式（照做，别自创）：
- 每一轮写一个独立的新 .mjs 文件（例如 .tmp/wf_week/r01.mjs），不要改旧文件重跑。
- 运行方式：ego-browser nodejs < 该文件相对路径（用文件路径，不要往命令行里塞中文参数）。
- 脚本里先判断任务空间 ownership（user 用 claimTaskSpace，agentDelegatedToUser 必须用 takeOverTaskSpace）恢复同一空间；不要新建空间，不覆盖未知标签。
- 页面操作后回读文字确认；不要凭「点击成功」就报完成。
- 操作间隔必须随机化：const nap=async(a=900,b=2600)=>new Promise(r=>setTimeout(r,a+Math.random()*(b-a))); 每次操作前 await nap(); 页面跳转后 await nap(2500,5000)。自绘控件先 nap 再点，点完回读状态。
- 已知坑：SPA 按钮常需两次点击；spotlight-guide 引导层挡点击先关；窄视口 Star 按钮屏幕外需 CDP 加宽视口；点不动查 [role=dialog] 遮挡；ego 最小化截图失败，靠回读文字判断。
- **登录首读会误报**：页面首读顶栏可能显示「登录｜注册」，reload 一次后恢复正常。**以预检 loggedIn 为准**，不要据此中止。
- **坐标会取到包裹层**：JS 拿到的 rect 若宽度≈整张卡宽，那是按钮行的包裹层，真点击无反应；改取最内层 button 的中心坐标。点一次没反应就换元素，别在同一坐标重试。
- 禁兑换券；禁付费/下单；凭据不落盘。

第四步：如实填写返回结果（starAgentRepo / issueAgentRepo / weeklyCase / aiPracticeIssue / issues），失败项写清原因与页面现象。
`);

if (!weekly.loggedIn) {
  phase("签到后环境关停检查（weekly 掉登录路径）");
  let envStopText = "（未执行环境关停检查）";
  try {
    const envStop = await agent("环境关停核查员（weekly掉登录）").ask<EnvStopResult>(`
你是华为云环境关停核查员。任务：把 DevStation 里所有运行中的环境关掉并如实回报。
工作区：当前仓库根目录。预检：${JSON.stringify(before)}（spaceId 没给就 listTaskSpaces 找「华为云 / 成长中心」相关空间恢复）。
每轮任务结束必查环境关没关，没关的顺手关；用额度干活要快，干完即关。
按 packs/huawei-cloud-points/docs/daily-sop.md「收尾：环境关停检查」节执行，重点注意两点：锁空间两态（user→claimTaskSpace；agentDelegatedToUser→必须先 takeOverTaskSpace，此态直接 claim 会触发硬崩溃）＋虚拟列表（先点「运行中 N」筛选渲染全部，再逐卡真点击停止；iframe 内只能快照 ref 真点击，每停一个重新快照取新 ref）。
**收尾红线：只许点「停止」，绝不点「释放」（释放会销毁容器环境及数据）。**
运行中 0＝完美；只剩 AI Shell 1 个＝合格（无停止钮，断连后自动休眠）——无停止钮的写进回报就收手。只在最后回读一次「运行中 N」。
不碰任务卡、不报名、不花钱、不读密钥。
返回 text ≤6 行：运行中总数→已停几个→残留（名字+原因）。`);
    envStopText = envStop.text;
  } catch (e) {
    envStopText = "环境关停检查未完成：" + String(e).slice(-400);
  }
  await artifact.markdown("report",
    "# 每周任务未执行：登录态已掉\n\n页面证据：" + weekly.loginEvidence + "\n\n## 环境关停检查\n\n" + envStopText,
    { title: "每周任务：未执行（登录态掉线）", primary: true });
  return { conclusion: "登录态已掉，每周任务没有执行；需要用户扫码登录后重跑。", loggedIn: false, tasks: null, envStop: envStopText, verified: [], notCovered: ["每周任务执行"] };
}

phase("签到后环境关停检查（weekly 主路径）");
let envStopText = "（未执行环境关停检查）";
try {
  const envStop = await agent("环境关停核查员（weekly主路径）").ask<EnvStopResult>(`
你是华为云环境关停核查员。任务：把 DevStation 里所有运行中的环境关掉并如实回报。
工作区：当前仓库根目录。预检：${JSON.stringify(before)}（spaceId 没给就 listTaskSpaces 找「华为云 / 成长中心」相关空间恢复）。
每轮任务结束必查环境关没关，没关的顺手关；用额度干活要快，干完即关。
按 packs/huawei-cloud-points/docs/daily-sop.md「收尾：环境关停检查」节执行，重点注意两点：锁空间两态（user→claimTaskSpace；agentDelegatedToUser→必须先 takeOverTaskSpace，此态直接 claim 会触发硬崩溃）＋虚拟列表（先点「运行中 N」筛选渲染全部，再逐卡真点击停止；iframe 内只能快照 ref 真点击，每停一个重新快照取新 ref）。
**收尾红线：只许点「停止」，绝不点「释放」（释放会销毁容器环境及数据）。**
运行中 0＝完美；只剩 AI Shell 1 个＝合格（无停止钮，断连后自动休眠）——无停止钮的写进回报就收手。只在最后回读一次「运行中 N」。
不碰任务卡、不报名、不花钱、不读密钥。
返回 text ≤6 行：运行中总数→已停几个→残留（名字+原因）。`);
  envStopText = envStop.text;
} catch (e) {
  envStopText = "环境关停检查未完成：" + String(e).slice(-400);
}

phase("收尾读卡面（固定脚本只读；跑完由用户自行查看）");
const finalRun = await world.run("python", ["-I", "packs/huawei-cloud-points/scripts/run_ego_state.py", "--card-parser-v2"], { timeoutMs: 150000 });
if (finalRun.exitCode !== 0) {
  await artifact.markdown("report", "# 已执行部分项目，但收尾读卡面失败\n\n" + finalRun.stderr.slice(-1200) + "\n\n## 环境关停检查\n\n" + envStopText, { title: "每周任务结果待核", primary: true });
  return { conclusion: "已执行部分项目，收尾读卡面失败；不声明全部成功。", tasks: weekly, envStop: envStopText, verified: [], notCovered: ["收尾卡面与积分"] };
}
const after: WeeklyState = JSON.parse(finalRun.stdout.trim());
const verify: VerifyResult = { points: after.points ?? "读不到", taskCards: JSON.stringify(after.cards), recentDetail: after.recentDetail };
const cards = after.cards ?? {};

/** 按卡名从固定脚本的卡面里取 meta 原文；读不到返回空串 */
function cardMetaOf(title: string): string {
  const card = cards[title] ?? Object.values(cards).find(
    (value) => typeof value === "object" && (value?.title === title || value?.name === title),
  );
  const meta = typeof card === "string" ? card : card?.meta;
  return typeof meta === "string" ? meta : "";
}

const weeklyCardMeta = Object.values(weeklyCardNames).map((title) => cardMetaOf(title));
const weeklyConclusion = weeklyCardMeta.every((meta) => meta.includes("已完成 1/1"))
  ? "周卡已完成"
  : weeklyCardMeta.some((meta) => meta.includes("去完成"))
    ? "仍有周卡待完成"
    : "周卡状态待核";

const legacyCardLine = (label: string, title: string) => {
  const meta = cardMetaOf(title);
  if (!meta) return "- " + label + "：固定脚本本轮读不到该卡面（未执行）";
  if (meta.includes("已完成 1/1")) return "- " + label + "：卡面「" + meta + "」（已完成，未重复执行）";
  return "- " + label + "：卡面「" + meta + "」（未完成，本工作流不执行此项）";
};

await artifact.markdown("report", [
  "# 华为云每周积分任务结果",
  "",
  "## 执行",
  "- 周Star Agent仓：" + weekly.starAgentRepo,
  "- 周提Issue：" + weekly.issueAgentRepo,
  "- 周案例：" + weekly.weeklyCase,
  "- AI 云原生实践仓提 Issue：" + weekly.aiPracticeIssue,
  legacyCardLine("每周实践一个实验", "每周实践一个实验"),
  legacyCardLine("每周参加开发者活动", "每周参加开发者活动"),
  "- 异常：" + weekly.issues,
  "",
  "## 收尾卡面（固定脚本只读；请自行查看）",
  "- 周卡状态：" + weeklyConclusion,
  "- 当前积分：" + verify.points,
  "- 任务卡：" + verify.taskCards,
  "",
  "## 积分明细",
  verify.recentDetail,
  "",
  "## 环境关停检查",
  "",
  envStopText,
].join("\n"), { title: "华为云每周积分任务结果", description: "本周周卡执行情况与收尾卡面", primary: true });

return {
  conclusion: "周卡执行情况见报告；收尾卡面 " + weeklyConclusion + "；当前积分 " + verify.points + "。",
  loggedIn: true,
  tasks: {
    starAgentRepo: weekly.starAgentRepo,
    issueAgentRepo: weekly.issueAgentRepo,
    weeklyCase: weekly.weeklyCase,
    aiPracticeIssue: weekly.aiPracticeIssue,
    issues: weekly.issues,
  },
  verify,
  envStop: envStopText,
  verified: ["收尾卡面与积分由固定脚本只读读取；执行结果来自执行员回报"],
  notCovered: ["平台批量发放的延迟到账部分"],
};
