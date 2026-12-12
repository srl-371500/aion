/* zcode-workflow
description: 华为云每周积分：预检后只补缺项，失败隔离与终局补跑，统一收尾。
whenToUse: 手动跑每周积分，不做其他周期任务。
args:
  smoke:
    type: string
    default: "off"
    description: 填 on 只做预检和收尾，不执行卡片。
  completedNotes:
    type: string
    default: ""
    description: 已 Star 仓、两类已提 Issue、已做案例，用于去重。
*/
type Round = { next?: string; step?: number; prompt?: string; message?: string };
interface Decision { action: "retry" | "skip"; casePath?: string }
interface Receipt { status: "completed" | "pending_credit" | "failed" | "stopped"; detail: string; stop?: "login" | "security" | "network" | "payment" | "release" }
type Closing = { title: string; markdown: string };
type Settlement = { status: string; timing: Record<string, string | number | null>; record: string };
const sop = "docs/weekly-sop.md";
// Resolve the runner in the child process; the workflow sandbox has no environment API.
const launch = `const path = process.getBuiltinModule("node:path"), dir = process.env.ZCODE_WORKFLOW_DIR;
if (!dir || !path.isAbsolute(dir)) throw Error("请配置 ZCODE_WORKFLOW_DIR 为公开包 workflows 的绝对路径");
process.argv.splice(1, 0, path.join(dir, "points-runner.mjs"));
process.getBuiltinModule("node:module").runMain();`;
async function runStep<T>(op: string, timeoutMs: number, ...values: string[]): Promise<T> {
  const result = await world.run("node", ["-e", launch, "--", op, "weekly", run.id, sop, ...values], { timeoutMs });
  if (result.exitCode !== 0) throw Error(result.stderr.trim().slice(-500) || `积分入口 ${op} 退出 ${result.exitCode}`);
  return JSON.parse(result.stdout);
}
let state: Round = {}, failure = "";
phase("只读预检，只做缺项");
try {
  state = await runStep<Round>("start", 150000, args.smoke === undefined || args.smoke === "off" ? "live" : "smoke", String(args.completedNotes ?? ""));
  phase("逐张补周卡，失败不连坐");
  for (let i = 0; state.next && i < 20; i++) {
    let answer = "";
    try {
      if (state.next === "decide") answer = JSON.stringify(await agent("补跑判断 " + (i + 1)).ask<Decision>(state.prompt ?? "只返回 skip"));
      if (state.next === "weekly") answer = JSON.stringify(await agent("周卡执行 " + (i + 1)).ask<Receipt>(state.prompt ?? "不操作，返回失败"));
    } catch (error) { answer = JSON.stringify({ invocationError: String(error).slice(-500) }); }
    state = await runStep<Round>("advance", 150000, String(state.step), answer);
  }
  if (state.next) failure = "达到整轮调度上限";
} catch (error) { failure = String(error).slice(-1000) || "调度中断"; }
phase("先停环境，再记耗时与报告");
const closing = await runStep<Closing>("finish", 260000, failure);
let publishError = "";
try { await artifact.markdown("report", closing.markdown, { title: closing.title, primary: true }); }
catch (error) { publishError = String(error).slice(-1000) || "报告存储失败"; }
const result = await runStep<Settlement>("settle", 15000, publishError);
return { ...result, conclusion: publishError ? "报告未发布，正文保存在运行记录。" : failure ? "调度中断，详情见报告。" : state.message };
