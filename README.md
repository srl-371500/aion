# AION

把重复网页任务拆成独立的站点积木包（`packs/<site>/`）。脚本处理只读检查和可重复动作，AI 依据现场回执判断是否继续、换法、跳过或停下。没有共享站点执行引擎。

## 前置条件

1. 安装并运行 [ego-browser](https://lite.ego.app)，在专用任务空间手动登录目标站点。AION 不保存账号或密码。
2. 安装 Python 3.10 或更新版本（只读预检包装脚本使用）。
3. 将 AION 作为工作目录；用 ZCode 加载编排单，或用能读取 `SKILL.md` 并调用 `ego-browser` 的 AI 客户端。

## 文件清单

| 文件或目录 | 用途 |
|---|---|
| [`SKILL.md`](SKILL.md) | AI 客户端通用入口与硬停条件 |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | 新增站点包与脱敏规范 |
| [`packs/huawei-cloud-points/README.md`](packs/huawei-cloud-points/README.md) | 本站点配置、退出码与详细文件清单 |
| [`packs/huawei-cloud-points/docs/`](packs/huawei-cloud-points/docs/) | 公开每日/每周 SOP 与点击、计数等避坑说明 |
| [`packs/huawei-cloud-points/scripts/`](packs/huawei-cloud-points/scripts/) | 只读预检入口、解析模块与五卡入口 |
| [`packs/huawei-cloud-points/workflows/`](packs/huawei-cloud-points/workflows/) | ZCode 每日、每周编排单与执行器 |

通用驱动 `driver/`、五卡入口 `scripts/cards/` 与新版编排已合入本目录；验证范围见站点包说明。

## 快速开始

- **ZCode**：在仓库根目录加载 `packs/huawei-cloud-points/workflows/huawei-cloud-daily-points.dwf.ts`，每周任务用同目录的 `huawei-cloud-weekly-points.dwf.ts`。
- **其他 AI 客户端**：先读 [`SKILL.md`](SKILL.md) 和 [站点包说明](packs/huawei-cloud-points/README.md)，再运行 `python -I packs/huawei-cloud-points/scripts/run_ego_state.py --card-parser-v2`，按对应 SOP 补缺并收尾。

## 环境变量与退出码

预检无需必填配置。`EGO_BROWSER_CLI` 指定 CLI，`HUAWEI_SPACE_NAME` 指定任务空间，`HUAWEI_ACCOUNT_ID` 提供可选的预期账号文本。可选安检与全部变量见[包内配置表](packs/huawei-cloud-points/README.md#可选环境变量)。敏感值只从运行环境读取，不写入文档、示例或日志。

预检 `4` / `missing_space` 表示没有匹配的可用任务空间，不等同于 `5` / `needs_control`；`7` / `security_blocked` 表示安检拦停，不应继续做卡。完整含义看[预检退出码](packs/huawei-cloud-points/README.md#状态脚本参数与退出码)。

## 四条硬停机红线

1. 未登录、验证码或身份验证：停下做卡，交人工；不代登录或绕过验证。
2. 涉及付费、下单、兑换、升配或持久化版：停下，不自行确认。
3. 不可逆销毁或越权：环境收尾**只点「停止」**，不点「释放」，也不操作公钥。
4. 敏感数据外泄：凭据、签名链接、网络地址和个人信息不得进入报告；只保留脱敏字段。

页面改版时根据可见目标与业务回执决定是否换法，不按固定次数试点。详见 [ego-browser 避坑指南](packs/huawei-cloud-points/docs/ego-pitfalls.md)。

## 许可证

MIT，见 [LICENSE](LICENSE)。
