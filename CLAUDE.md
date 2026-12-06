# CLAUDE.md — 项目文件组织与协作规则

> 本文件是本项目对人类开发者与 AI 协作者的**强制约定**，优先级高于任何默认习惯与个人偏好。
> 任何文件落盘前，必须先按本文件确认目标位置；与本文件冲突时，以本文件为准。
>
> 项目根目录（下文简称 `<root>`）：`D:/workbuddy/CustomerservicesWorkbatch`

---

## 0. 三条铁律

1. **根目录只放项目级配置与入口文件**，不放脚本、数据、图片、日志、临时文件。
2. **代码 / 脚本 / 资源 / 数据 / 产物 五类文件物理隔离**，每类只有唯一合法目录。
3. **一切生成物落到 `data/output/`、`logs/`、`data/temp/`**，禁止出现在 `src/` 或根目录。

违反以上三条的提交一律视为不合格，必须整改后再交付。

---

## 1. 目录结构（唯一合法布局）

```
<root>/
├── CLAUDE.md                  # 本规则文件
├── README.md                  # 项目说明与运行方式（唯一入口文档）
├── .gitignore                 # 忽略规则基线
├── .env.example               # 环境变量模板（真实 .env 不入库）
│
├── package.json               # npm workspaces 根配置
├── .npmrc                     # 依赖源与安装策略
│
├── apps/                      # 可运行的应用，各自独立构建
│   ├── web/                   # 前端工作台（React + Vite + AntD）
│   │   ├── src/
│   │   │   ├── pages/         # 一页一目录（home/qa/consultation/…）
│   │   │   ├── components/    # 跨页复用组件
│   │   │   ├── features/      # 按业务域组织的 hooks 与 api 调用
│   │   │   ├── layouts/       # 布局骨架（侧栏 + 顶栏 + 内容区）
│   │   │   ├── mock/          # 原型假数据，接真实接口后逐项替换
│   │   │   └── styles/
│   │   └── public/
│   └── server/                # 后端（Node + Express），M1 起填充
│       └── src/
│           ├── modules/       # 业务域：auth/consultation/qa/…
│           ├── infra/         # db/llm/retrieve/parse/exchange/logger
│           └── app.ts
│
├── packages/                  # 前后端共享代码
│   └── shared/                # 字段字典、zod 校验、枚举、编号规则
│       └── src/
│
├── scripts/                   # 运维/一次性脚本（不被业务代码 import）
│   ├── setup/                 # 环境初始化、依赖安装、首次配置
│   ├── ops/                   # 可复用的运维脚本（备份、批量导入导出）
│   ├── dev/                   # 开发辅助（本地起服务、mock 数据生成）
│   ├── tmp/                   # 试验性脚本（不入库，任务完成即删）
│   └── archive/               # 已下线但需留档的脚本（不入库）
│
├── assets/                    # 随代码发布的静态资源（入库）
│   ├── images/                # 图片、插图
│   ├── icons/                 # 图标
│   ├── templates/             # 模板文件（邮件模板、报表模板、文档模板）
│   └── fonts/                 # 字体文件
│
├── data/                      # 数据文件，按生命周期分区（禁止混放）
│   ├── input/                 # 输入数据，只读，禁止程序改写
│   ├── samples/               # 脱敏样例与原型种子数据（入库）
│   ├── sqlite/                # 工作副本数据库（不入库，可重建）
│   ├── index/                 # 向量索引二进制（不入库，可重建）
│   ├── uploads/               # 上传的原始资料文件（不入库，需备份）
│   ├── exchange/              # 导入导出包：in/out/archive（不入库）
│   ├── temp/                  # 中间产物（不入库，任务结束即清理）
│   └── output/                # 最终产出（不入库，按时间戳命名）
│
├── docs/                      # 文档
│   ├── specs/                 # 需求与设计文档
│   ├── notes/                 # 调研笔记、排查记录
│   └── adr/                   # 架构决策记录（ADR）
│
├── tests/                     # 跨应用测试（单元测试随各 app 放置）
│   ├── e2e/                   # 端到端关键链路
│   └── fixtures/              # 测试固定数据与桩文件
│
├── config/                    # 配置文件，按环境拆分（config.dev.* / config.prod.*）
├── logs/                      # 运行日志（不入库，按日期滚动）
└── build/                     # 构建产物与打包输出（不入库，可随时删除重建）
```

**新增顶级目录必须先在本文第 1 节登记并说明用途**，禁止擅自创建。

---

## 2. 新文件放哪里 — 决策表

新增文件前，按顺序查表，命中即止：

| 要放的东西 | 唯一位置 | 备注 |
|---|---|---|
| 前端页面 | `apps/web/src/pages/<页面名>/` | 一页一目录，页内局部组件不外提 |
| 前端跨页共享逻辑 | `apps/web/src/features/<域>/` | hooks 与 api 调用，只放被复用者 |
| 后端业务逻辑 | `apps/server/src/modules/<域>/` | 按业务域分，不按文件类型 |
| 后端基础设施 | `apps/server/src/infra/<能力>/` | db/llm/retrieve/parse/exchange |
| 前后端共用的类型与校验 | `packages/shared/src/` | 字段只定义一次，全链路生效 |
| 原型阶段的假数据 | `apps/web/src/mock/` | 接真实接口后逐项删除 |
| 运维、批量、迁移、一次性处理脚本 | `scripts/{ops,setup,dev}/` | 文件头必须写用途说明 |
| 正在试验、随时可删的脚本 | `scripts/tmp/` | 超过 7 天自动视为可删 |
| 图片、图标、模板、字体 | `assets/<对应子目录>/` | 只放随代码发布、需入库的资源 |
| 用户/客户数据、导入源文件 | `data/input/` | 只读；程序不得改写或删除 |
| 脱敏样例、演示数据 | `data/samples/` | 可入库；必须脱敏 |
| 工作副本数据库 | `data/sqlite/` | 不入库；可从 WPS 全量重建 |
| 向量索引 | `data/index/` | 不入库；可重建 |
| 上传的原始资料 | `data/uploads/` | 不入库；必须纳入备份 |
| 导入导出包 | `data/exchange/{in,out,archive}/` | 不入库；out 保留 30 天 |
| 中间结果、缓存、调试导出 | `data/temp/` | 不入库；任务结束即清理 |
| 最终报告、导出结果 | `data/output/` | 不入库；文件名含时间戳 |
| 需求/设计/调研/决策记录 | `docs/{specs,notes,adr}/` | 决策类用 ADR 模板 |
| 测试代码 | `tests/{unit,integration}/` | 镜像 `src/` 相对路径 |
| 测试固定数据 | `tests/fixtures/` | 与生产数据严格隔离 |
| 环境相关参数 | `config/` + `.env.example` | 禁止写死在代码里 |
| 运行日志 | `logs/` | 禁止 `print` 代替日志 |
| 构建/打包产物 | `build/` | 不入库 |
| 说不清归属的文件 | 先问，不落盘 | 禁止"先扔根目录回头再整理" |

**反例（禁止）**：
- `run.py`、`test2.py`、`tmp.py`、`untitled.py` 直接扔在根目录
- 把 `客户名单.xlsx` 放在 `src/` 里当资源
- 把 `logo.png` 放进 `data/`，或把 `report.csv` 放进 `assets/`
- 在 `src/` 里生成 `output_20261202.xlsx`
- 新建 `assets2/`、`misc/`、`其他/`、`backup/` 这类无明确语义的目录

---

## 3. 各目录细则

### 3.1 `src/`
- 只放可被 import 的代码，**不得包含任何可执行的一次性逻辑**（如 `if __name__ == "__main__"` 里写完整业务流程）。
- 每个模块单一职责；跨模块复用的逻辑必须下沉到 `utils/` 或 `core/`，禁止复制粘贴。
- 不在 `src/` 内创建数据文件、日志文件、临时文件。

### 3.2 `scripts/`
- 每个脚本文件头部必须有注释块，包含：用途、输入、输出、运行示例、最后修改日期。
- 脚本只做编排与批处理，核心逻辑必须调用 `src/` 中的函数，禁止在脚本里复制业务逻辑。
- 一次性脚本用完即删；需留档的移入 `scripts/archive/` 并在文件名前加日期。
- `scripts/tmp/` 内的文件不入库，任务结束后由执行者自行删除。

### 3.3 `assets/`
- 只放"随代码一起发布、需要版本管理"的静态资源。
- 单文件超过 5 MB 必须先在 README 说明用途，或改用外部存储并记录来源。
- 资源命名与代码引用路径必须一致，改名需同步改引用。

### 3.4 `data/`
- **`input/` 只读**：任何程序不得写入、改名、删除该目录内容。
- `temp/` 与 `output/` 内的文件不入库；`output/` 文件名格式：`YYYYMMDD_HHmm_<用途>.<ext>`。
- 生产数据与样例数据严禁混放；`samples/` 必须是脱敏数据。
- 大于 10 MB 的数据文件入库前必须先确认。

### 3.5 `tests/`
- 目录结构与 `src/` 镜像：`src/services/order.py` → `tests/unit/services/test_order.py`。
- 测试不得读写 `data/input/` 与 `data/output/`，一律使用 `tests/fixtures/` 或 `data/temp/`。

### 3.6 `docs/`
- 需求变更写 `specs/`，排查过程写 `notes/`，技术选型与架构决策写 `adr/`。
- 一个主题一个文件，禁止 `笔记1.md`、`新建文档.md`。

### 3.7 `config/` 与密钥
- 环境相关配置放 `config/`，敏感值只放 `.env`（**不入库**），模板同步更新到 `.env.example`。
- 代码中禁止硬编码密钥、密码、Token、账号。
- 路径配置一律写相对项目根，禁止写 `C:\Users\...` 这类绝对路径。

### 3.8 `logs/` 与 `build/`
- 日志按日期滚动，超过 7 天自动清理；日志不得提交。
- `build/` 视为可丢弃产物，任何时候清空都不应影响源码运行。

---

## 4. 命名规范

| 类型 | 规则 | 示例 |
|---|---|---|
| 目录 | 小写、短横线或下划线，全项目统一 | `data/input`、`src/core` |
| 源码文件 | 跟随技术栈惯例（Python 用 snake_case，JS/TS 组件用 PascalCase） | `customer_parser.py`、`OrderTable.tsx` |
| 脚本文件 | 动词开头 + 对象，下划线分隔 | `import_customers.py`、`export_monthly_report.py` |
| 静态资源 | 小写 + 短横线，语义化 | `icon-close.svg`、`report-header.png` |
| 数据/产物 | `YYYYMMDD_HHmm_<用途>.<ext>` | `20261202_1400_batch_result.xlsx` |
| 文档 | 主题名 + 类型后缀 | `customer-import-spec.md`、`adr-001-use-sqlite.md` |

**禁止**：空格、中文文件名（文档正文内容除外）、`final`/`最终版`/`最新`/`new`/`副本`/`copy`/`(1)` 等无信息量命名。

---

## 5. 临时文件与清理

1. 临时文件只能落在 `data/temp/`、`scripts/tmp/`、`logs/`、`build/` 四处。
2. 禁止在根目录或 `src/` 产生 `*.tmp`、`*.bak`、`*~`、`debug.*`、`test_xxx.py`（非正式测试）。
3. 每个任务的临时产物在任务结束时立即清理；跨任务复用的中间结果必须在文件名和 README 中说明。
4. 调试用 `print` 必须在交付前删除，正式输出走日志。

---

## 6. 路径使用规则

- 代码内获取项目根：从当前文件向上解析，禁止硬编码绝对路径。

```python
# Python
from pathlib import Path
PROJECT_ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = PROJECT_ROOT / "data" / "output"
```

```javascript
// Node.js
const path = require("path");
const PROJECT_ROOT = path.resolve(__dirname, "..");
```

- 所有脚本必须支持从任意工作目录执行（`cd` 到别处仍能跑）。
- 输出目录不存在时由程序自动创建，禁止要求用户手动建目录。
- 文件读写一律处理异常（不存在、无权限、编码问题），不得静默失败。

---

## 7. `.gitignore` 基线（必须与本节一致）

至少包含：`.env*`（保留 `!.env.example`）、依赖目录、`__pycache__`/`*.pyc`、`logs/*`、`data/temp/*`、`data/output/*`、`data/input/*`、`scripts/tmp/*`、`scripts/archive/*`、`build/`、`dist/`、`*.log`、系统与编辑器临时文件。

---

## 8. 根目录白名单

根目录**只允许**出现：

```
CLAUDE.md  README.md  .gitignore  .env.example  package.json  pyproject.toml
requirements.txt  Makefile  .editorconfig  .npmrc  package-lock.json
tsconfig.json  tsconfig.base.json  vitest.config.ts
以及 §1 列出的顶级目录
```

**登记说明（按登记时间）**

| 日期 | 文件 | 用途 |
|---|---|---|
| 2026-12-06 | `.npmrc` / `package-lock.json` | npm workspaces 的依赖源与锁定文件，必须位于根 |
| 2026-12-06 | `vitest.config.ts` | 单元测试配置，需在根才能被 `npm test` 统一发现 |

新增根目录文件必须先在本节登记，登记后才允许创建。

---

## 9. 交付前自检清单（每次交付强制执行）

- [ ] 根目录无新增散落文件（对照 §8 白名单）
- [ ] 新增文件全部位于 §1 合法目录内，无新建"临时语义"目录
- [ ] 无 `tmp/`、`debug/`、`test2` 类残留脚本
- [ ] `data/temp/`、`scripts/tmp/` 已清理本次任务的临时产物
- [ ] 无硬编码绝对路径、无硬编码密钥
- [ ] 资源文件与代码分离（代码目录内无 xlsx/csv/png/pdf 等数据或资源文件）
- [ ] 命名符合 §4，无"最终版/副本/(1)"类命名
- [ ] 程序可从任意工作目录正常运行，输出目录自动创建
- [ ] 一次性脚本已删除或归档，`README.md` 的运行说明与实际一致

---

## 10. AI 协作约定

AI 协作者在本项目中**必须**遵守：

1. **先声明后落盘**：创建或修改任何文件前，先说明「文件路径 + 归属类别（源码/脚本/资源/数据/产物/文档）」，路径不在 §1 合法目录内时先询问，不得自行决定。
2. **不擅自扩建**：禁止创建未登记的顶级目录、禁止把文件直接写到根目录。
3. **不改输入**：`data/input/` 只读，不得修改、移动、删除其中任何文件。
4. **不留垃圾**：任务结束前清理 `data/temp/`、`scripts/tmp/` 中自己产生的文件；不留调试代码与临时脚本。
5. **不覆盖用户文件**：目标文件已存在时先读取确认，修改只做最小必要变更，禁止整文件重写覆盖用户内容。
6. **大文件先确认**：生成或引入超过 10 MB 的文件、批量重命名、批量移动前，先向用户确认。
7. **删除需授权**：除自己本次创建的临时文件外，任何删除操作必须获得用户明确许可。
8. **口径一致**：新增文件类型若 §2 决策表未覆盖，先补充决策表再执行，保证规则始终是最新唯一标准。

---

## 11. 技术栈登记

已依据《客服智能工作台产品需求与实施方案》V1.0 与 `docs/specs/development-plan-and-feature-list.md` 登记：

| 项 | 选定 |
|---|---|
| 语言 / 运行时 | TypeScript 5 + Node.js 20 LTS |
| 前端 | React 18 + Vite + Ant Design 5 + Tailwind CSS 3 |
| 后端 | Express 4 + TypeScript（zod 校验） |
| 包管理器 | npm workspaces（Node 22 自带，不额外安装 pnpm） |
| 测试 | Vitest（单元）、Playwright（关键链路 E2E，M5 起） |
| 本地存储 | SQLite（better-sqlite3），仅作 WPS 工作副本，非业务真相源 |
| 模型部署 | 本地部署，按 OpenAI 兼容协议接入；API Key 可选，仅存后端 |
| 主要入口命令 | `npm run dev` / `npm run build` / `npm test` / `npm run rebuild:from-wps` |
| 构建产物目录 | `build/`（后端编译）、`apps/web/dist/`（前端） |
| 目录细则 | 见开发方案 §4；`apps/` 与 `packages/` 待 M0 落地时同步更新 §1、§2 |

---

## 12. 变更记录

| 日期 | 变更内容 | 变更人 |
|---|---|---|
| 2026-12-02 | 初版：建立目录布局、决策表、命名规范、临时文件治理、自检清单与 AI 协作约定 | 吴八哥 |
| 2026-12-02 | §11 登记技术栈（React + Node/TS + SQLite 工作副本）；登记开发基准文档路径 | 吴八哥 |

