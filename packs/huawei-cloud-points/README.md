# 华为云开发者成长中心积分积木包 (`huawei-cloud-points`)

本积木包用于自动化检查并执行华为云开发者成长中心（`https://grow.developer.huaweicloud.com/`）的每日与每周积分任务，保持「只读预检 → 连续补缺 → 环境只停不释 → 一次汇报」闭环。

## 覆盖范围

- **每日 5 张卡（合计 110 分）**：每日签到（+10）、体验 AI DevSpace（+30）、每日浏览一个鸿蒙案例（+10）、Star 一个鸿蒙案例代码仓（+30）、体验AI云原生实践案例（+30）
- **每周 4 张卡（合计 270 分）**：每周 Star 一个 Agent 开发实践中心代码仓（+50）、每周给 Agent 仓提 Issue（+60）、每周实践一次鸿蒙案例（+100）、给 AI 云原生开发实践中心提 Issue（+60）

## 前置条件

1. 已安装并运行 `ego-browser`。
2. 已在 `ego-browser` 的任务空间中手动登录华为云账号（及 GitCode 绑定，用于 Star / Issue 类任务）。
3. 已安装 Python 3（用于调用 `scripts/run_ego_state.py`）。

## 可选环境变量（零必填配置）

默认情况下**无需设置任何环境变量**，脚本会自动查找 `ego-browser`、识别华为云任务空间并按通用页面判据检测登录态。若需要显式指定，可使用以下可选环境变量：

| 变量名 | 说明 | 默认行为 |
|---|---|---|
| `EGO_BROWSER_CLI` | `ego-browser` 可执行文件路径 | 自动从 `PATH` 或标准安装目录查找 |
| `HUAWEI_SPACE_NAME` | 指定 EGO 任务空间名称（或前缀） | 自动匹配包含华为云 / 成长中心标签的任务空间 |
| `HUAWEI_ACCOUNT_ID` | 指定期望核对的账号标识文本 | 通过通用登录态与页面元素判断，不绑定特定账号 |

## 运行方式

### 方式一：ZCode 一键编排（推荐，核心实测环境）

确保仓库位于工作区根目录，在 ZCode 中直接运行：

- 每日积分：`packs/huawei-cloud-points/workflows/huawei-cloud-daily-points.dwf.ts`
- 每周积分：`packs/huawei-cloud-points/workflows/huawei-cloud-weekly-points.dwf.ts`

### 方式二：其他 AI 客户端通用执行（Qoder / Claude Code / Codex / Antigravity 等）

1. 先运行只读状态检查脚本获取当前登录态与卡片完成情况：
   ```bash
   python -I packs/huawei-cloud-points/scripts/run_ego_state.py --card-parser-v2
   ```
2. 按需阅读对应 SOP：
   - 每日任务：`docs/daily-sop.md`
   - 第 5 卡云原生案例细则：`docs/card5-cloud-native-sop.md`
   - 每周任务：`docs/weekly-sop.md`
3. **连续执行指引**：若预检显示已登录且无阻塞异常，跳过已完成项，一次性连续执行全部未完成项并在结尾统一检查关停开发环境，最后输出一份完整结果报告（不要每完成一张卡就暂停询问）。建议按「一张卡合并为一个脚本」执行，减少多次重连与快照带来的往返耗时。

### 状态脚本参数与退出码

`scripts/run_ego_state.py` 支持 `--card-parser-v2`（默认已启用，兼容历史命令）与 `-h` / `--help`（查看用法）；若传入额外未知参数，脚本会在 `stderr` 温和提示并忽略，不会中断执行。

| 退出码 | 含义与动作 |
|---|---|
| `0` | 已登录且状态读取成功（按输出 JSON 的 `allCompleted` 与卡片状态补缺） |
| `1` | 未找到 `ego-browser`（可设 `EGO_BROWSER_CLI` 后重试） |
| `2` | 断网或页面加载超时（立即停机） |
| `3` | 未登录或登录失效（立即停机，交人工登录） |
| `4` / `5` | 未找到任务空间 / 需人工接管空间（立即停机） |
| `6` | 其他预检解析异常（立即停机） |

## 四条硬停机红线

- **未登录 / 掉登录**：立即停止并提示用户手动扫码或登录。
- **页面结构不符 SOP**：立即停止并如实贴出页面文本，不自创路径。
- **涉及花钱 / 下单 / 兑换 / 持久化付费版**：立即停止并上报用户。
- **环境收尾红线**：只点「停止」，**绝不点「释放」**。
