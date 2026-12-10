# 云服务器 OpenHands + GitHub 自动审查与合并配置指南（路线 X）

本仓库采用**「云服务器 OpenHands 自主开发 + GitHub 云端门禁审查与自动合并」**的双层分离架构：
- **不跑在本机电脑，也不把公开库挂为 Self-hosted Runner**（避免陌生人 PR 侵入云服务器）。
- **云服务器（OpenHands Docker 沙箱）**：由你本人下发需求、拉仓库写代码、跑 `pnpm run check` 并创建 PR。
- **GitHub 官方托管 Actions（`ubuntu-latest`，公开库免费）**：
  - `CI`（[ci.yml](../.github/workflows/ci.yml)）：跑 `pnpm run check`（TypeScript 类型检查 + Biome + Vitest + 自动化测试 + WXT 构建）与高危变更守卫。
  - `AI Review`（[ai-review.yml](../.github/workflows/ai-review.yml)）：可选独立模型交叉审查（配了 `LLM_API_KEY` 自动开启，不配自动跳过不卡流程）。
  - `Auto Merge`（[auto-merge.yml](../.github/workflows/auto-merge.yml)）：无高危变更且门禁全绿时自动 Squash 合并并删分支；命中高危变更自动打 `needs-human` 暂停等你确认。

---

## 第 1 步：在你的 Linux 云服务器上部署 OpenHands

> 推荐云服务器配置：Linux x64，Docker + Docker Compose v2，内存 ≥ 4GB（推荐 8GB）。

1. 将仓库中的 [deploy/openhands/](../deploy/openhands/docker-compose.yml) 目录拷贝到你的云服务器（例如 `/opt/openhands`）：
   ```bash
   mkdir -p /opt/openhands/data/openhands-state /opt/openhands/workspace
   cd /opt/openhands
   # 将 deploy/openhands/docker-compose.yml 与 .env.example 传到该目录
   cp .env.example .env
   ```
2. 按需编辑 `.env`（将 `SANDBOX_USER_ID` 设为服务器当前普通用户的 `id -u`）。
3. 启动服务：
   ```bash
   docker compose up -d
   docker compose logs -f openhands
   ```
4. **安全访问 OpenHands 控制台**（默认仅绑定云服务器 `127.0.0.1:3000`，不暴露公网）：
   - 在你任意电脑上通过 SSH 隧道转发：
     ```bash
     ssh -L 3000:127.0.0.1:3000 <用户名>@<云服务器IP>
     ```
   - 浏览器打开 `http://localhost:3000`，点右上角 **Settings** 配置：
     - **LLM**：填写你的模型接口地址、API Key 和模型名（如果模型服务跑在同一台云服务器本机，容器内可通过 `http://host.docker.internal:<端口>/v1` 访问，无需暴露公网）。
     - **GitHub Token**：填入你的 GitHub Fine-grained PAT（勾选本仓库 `Contents: Read & Write`、`Pull requests: Read & Write`、`Issues: Read & Write`），OpenHands 即可自动拉代码、开分支并创建 PR。

---

## 第 2 步：在 GitHub 网页端开启自动门禁与合并

1. **Settings → General → Pull Requests**：
   - 勾选 **Allow squash merging**
   - 勾选 **Automatically delete head branches**
2. **Settings → Actions → General → Workflow permissions**：
   - 选择 **Read and write permissions**
   - 勾选 **Allow GitHub Actions to create and approve pull requests**
3. **Settings → Rules → Rulesets → New branch ruleset**（保护 `main`）：
   - Target：`main`
   - 勾选 **Require a pull request before merging**（单人 + AI 维护时，**Required approvals 设为 `0`**）
   - 勾选 **Require status checks to pass**，添加：`verify`、`review`
   - 勾选 **Block force pushes** 与 **Restrict deletions**
4. **（可选）开启 GitHub 侧独立模型交叉审查**：
   - 若希望 GitHub 端再用另一套独立模型把关 PR，在 **Settings → Secrets and variables → Actions** 配置：
     - Secret：`LLM_API_KEY`
     - Variable（或 Secret）：`LLM_BASE_URL`、`LLM_REVIEW_MODEL`（或 `LLM_MODEL`）
   - 若暂不配置 `LLM_API_KEY`，`AI Review` 会自动跳过并以 **CI + 高危变更守卫** 作为合并门禁，不会阻塞自动合并。

---

## 日常使用闭环

1. **派发开发任务**：在云服务器 OpenHands 控制台选择本仓库，输入需求（可提示它遵守 `AGENTS.md` 并在提交前跑 `pnpm run check`）。
2. **自动测试与合并**：OpenHands 提交 PR 后，GitHub 自动跑 `CI` 与（可选）`AI Review`：
   - **普通代码改动且门禁全绿**：`Auto Merge` 自动 Squash 合并到 `main` 并删除分支。
   - **命中高危变更**（改了 `.github/`、`.githooks/`、`deploy/`、`AGENTS.md`、`wxt.config.ts`、`package.json`、`pnpm-lock.yaml` 或 `entrypoints/*.content.*`）：自动打上 `needs-human` 标签并**暂停合并**。
3. **高危人工放行（二选一）**：
   - 审查 diff 无误后，直接在 GitHub 页面点 **Squash and merge**；
   - 或直接给 PR 添加 `human-approved` 标签，触发自动合并。
4. **临时阻止某个 PR 自动合并**：给 PR 添加 `do-not-merge` 标签即可。
