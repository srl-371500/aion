/* zcode-workflow
description: 华为云每日积分：锁定窗口→读卡→只做缺项→执行后不验收（由用户自行查看）；模型在发车时选择，并发不超过2
whenToUse: 每天跑华为云每日积分任务（签到、Star 鸿蒙仓、案例浏览、AI DevSpace、AI 云原生实践案例）时使用；窗口回到用户手里会自动接回，登录态掉了才会停下并提示用户扫码登录
*/
interface DailyRun {
  /** 是否已登录：grow 页出现已签到/积分数字/登录态卡片 UI，且没有「登录/注册」入口 */
  loggedIn: boolean;
  /** 未登录时页面上看到的关键文字原文，作为证据 */
  loginEvidence: string;
  /** 签到：完成 / 今天已签到 / 失败原因 */
  signIn: string;
  /** 每日 Star 鸿蒙案例仓：完成 / 失败原因 */
  starHarmony: string;
  /** 鸿蒙案例浏览：完成 / 失败原因 */
  caseBrowse: string;
  /** 体验 AI DevSpace：完成 / 失败原因 */
  devSpace: string;
  /** AI 云原生实践案例 +30：完成 / 已完成跳过 / 失败原因 */
  aidevCase: string;
  /** 任何失败项的现象与原因，逐条写；全成功写「无」 */
  issues: string;
}

interface DailyState {
  loggedIn: boolean;
  needsControl: boolean;
  points: string | null;
  signed: boolean;
  cards: Record<string, string>;
  recentDetail: string;
  allCompleted: boolean;
  issue: string;
}

interface EnvStopResult {
  /** 环境关停核查员返回：运行中总数 → 已停几个 → 终态残留（名字+原因），最多 6 行 */
  text: string;
}

phase("锁定华为云窗口（固定脚本；空间回到用户手里自动接回）");

phase("先检查是否已完成，避免重复执行");
const stateCheck = await world.run("python", ["-I", "packs/huawei-cloud-points/scripts/run_ego_state.py", "--card-parser-v2"], { timeoutMs: 150000 });
if (stateCheck.exitCode !== 0) {
  await artifact.markdown("report", "# 状态检查失败，未做领取动作\n\n" + stateCheck.stderr.slice(-1200), { title: "华为云状态检查失败", primary: true });
  return { conclusion: "只读检查失败，未重复领取。", verified: [], notCovered: ["每日任务执行", "当前积分"] };
}
const before: DailyState = JSON.parse(stateCheck.stdout.trim());
if (!before.loggedIn || before.needsControl || before.allCompleted || Object.values(before.cards).some(value => value === "读不到")) {

  phase("签到后环境关停检查（早退路径同步执行）");
  let envStopTextEarly = "（未执行环境关停检查）";
  try {
    const envStopEarly = await agent("环境关停核查员（早退）").ask<EnvStopResult>(`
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

  const conclusion = before.allCompleted
    ? "每日五项已经完成，当前 " + before.points + " 分；本次未重复领取。"
    : (!before.loggedIn || before.needsControl
      ? "未取得有效登录或控制权，未做领取动作：" + before.issue
      : "账号已登录，但任务卡未读全；停止领取，当前 " + before.points + " 分。");
  await artifact.markdown("report", "# " + conclusion + "\n\n## 积分明细\n\n" + before.recentDetail + "\n\n## 环境关停检查\n\n" + envStopTextEarly, { title: "华为云每日积分检查", primary: true });
  return { conclusion, state: before, envStop: envStopTextEarly, verified: ["固定脚本只读核对任务卡和积分明细"], notCovered: ["没有执行已完成项目", "周卡与月度任务"] };
}

phase("仅领取尚未完成的每日项目");
const daily = await agent("每日任务执行员", {
  system:
    "你是华为云每日积分任务的执行员。严格按 SOP 连续执行，不许跳步，不许编造结果。任何一项没做成，如实写原因和页面现象，不要写「已完成」。如果登录态掉了或页面卡住，立刻停止并如实报告，不要反复硬试或自行兜底绕过。",
}).ask<DailyRun>(`
你要执行华为云开发者成长中心的每日积分任务。工作区：当前仓库根目录。
固定脚本预检结果：${JSON.stringify(before)}。
已完成的卡面必须跳过；只做仍未完成的每日五项，绝不执行周卡。禁止重复 Star：每日鸿蒙仓每天换新仓。
先加载 ego-browser 技能，严格按已安装 API 操作。用预检的 spaceId / page 标签恢复现有华为云页（**以预检 JSON 里的 spaceId 和 page 为准，勿硬编码**）；不要创建新空间，不覆盖未知标签。不要结束用户还有其他业务的空间。
最小化窗口先恢复视口；用具体按钮/ref 点击，不用未经视口检查的裸坐标；限制输出，只返回任务相关字段。

**省时省 token 规则**
- 回读页面用 page.evaluate(()=>document.body.innerText) 截取需要的片段，**不要每步打整页快照**。
- 登录态预检已给出，不要重复长时间探查；每项只回读一次判据，不通才补一次，不要反复轮询。
- DevSpace 驻留 **90~100 秒即可**，不要加到 180 秒。
- 不要在执行员阶段停环境（环境关停统一由后续独立收尾阶段处理）；任何情况下绝不点「释放」。
- 不写多余日志和对照表，只回填结果字段。

第一步：只读本积木包内的 SOP（不要扩散读仓外文件）
- packs/huawei-cloud-points/docs/daily-sop.md（每日五项 SOP ＋ 实测坑）
- packs/huawei-cloud-points/docs/card5-cloud-native-sop.md（第 5 卡云原生案例九步细则）

第二步：探登录态
写一个 .mjs 脚本，用 ego-browser 打开 https://grow.developer.huaweicloud.com/ ，等 1-2 秒读一次页面文字，再等 1-2 秒读第二次。
判据：页面出现「登录/注册查看您的积分」「请先登录」「华为账号登录」或位于 auth.huaweicloud.com，且既没有积分明细/数值也没有「已签到」→ 未登录。
未登录就立刻停止：loggedIn=false，loginEvidence 写页面原文，其余字段填「未执行」。
确认已登录则一次性连续做完以下五项中所有未完成卡片（不要每卡做完就停下来询问）。

第三步：按 SOP 依次做五项，每项做完回读一次判据，再进下一项
1) 签到 +10：先点「关闭公告」关掉顶栏横幅，再点「立即签到」；如果已显示「已签到」，记「今天已签到」。
2) 每日 Star 鸿蒙案例仓 +30：必须从案例详情页进（https://harmonybp.developer.huaweicloud.com/cases → 任选今日未 Star 案例详情页 → 点页内 GitCode 仓链接 gitcode.com/harmony-practice-center/xxx → 真鼠标点击可见 Star 按钮 w>20 → 变「Starred」）。**严禁从 GitCode 组织页直接点星（组织页点星不计数）**；每日换新仓、不可取消 Star。
3) 鸿蒙案例浏览 +10：在案例中心打开任一案例详情页，停留 35 秒以上。
4) 体验 AI DevSpace +30：**只走正规链路**，grow 任务卡「去完成」真鼠标点击 → hands-on 页点「前往AI DevSpace实践」→ 选体验版「立即进入」（禁点持久化版）→ 等倒计时出现并驻留 ≥90 秒；回读 grow 卡变「已完成 1/1」。不得用直链绕过卡片埋点。
5) 体验AI云原生实践案例 +30（九步作业书，细则见 packs/huawei-cloud-points/docs/card5-cloud-native-sop.md）：
   ① grow 首页找「体验AI云原生实践案例」卡（逐字匹配，无空格、无「开发」）→ 当场取 rect 真 mouse.click「去完成」；
   ② 新开标签落 aidevbp.developer.huaweicloud.com/#tasks；
   ③ 进实践广场 → 任选一个「费用：无」的案例（**勿写死案例 ID**）；
   ④ 案例详情页停留 ≥20 秒 ＋ 滚动（让「开始实践」进视口）；
   ⑤ scrollIntoView({block:"center"}) 后取最内层 button 中心坐标真点击【开始实践】（优先 button.start-button，退路 textContent==="开始实践"），等 3.5-6 秒确认新开标签；
   ⑥ 新开 devstation/aidevspace?utm_source=aidevbp（**默认体验版，禁点持久化版**）；
   ⑦ 等「剩余时长」倒计时出现 → 驻留 90 秒；
   ⑧ 回 grow 卡回读：必须变「已完成 1/1」，或积分明细出现新行（仍 0/1 先重载一次再判，勿在延迟窗口误判）；
   ⑨ 第 9 步关环境交由后续独立收尾阶段统一处理（**收尾只许点「停止」，绝不点「释放」**）。未完成如实记录失败原因。
周卡只跳过不执行，不要触碰付费、兑换或不可逆释放按钮。

执行方式（照做，别自创）：
- 每一轮写一个独立的新 .mjs 文件（例如 .tmp/wf_day/r01.mjs），不要改旧文件重跑。
- 运行方式：ego-browser nodejs < 该文件相对路径（用文件路径，不要往命令行里塞中文参数）。
- 脚本里先判断任务空间 ownership（user 用 claimTaskSpace，agentDelegatedToUser 必须用 takeOverTaskSpace）恢复同一空间，不要新建空间。
- 页面操作后回读文字确认；不要凭「点击成功」就报完成。
- **操作间隔必须随机化**：每次点击/输入之间 sleep 一段随机时长，不要用固定值。写法：const nap=async(a=900,b=2600)=>new Promise(r=>setTimeout(r,a+Math.random()*(b-a))); 每次操作前 await nap(); 页面跳转后 await nap(2500,5000)。凡是自绘控件，先 await nap() 再点，点完必回读状态确认。

已知坑：
- SPA 按钮常需两次点击才生效。
- spotlight-guide 新手引导层会挡住所有点击，先关掉。
- 窄视口时 Star 按钮在屏幕外，需要 CDP 加宽视口。
- 点不动先查 [role=dialog] 是否遮挡。
- ego 窗口最小化时截图会失败，不要靠截图判断。
- **登录首读会误报**：页面首读顶栏可能显示「登录｜注册」，reload 一次后恢复正常。**以预检 loggedIn 为准**，不要据此中止。
- **坐标会取到包裹层**：JS 拿到的 rect 若宽度≈整张卡宽，那是按钮行的包裹层，真点击无反应；改取最内层 button 的中心坐标。点一次没反应就换元素，别在同一坐标重试。

第四步：如实填写返回结果（signIn / starHarmony / caseBrowse / devSpace / aidevCase / issues），失败项写清原因与页面现象。
`);

if (!daily.loggedIn) {

  phase("签到后环境关停检查（掉登录路径）");
  let envStopTextLogin = "（未执行环境关停检查）";
  try {
    const envStopLogin = await agent("环境关停核查员（掉登录）").ask<EnvStopResult>(`
你是华为云环境关停核查员。任务：把 DevStation 里所有运行中的环境关掉并如实回报。
工作区：当前仓库根目录。预检：${JSON.stringify(before)}（spaceId 没给就 listTaskSpaces 找「华为云 / 成长中心」相关空间恢复）。
每轮任务结束必查环境关没关，没关的顺手关；用额度干活要快，干完即关。
按 packs/huawei-cloud-points/docs/daily-sop.md「收尾：环境关停检查」节执行，重点注意两点：锁空间两态（user→claimTaskSpace；agentDelegatedToUser→必须先 takeOverTaskSpace，此态直接 claim 会触发硬崩溃）＋虚拟列表（先点「运行中 N」筛选渲染全部，再逐卡真点击停止；iframe 内只能快照 ref 真点击，每停一个重新快照取新 ref）。
**收尾红线：只许点「停止」，绝不点「释放」（释放会销毁容器环境及数据）。**
运行中 0＝完美；只剩 AI Shell 1 个＝合格（无停止钮，断连后自动休眠）——无停止钮的写进回报就收手。只在最后回读一次「运行中 N」。
不碰任务卡、不报名、不花钱、不读密钥。
返回 text ≤6 行：运行中总数→已停几个→残留（名字+原因）。`);
    envStopTextLogin = envStopLogin.text;
  } catch (e) {
    envStopTextLogin = "环境关停检查未完成：" + String(e).slice(-400);
  }

  await artifact.markdown(
    "report",
    [
      "# 今日积分任务未执行：登录态已掉",
      "",
      "页面证据：" + daily.loginEvidence,
      "",
      "需要用户扫码或验证码登录后重跑。本工作流没有代登录，也没有代过验证码。",
      "",
      "## 环境关停检查（掉登录路径）",
      "",
      envStopTextLogin,
    ].join("\n"),
    { title: "今日积分任务：未执行（登录态掉线）", description: "需要用户先登录华为云", primary: true },
  );
  return {
    conclusion: "登录态已掉，今天的积分任务没有执行；需要用户扫码登录后重跑。",
    loggedIn: false,
    loginEvidence: daily.loginEvidence,
    tasks: null,
    envStop: envStopTextLogin,
    verified: ["只读了登录状态，未做任何领取动作"],
    notCovered: ["五项积分任务", "积分明细复核"],
  };
}

phase("签到后环境关停检查（主路径收尾）");
let envStopText = "（未执行环境关停检查）";
try {
  const envStop = await agent("环境关停核查员（主路径）").ask<EnvStopResult>(`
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

await artifact.markdown(
  "report",
  [
    "# 华为云每日积分任务结果",
    "",
    "## 执行",
    "",
    "- 签到：" + daily.signIn,
    "- Star 鸿蒙仓：" + daily.starHarmony,
    "- 案例浏览：" + daily.caseBrowse,
    "- AI DevSpace：" + daily.devSpace,
    "- AI 云原生实践案例：" + daily.aidevCase,
    "- 异常：" + daily.issues,
    "",
    "## 开跑前状态（固定脚本，执行前读取）",
    "",
    "- 开跑前积分：" + (before.points ?? "读不到"),
    "- 开跑前签到：" + (before.signed ? "已签到" : "未签到"),
    "",
    "## 环境关停检查",
    "",
    envStopText,
  ].join("\n"),
  { title: "华为云每日积分任务结果", description: "今日五项执行情况（积分自行复核）", primary: true },
);

return {
  conclusion:
    "五项执行情况见报告；开跑前积分 " + (before.points ?? "读不到") + "。执行后积分未由脚本自动验收，请自行查看。",
  loggedIn: true,
  tasks: {
    signIn: daily.signIn,
    starHarmony: daily.starHarmony,
    caseBrowse: daily.caseBrowse,
    devSpace: daily.devSpace,
    aidevCase: daily.aidevCase,
    issues: daily.issues,
  },
  envStop: envStopText,
  verified: ["开跑前状态由固定脚本只读读取；执行结果来自执行员回报"],
  notCovered: ["执行后积分延迟入账复核"],
};
