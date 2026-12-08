# AION

把「每天重复点一遍」的网页任务拆成可独立插拔的站点乐高积木包（Lego Packs），交给浏览器与 AI 稳定跑完。

## 架构定位：无引擎乐高积木包

AION 不造通用抽象引擎，也不做离线假驱动测试。仓库采用「极简根基建 + 按站点自含积木包（`packs/<site>/`）」结构：

- **每个站点一个独立目录**：包内自含说明、编排工作流、只读状态检查脚本与公开脱敏 SOP。
- **增删零耦合**：扩展新网站时直接复制一个积木包目录替换内容即可，不修改任何共享核心代码，也不会影响其他站点。
- **双层运行支持**：
  - **推荐 ZCode（核心实测环境）**：在 ZCode 中直接运行 `packs/<site>/workflows/*.dwf.ts` 一键编排单（预检、分步执行、早退与收尾关环境已完整串联）。
  - **跨客户端通用层**：不绑定特定客户端。Qoder、Claude Code、Codex、Antigravity 等具备浏览器驱动能力的 AI 客户端，可直接读取根目录 `SKILL.md`、站点 `docs/` SOP 与 `scripts/` 只读预检脚本执行完整流程。

## 前置依赖

1. **已安装并运行的 [ego-browser](https://lite.ego.app)**：提前在专用浏览器任务空间中手动完成目标站点登录（AION 不保存任何账号密码）。
2. **Python 3**：用于运行积木包内的只读状态检查包装脚本（如 `run_ego_state.py`）。
3. **AI 客户端或工作流宿主**：推荐 ZCode；或任意支持读取 `SKILL.md` 并调用 `ego-browser` 的 AI 客户端。

## 目录结构

```text
.
├── LICENSE
├── .gitignore
├── README.md                     # 仓库总览、前置条件与运行方式
├── SKILL.md                      # 通用 Agent 技能入口（含连续闭环指令与红线）
├── CONTRIBUTING.md               # 如何复制积木包扩展新站点与开源脱敏规范
└── packs/
    └── huawei-cloud-points/      # 华为云开发者成长中心积分积木包
        ├── README.md             # 本站点说明、可选环境变量与运行指引
        ├── workflows/            # ZCode 推荐一键编排单（每日 / 每周）
        ├── scripts/              # 零必填配置的只读状态检查脚本
        └── docs/                 # 公开脱敏 SOP（每日 / 每周 / 第 5 卡案例）
```

## 首个积木包：`packs/huawei-cloud-points/`

覆盖华为云开发者成长中心积分任务：

- **每日 5 张卡（合计 110 分）**：每日签到（+10）、体验 AI DevSpace（+30）、每日浏览一个鸿蒙案例（+10）、Star 一个鸿蒙案例代码仓（+30）、体验AI云原生实践案例（+30）。
- **每周 4 张卡（合计 270 分）**：每周 Star 一个 Agent 开发实践中心代码仓（+50）、每周给 Agent 仓提 Issue（+60）、每周实践一次鸿蒙案例（+100）、给 AI 云原生开发实践中心提 Issue（+60）。

## 快速开始

- **ZCode 用户**：确保 `ego-browser` 已登录目标站点后，在仓库根目录直接加载并运行 `packs/huawei-cloud-points/workflows/huawei-cloud-daily-points.dwf.ts`（或每周工作流）。
- **其他 AI 客户端（Qoder / Claude Code / Codex / Antigravity 等）**：让 Agent 阅读根目录 `SKILL.md` 与 `packs/huawei-cloud-points/README.md`，运行 `python -I packs/huawei-cloud-points/scripts/run_ego_state.py --card-parser-v2` 读状态，按 `docs/` 中的 SOP 连续完成所有缺项并收尾汇报。

## 四条硬停机红线

任何时候遇到以下情况，自动化必须**立即停机并如实汇报**，绝不允许自行猜测绕过：

1. **未登录或登录态失效**：进入登录页、需要验证码，或无法确认有效登录态时交由人工处理。
2. **涉及花钱、下单、兑换或付费版本**：任何下单、兑换代金券、升级或持久化版付费资源操作一律停报。
3. **不可逆销毁或越权操作**：云端环境收尾**只许点「停止」，绝不点「释放」**；禁止删除、退订、注销或操作公钥。
4. **敏感数据外泄**：禁止输出凭据、完整签名 URL 或个人信息，报告仅输出脱敏白名单字段。

按钮或卡片小幅改版时，先校验可见性，再按语义试探 1–2 个同域入口；仍无法确认时停报。详见 [`ego-browser` 避坑指南](packs/huawei-cloud-points/docs/ego-pitfalls.md)。

## 许可证

MIT，详见 [LICENSE](LICENSE)。
