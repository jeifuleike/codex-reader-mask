# Linear + AI 产品经理控制面板与云端单飞队列接入指南

本文档用于说明如何在**任意新电脑**上快速接入本仓库的「**AI 产品经理（Linear MCP）+ Linear 可视化看板 + 云服务器 OpenHands 单飞队列**」控制面板，以及首次初始化与私有运维侧对接的参考契约。

> 云服务器 OpenHands 容器部署模板与 GitHub 门禁（`CI` / `AI Review` / `Auto Merge` / 高危变更守卫）见 `deploy/openhands/` 与 [GIT_AUTOMATION.md](GIT_AUTOMATION.md)；工程红线见根目录 [AGENTS.md](../AGENTS.md)。

---

## 1. 整体架构（4 层解耦）

```text
[你（决策与审批）]
   │  提需求方向 / 浏览看板进度 / 放行高危 PR
   ▼
[本地 AI 产品经理（任意支持 Linear MCP 的客户端，如 Antigravity）]
   │  读源码 → 规划 Roadmap & Milestones → 拆原子 Issue（含文件边界与 Blocked by 依赖）
   │  按需巡检进度、诊断失败原因、把确认好的任务移入 Todo 发车
   ▼
[Linear（免费版全功能：可视化驾驶舱 + 单一真相源）]
   │  状态列：Backlog → Todo → In Progress → In Review → Done
   │  原生 GitHub 双向同步：PR 打开/合并自动流转状态
   ▼
[私有云服务器执行层（OpenHands + 外部串行队列与 PR Webhook）]
   │  定时轮询 Linear Todo + PR 合并后唤醒，严格一次只跑 1 个无阻塞任务
   ▼
[GitHub 云端门禁（CI + AI Review + High-Risk Guard + Auto Merge）]
   └─ 低危全绿自动 Squash 合并并推进下一棒；命中高危自动暂停等待人工确认
```

---

## 2. 换一台新电脑：3 分钟接入控制面板

无需重新配置云服务器，也不需要在本机保存任何云服务器密钥：

### 2.1 查看进度与审批（零安装）
- **看产品规划与实时进度**：浏览器或手机 App 登录 Linear，打开 `Codex Reader Mask` 项目看板（`Board` 看流水线列，`Roadmap` / `Milestones` 看版本完成度）。
- **审批高危 PR**：在 GitHub 网页端或 GitHub Mobile App 审查带 `needs-human` 标签的 PR，确认无误后直接点 **Squash and merge** 或添加 `human-approved` 标签放行。

### 2.2 接入本地 AI 产品经理（MCP 客户端）
1. 克隆仓库并安装依赖：
   ```bash
   git clone https://github.com/<你的用户名>/codex-reader-mask.git
   cd codex-reader-mask
   pnpm install
   ```
2. 使用任意支持 Linear MCP 的 AI 客户端打开本仓库（参考 [Linear 官方 MCP 文档](https://linear.app/docs/mcp)；以 Antigravity 为例，可在插件市场搜索安装官方 Linear 插件并完成 OAuth 登录授权）。
3. 授权完成后，即可直接用自然语言指挥 AI 管理整个开发队列：
   - **提新想法**：“设计一下 xxx 功能，评估优先级和拆单方案（先不建单）。”
   - **批量排期**：“按这个方案建进 Linear 的 `Backlog`，串好 `Blocked by` 依赖。”
   - **发车执行**：“把 `v3.2` 推进 `Todo` 开始自动开发。”
   - **进度巡检 / 排障**：“汇报下当前 Linear 看板和 PR 进度；如果有 `needs-human` 卡住，帮我查下原因。”

---

## 3. 首次初始化 Linear 工作区（免费版全功能）

Linear **Free Plan** 已完整支持 Personal API Key、Webhooks 与 GitHub 双向同步，无需付费：

1. **创建工作区与 Team**：
   - 登录 [linear.app](https://linear.app) 创建 Team（例如 Key 设为 `P`）及 Project（`Codex Reader Mask`）。
   - 保持 5 列工作流：`Backlog` → `Todo` → `In Progress` → `In Review` → `Done`。
   - 新建控制标签 `needs-human`（**仅用于运行时高危/失败熔断，切勿预先贴在排队的 `Backlog` / `Todo` 任务上**）。
2. **开启原生 GitHub 双向同步**：
   - 打开 `Settings → Integrations → GitHub`，授权并勾选 `codex-reader-mask` 仓库。
   - Linear 原生默认映射通常为 **PR opened → `In Progress`**、**PR merged → `Done`**；如需在开 PR 时自动进入 **`In Review`**，请在 `Settings → Teams → <你的 Team> → Workflows` 中手动配置对应映射。
3. **生成云服务器专用 Personal API Key**：
   - 打开 `Settings → API → Your API keys → Open preferences`（或直达 `https://linear.app/<workspace>/settings/account/security`）→ **Personal API keys → New API key**。
   - > 注意：不要误点 Team 下的 `Access and permissions`（那是企业版成员角色权限管理页面）；Personal API Key 在个人偏好设置中免费开放。
   - 密钥仅保存在云服务器**仓库目录之外**的私有环境文件（例如 `/opt/openhands/.env`，权限 `chmod 600`）并按需定期轮换，**严禁在 Git 仓库目录内放置明文 `.env` 或提交密钥**。

---

## 4. 私有云服务器单飞队列参考契约（非仓库内置脚本）

> **说明**：本节描述的是部署在自有 Linux 云服务器上的**外部运维调度契约**，相关轮询脚本、`systemd` 单元与 Webhook 接收服务属于私有运维实现，**不包含在本公开仓库源码中**。如仅需在本机接入 Linear 控制面板，完成第 2–3 节即可。

为规避默认 `GITHUB_TOKEN` 合并 PR 无法链式触发下游 Actions 的限制，且不触碰仓库高危目录 `.github/`，推荐在自有云服务器侧满足以下架构约束：

1. **网络与权限隔离**：
   - OpenHands 控制台与本地 Webhook 接收进程均仅绑定回环地址（如 `127.0.0.1`），**不直接暴露公网**；
   - 如需接收 GitHub Webhook 回调，须经受保护的 HTTPS 反向代理或隧道转发到回环端口，严格校验 `X-Hub-Signature-256`（HMAC-SHA256），并校验事件所属仓库、目标分支（`main`）及当前队列归属后再写入 Linear。
2. **全量分页守卫与单飞互斥**：
   - 使用文件锁（如 `flock`）将定时器与 Webhook 唤醒统一经同一服务边界串行化，单次最多启动 `1` 个任务；
   - 冻结检查必须完整分页读取，命中以下任一条件即暂停放行：① 目标 Project 存在 `In Progress` 或 `In Review` 的 Issue；② 存在未进入终态且带 `needs-human` 的 Issue；③ 同仓库存在任意 `open` PR。
3. **依赖过滤、分支与幂等契约**：
   - 仅从 `Todo` 中选取前置 `blocks` 依赖全部已进入终态（`completed` / `canceled` / `duplicate`）且正文 `Order: NN` 最小的任务；
   - 创建 OpenHands 会话前须持久化运行键并在重试前校验已有会话（保证会话创建幂等，防止崩溃恢复拉起重复会话）；
   - 启动前强制从 `origin/main` 切出与 Linear Branch format 对齐的任务分支（如 `openhands/<ISSUE-ID>`），PR 标题带 `[<ISSUE-ID>]`，PR 正文包含 `Closes <ISSUE-ID>`。
4. **合并推进与失败熔断**：
   - PR 合并后优先等待 Linear-GitHub 原生同步完成（如 30 秒），若确认对应 PR 已合入 `main` 且 Issue 仍未变 `Done` 再补调 GraphQL 置为 `Done` 并唤醒下一棒；
   - 若会话报错或超时未产出 PR（且确认未已合并），在对应 Linear Issue 评论摘要、贴 `needs-human` 并持久化熔断状态，停止自动重试直至人工介入清理。

---

## 5. 推荐 Issue 编写模板（提高一次通过率）

```markdown
Order: 01

## 目标
一句话说明本任务唯一职责。

## 改动范围（严格限制）
- 允许修改：<精确文件路径列表>
- 禁止修改：`package.json`、`wxt.config.ts`、`entrypoints/*.content.*`、`.github/`、`AGENTS.md`

## 具体需求
1. ...
2. ...

## 验收标准
1. 功能行为与边界条件明确可测；
2. 补充/更新 Vitest 单元测试；
3. 运行 `pnpm run check` 全部通过。

## PR 要求
- 严格遵守 `AGENTS.md` 规范；
- PR 正文必须包含 `Closes <ISSUE-ID>`；
- 在 `CHANGELOG.md` 的 `[未发布]` 下追加对应中文变更条目。
```
