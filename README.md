# 客服智能工作台

以知识库为核心资产的客服工作台：AI 负责检索与组织表达，标准 QA 负责答案准确性，每次客服操作沉淀为数据。

产品需求见外部 PRD V1.0，开发基准见 `docs/specs/development-plan-and-feature-list.md`，工程规则见 `CLAUDE.md`。

## 当前进度

| 阶段 | 状态 |
|---|---|
| M0 工程与契约 | 完成：monorepo、字段字典、SQLite 工作副本、编号服务、outbox、三个页面原型 |
| M1 可用闭环 | 完成：QA / 咨询记录（列表筛选分页、详情、状态流转、软删除、CSV 导出）/ 字符 bigram 检索 / 首页统计与热门问题 / 数据中心与导出 / 本地备份 / 登录鉴权 / 答案反馈（知识盲区池） |
| M2 AI 问答 | 完成：多模型配置、生成链路、引用校验、降级链、embedding 混合检索、105 条测试集基线（可回答率 83.1% / 误答 0）、熔断与备用模型 |
| M3 商品推荐 | 未开始 |
| M4 资料库 | 未开始 |
| M5 分析与质检 | 未开始 |

数据流向：**工作台（SQLite，唯一写入源）→ 导出包 → WPS（只读台账）**。WPS 自动写入按 ADR-002 暂缓，数据安全由本地备份承担。

## 环境要求

- Node.js >= 20（当前验证于 22.22.2）
- npm 10+（使用 npm workspaces，无需安装 pnpm）
- 无需数据库服务：使用 Node 22 内置 `node:sqlite`

## 运行

```bash
npm install
npm run seed     # 首次运行：建表并写入示例数据（可加 -- --force 重置）
npm run dev      # 同时启动后端与前端
```

- 前端：http://127.0.0.1:5180
- 后端：http://127.0.0.1:5181（前端通过 Vite 代理 `/api` 访问）

单服务启动：

```bash
npm run dev:server   # 仅后端（tsx watch，改代码自动重启）
npm run dev:web      # 仅前端
```

其他命令：

```bash
npm run typecheck        # 前后端类型检查
npm run build            # 前端生产构建，产物 apps/web/dist
npm run seed             # 重置示例数据（-- --force）
npm test                 # 单元测试（vitest）
npm run eval:retrieval   # 跑检索基线评测，明细落 data/output/
```

评测脚本会把 100 条脱敏用例跑一遍，输出命中率与误答数，并写一份带时间戳的报告到 `data/output/`。
负样本误答数不为 0 时退出码非 0，可直接接进 CI。加 `-- --no-vector` 可跑纯字符匹配的消融对比。

问答页支持通过查询参数带入问题：

```
http://127.0.0.1:5180/ask?q=钙片怎么吃
```

## 目录

```
apps/web/         前端工作台（React + Vite + Ant Design）
apps/server/      后端（Express + node:sqlite），modules 按业务域划分
packages/shared/  字段字典、检索算法、编号规则（前后端共用）
data/sqlite/      工作副本数据库（不入库，可由 WPS 全量重建）
docs/specs/       需求与开发方案
```

完整目录约定与文件归属决策表见 `CLAUDE.md`。

## 已实现的接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查 |
| GET | `/api/dashboard/overview` | 首页指标（今日咨询、解决、待办、待回写） |
| GET | `/api/qa` | QA 列表，支持 keyword/status/category |
| GET | `/api/qa/stats` | QA 各状态计数 |
| POST | `/api/qa` | 新建 QA（草稿） |
| PATCH | `/api/qa/:id` | 修改 QA，发布状态下改答案会自动转待审核 |
| POST | `/api/qa/:id/review` | 审核：approve / reject / disable（驳回必填原因） |
| GET | `/api/consultations` | 咨询列表，支持筛选 |
| POST | `/api/consultations` | 新建咨询，编号 `ZX+日期+序号` |
| PATCH | `/api/consultations/:no` | 状态流转、备注、采用答案 |
| POST | `/api/ai/search` | 检索 + 参考回复（generated / excerpt / rejected） |
| POST | `/api/ai/adopt` | 记录采用，累加 QA 使用次数 |
| GET | `/api/exchange/status` | 待导出记录数与上次导出时间 |
| POST | `/api/exchange/export` | 生成全量导出包到 `data/exchange/out/` |
| GET/POST | `/api/exchange/backups` `/backup` | 备份列表 / 立即备份 |
| GET/POST/PATCH/DELETE | `/api/models` | 模型配置增删改查（仅管理人员） |
| POST | `/api/models/:id/test` | 连通性测试 |
| POST | `/api/models/:id/default` | 设为默认模型 |

## 模型配置

「系统设置 → 生成模型」按 **OpenAI 兼容协议**接入，地址填到 `/v1` 一级：

| 本地服务 | 地址示例 |
|---|---|
| vLLM | `http://127.0.0.1:8000/v1` |
| Ollama | `http://127.0.0.1:11434/v1` |
| LM Studio | `http://127.0.0.1:1234/v1` |

- API Key 用 AES-256-GCM 加密存储，接口只返回掩码（`sk-m****7890`），主密钥在 `data/.secret-key`。
- 点「测试」会请求 `GET {baseUrl}/models`，返回延迟或具体错误，便于排查「地址少了 /v1」「端口不通」。
- 仅管理人员可配置。

### 没有模型时也能跑

没有可用的模型服务时，问答页**不会报错**，而是按下面这条链降级：

```
置信度不足 → 拒答（不调模型）
医疗意图   → 只给原文摘录（不调模型）
模型未配置 → 原文摘录
调用失败   → 原文摘录 + 说明失败原因
引用校验不过 → 原文摘录（剔除无法溯源的引用）
```

客服始终能拿到知识库原文，AI 只是增强，不是依赖。

### 本地联调用 mock

没有真实模型时，可以用内置的 mock 服务验证整条链路：

```bash
node scripts/dev/mock-llm.mjs        # 启动，监听 http://127.0.0.1:5182/v1
```

然后在上面的模型配置里填 `http://127.0.0.1:5182/v1`、模型标识 `mock-chat`。查询中带「测试幻觉」会返回一段不存在的引文，用来验证引用校验是否生效。

## 数据访问

全部业务数据在一个 SQLite 文件里：`data/sqlite/workbench.db`。四种访问方式，按场景选。

### 1. 通过界面（日常推荐）

工作台本身就是数据的唯一入口。需要看明细或对账时，用「数据中心 → 生成导出包」拿 CSV。

### 2. 命令行查询

Node 22 已内置 `node:sqlite`，不需要安装 sqlite3：

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/sqlite/workbench.db');console.table(db.prepare('SELECT id,question,status,used_count FROM qa ORDER BY used_count DESC LIMIT 5').all())"
```

会打印 `ExperimentalWarning`，可忽略。看某张表的字段结构：

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/sqlite/workbench.db');console.log(db.prepare('PRAGMA table_info(qa)').all())"
```

### 3. 图形化工具

DB Browser for SQLite（免费）、DBeaver、Navicat 等，直接打开 `.db` 文件即可。

- **只读查看**：随时可用，不影响服务。
- **修改数据**：必须先停后端服务，否则 WAL 锁会让写入失败或产生意想不到的结果。改完再启动。

### 4. 导出 CSV

「数据中心 → 生成导出包」，输出到 `data/exchange/out/<包ID>/`，UTF-8 BOM，可直接用 WPS 打开。

## 备份与恢复

「数据中心 → 本地备份」用 `VACUUM INTO` 生成整库一致性快照到 `data/output/backup/`，保留最近 7 份。**不需要停服务**。

⚠️ 三个必须知道的点：

1. **不要直接复制 `workbench.db` 做备份。** WAL 模式下，最近的写入可能还在 `workbench.db-wal` 里，只复制主文件会丢数据。用界面上的「立即备份」，或把 `.db`、`.db-wal`、`.db-shm` 三个文件一起复制。
2. **备份和数据库在同一块硬盘上**，抵御不了整机故障或磁盘损坏。请定期把 `data/output/backup/` 复制到移动硬盘或网盘。
3. **恢复时必须先停后端服务**，再用备份文件覆盖 `data/sqlite/workbench.db`，并删掉同目录的 `-wal`、`-shm` 文件，最后重启。

```bash
# 恢复示例（先停服务）
cp data/output/backup/workbench_20261202_152704.db data/sqlite/workbench.db
rm -f data/sqlite/workbench.db-wal data/sqlite/workbench.db-shm
```

## 数据导出

数据中心页（`/data`）点击「生成导出包」后，会在 `data/exchange/out/<包ID>/` 生成：

```
qa.csv             QA 知识表（T03）
consultation.csv   咨询记录表（T02）
qa_match.csv       QA 匹配记录表（T04）
manifest.json      包信息与行数校验
```

- 编码为 UTF-8 BOM + CRLF，WPS / Excel 直接打开不乱码。
- 列为中文表头，导入 WPS 时按**列名**匹配，不要按列序。
- 导出后待导出数清零，下次只统计新变更（但包内仍是全量快照）。

## 设计要点

- **检索闸门**：置信度不足直接拒答，不调用生成；医疗问题跳过改写，只给原文摘录。
- **双信号判定**：混合分 ≥ 0.62 **或** 向量分 ≥ 0.82 才算有依据。只看混合分会让「买错东西了能退吗」这类用词不重合但语义一致的问法被误拒——字符分把它从 0.8784 拉到 0.5943。数字来自 105 条测试集标定，见下方「检索基线」。
- **引用约束**：只引用同分类且高于阈值的条目，避免不同知识域的答案互相拼凑。
- **未审核不可检索**：只有 `published` 状态的 QA 进入索引，停用后立即失效。
- **写操作留痕**：本地写入与 outbox 记录在同一事务内，保证改过的记录一定出现在下一个导出包。
- **数据可重建**：SQLite 是工作副本，删除后可由最近一次导出包或 WPS 全量导出重建。
- **模型熔断**：同一模型连续失败 2 次熔断 5 分钟，期间直接跳过不发请求；恢复后放行一次探测。宁可快速降级为原文摘录，也不让客服盯着转圈等 150 秒超时。

## 检索基线（2026-12-06）

105 条脱敏用例（77 条同义改写正样本 + 28 条知识库缺口负样本），`npm run eval:retrieval` 可复现：

| 指标 | 数值 |
|---|---|
| 正样本 top1 命中率 | 97.4% |
| 正样本 top3 命中率 | 98.7% |
| 端到端可回答率 | 83.1% |
| 负样本正确拒答率 | 100% |
| 负样本误答数 | **0** |

纯字符匹配（`--no-vector`）可回答率仅 36.1% 且误答 3 条，向量召回是主力。
剩余 16.9% 不可回答的样本几乎全是「召回首条正确但分数未过线」，属于召回对、阈值保守，不会答错；这些条目仍以候选形式列在界面上，客服可一键采用。

阈值取 `0.62 / 0.82` 而非更宽松的组合，是为满足 PRD §8.2「无依据回答率 = 0」：更宽的阈值（0.60 / 0.78）可把可回答率提到 87.0%，但会误答「发票丢了能补吗」这类同域邻近问法。客服场景答错代价高于要求人工确认，故选保守档。

## 已知限制

- 检索为字符 bigram + embedding 混合（向量权重 0.65），同义表达覆盖仍有限。
- 单次生成为纯 CPU 推理，qwen2.5:7b 实测 40~60 秒；首次加载模型另需约 20 秒。
- 前端单包 1.1MB（AntD 未分包），M1 收尾时加 `manualChunks`。
