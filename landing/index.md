# ZZ Geo

> ZZ Geo 是采用 AGPL-3.0-only 的开源 AI 搜索监测、内容运营与多 Agent 协作工作台，面向品牌团队与 GEO 服务机构。

项目涵盖两大协同体系：
1. **核心 GEO 证据与交付闭环**：客户建档与问题研究、五大供应商联网 API 采样（V2 冻结契约）、不可变回答证据、官网审计、差距诊断、双轨整改验收、客户知识资产、自适应文章写作与审核质检、人工发布回执，以及同配置配对复测报告（在线、PDF、Word 与业务归因对照）。
2. **多 Agent 协作平台（P1–P6）**：机构级 Agent 总控台支持以 ACP / cli-exec / 内置 CLI 接入 Claude Code、Codex CLI、DeepSeek Harness 等任意 Agent；通过本地 Runner（T2 隔离与受控 MCP 网关）执行总控 Mission 计划确认、Obsidian 式三层知识库 Vault（支持双链图谱、GIN 全文检索、三档审批、回滚与 0444 只读本地镜像）、独立口径本机浏览器采样（geo.browser-capture.v1，不混入正式 API 指标）、读者评论人工门禁闭环与问答自动沉淀，以及发布回执复核后的同配置自动复测验证。

监测平台包括 DeepSeek、Kimi、豆包火山方舟、通义千问 DashScope，以及“元宝搜索源 + 混元合成”。API 采样与本机浏览器采样分属不同口径，均不等同于消费端 App 回答。失败和未知状态不填充为零；同配置复测仅反映相同条件下的配对观测变化，不单独证明因果效果，不保证排名、收录或收益。

官网 Demo 使用浏览器内存中的模拟记录，不连接业务 API。帮助截图来自当前实际系统并已脱敏。官方体验账号通过 honest.tai@outlook.com 私下申请，不开放自助注册。

可按 AGPL-3.0 商用，修改、分发及网络服务须遵守适用条款。服务器和供应商调用费用由使用者承担。部署、培训、维护和定制是可选服务。

HRouter（https://hrouter.net/）是本项目赞助商，品牌标识不代表对效果的背书。

## 项目入口

- [完整源码](https://github.com/honestTai/geo-console)
- [操作手册（23 章 · 2026-12-04）](https://www.honesttai.com/help/index.md)
- [Docker 一键启动](https://github.com/honestTai/geo-console/blob/main/docs/docker-quickstart.md)
- [多 Agent 协作平台架构](https://github.com/honestTai/geo-console/blob/main/docs/multi-agent-platform-design.md)
- [许可证](https://www.honesttai.com/LICENSE.txt)
