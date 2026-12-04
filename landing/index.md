# ZZ Geo v0.2.0

> ZZ Geo 是采用 AGPL-3.0-only 的开源 AI 搜索监测、内容运营与多 Agent 协作工作台，采用「纯 MCP 零 Key 优先 + 浏览器子智能体实测 + 极简只读 Dashboard 人工审批」架构。

项目涵盖两大协同体系：
1. **纯 MCP 零 Key 优先与核心 GEO 证据闭环（46 工具）**：本地 stdio MCP（apps/mcp-server）直接供 Claude Code / Cursor / Codex / Antigravity 调用，无需任何第三方 API Key 即可发起 9 大 AI 网页平台（ChatGPT / 腾讯元宝 / DeepSeek / Kimi / 豆包 / 通义千问 / Perplexity / Claude / Gemini）的正式浏览器批次（agent-browser.v1），由服务端 browser_platform_policies 协调多客户并行时的单平台并发/冷却/日上限与空白会话隔离；支持原文片段校验的零 Key V2 语义打分（mcp_agent）、官网浏览器体检、规则/深度诊断、双轨整改验收、同配置配对复测与 HTML/PDF/Word 冻结报告交付。云端 5 大联网搜索 API（DeepSeek、Kimi、豆包火山方舟、通义千问 DashScope、元宝搜索源 + 混元合成）与 HRouter 降级为可选高级配置，与浏览器批次严格互斥不混比。
2. **单管理员客户隔离与多 Agent 协作平台（P1–P6）**：移除多租户与重型 RBAC 成员管理，保留单工作区管理员 + 按客户 project_id 严格隔离的 2 空间 10 视图只读 Dashboard；高风险门禁、Vault 对外事实、Agent 草稿与对外评论一律收敛至「审批中心」人工批准，MCP 严禁自批。内置 ACP / cli-exec 本地 Runner（T2 隔离）、Obsidian 式三层知识库 Vault（0444 只读本地镜像）、读者评论闭环与发布后自动复测。

浏览器网页端采样与云端 API 采样分属不同冻结口径，均不等同于手机 App 回答。登录墙、验证码与失败状态如实记录，绝不绕过验证码或用合成数据补齐；同配置复测仅反映相同条件下的配对观测变化，不单独证明因果效果，不保证排名、收录或收益。

官网 Demo 使用浏览器内存中的模拟记录，不连接业务 API。帮助截图来自 ZZ Geo v0.2.0 运行 HRouter（https://hrouter.net/）公开实测数据的真实界面。官方体验账号通过 honest.tai@outlook.com 私下申请，不开放自助注册。

可按 AGPL-3.0 商用，修改、分发及网络服务须遵守适用条款。服务器与可选云端供应商调用费用由使用者承担。部署、培训、维护和定制是可选服务。

HRouter（https://hrouter.net/）是本项目赞助商与公开实测标的。

## 项目入口

- [完整源码](https://github.com/honestTai/geo-console)
- [操作手册（23 章 · 2026-12-04）](https://www.honesttai.com/help/index.md)
- [Docker 一键启动](https://github.com/honestTai/geo-console/blob/main/docs/docker-quickstart.md)
- [多 Agent 协作平台架构](https://github.com/honestTai/geo-console/blob/main/docs/multi-agent-platform-design.md)
- [许可证](https://www.honesttai.com/LICENSE.txt)
