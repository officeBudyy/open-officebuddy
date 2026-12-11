# officeBuddy 知识库补齐开发计划

## 1. 文档信息

- 项目：officeBuddy 开发版知识库
- 适用代码库：`/Users/liuweipeng/Desktop/workspace/openbuddy/open-officebuddy`
- 数据目录：`/Users/liuweipeng/.officeBuddy-dev/knowledges`
- SQLite 索引：`/Users/liuweipeng/.officeBuddy-dev/knowledges/indexes/knowledge.sqlite`
- 编制日期：2026-12-05
- 依据：`officeBuddy知识库改造开发计划.md` 的当前实现复核

## 2. 当前结论

当前版本已经具备“本地文件 + Wiki 页面 + SQLite FTS5 索引 + 可选远程 Embedding”的核心闭环，但还没有完成完整 MVP。本文档已按 2026-12-05 的最新代码和测试结果更新，供后续开发直接接手。

已经具备：

- SQLite schema、迁移、WAL、事务和 FTS5 中文关键词检索。
- Markdown/Wiki 内容切块、标题路径和行号来源定位。
- 文件新增、修改、移动、删除的增量同步。
- 文档版本、内容哈希、当前版本和历史版本状态。
- 默认检索排除删除文档和被替代版本。
- 索引统计、全量重建、失败任务重试和孤立记录清理 API。
- 同名文件覆盖确认和覆盖后的重新整理入口。
- 来源文件链接及 Markdown 来源预览路径修复。
- 桌面端 Embedding 配置、API Key、隐私确认、连接测试、向量计数和 FTS5/向量混合检索。
- 跨版本内容块与 embedding 复用；只修改一段正文时只处理变化块。
- 索引不可用时的版本感知回退检索，支持 `current`、`as-of`、`all`，并明确提示 `compare` 不可用。
- 应用内删除文件/目录/知识库后立即清理 Wiki 并同步 SQLite；`*.ocr.json` 隐藏且不参与知识库索引。
- Embedding 向量覆盖率统计与历史回填：设置页可查看缺向量块数并一键回填；模型/维度变化时新建向量表，不把旧模型向量误当新模型结果。
- 索引状态页补齐：失败详情展示、单文档重建入口、数据库路径展示与「打开所在目录」。
- raws 目录文件监听：Finder 直接删除原始文件后经维护互斥立即清理 Wiki 并同步 SQLite，不等待普通轮询。
- 索引数据库损坏自动恢复：同步时发现损坏先备份到 `indexes/backups/` 再从 raws/wiki 重建一次，并按错误类别（损坏/版本超前/原生模块/被占用/FTS5 缺失）给出分类提示。
- Electron 原生模块启动检查，以及 Electron ABI 与普通 Node/Vitest 原生模块的隔离。

尚未完成或存在明显缺口：

1. ~~Embedding 开启后，历史文档不会自动补向量~~（已补齐：覆盖率统计 + 设置页「回填向量」入口）。
2. ~~切换 Embedding 模型或维度后，没有自动提示并触发向量全量重建~~（已补齐：切换即新建向量表，覆盖率提示展示需回填数量）。
3. ~~政策版本查看、确认、恢复、比较和关系管理的完整 UI 尚未完成~~（已补齐：2026-12-09 桌面端右键菜单「版本历史」入口 + 版本对话框，含状态/生效范围、设为当前/确认/撤销/恢复、关系链与条款 compare）。
4. ~~单文档重建索引已有 IPC/API，但设置页面尚未提供完整入口~~（已补齐）。
5. ~~数据库损坏后的自动备份、自动重建和失败后的可操作提示还不完整~~（已补齐）。
6. ~~直接在 Finder/文件管理器删除原始文件仍依赖下一轮轮询~~（已补齐：raws 监听 + 维护互斥对账）。
7. 当前 macOS arm64 已完成 Electron ABI 真实检查；其他平台的 Electron 原生模块和打包验证尚未完成。
8. 50 条标注评测集、性能基线和跨平台真实运行验证尚未完成。

当前不再作为缺陷跟踪：普通 Node/Vitest 与 Electron 的 ABI 冲突已经通过独立 Node 原生模块副本隔离。知识库测试必须通过项目的 `run-vitest.mjs`/包测试脚本运行，不能绕过隔离直接调用原始 Vitest 二进制。

## 3. 交付目标

本轮补齐后，开发版应满足以下闭环：

```text
导入文件
  → 生成/更新 Wiki 页面
  → 可靠生成 knowledge.sqlite
  → FTS5 当前版本检索
  → 可选 Embedding + sqlite-vec 混合检索
  → 文件修改只更新变化内容
  → 删除/旧版本不进入默认答案
  → 来源可点击并能定位
  → 索引失败可诊断、重试和恢复
```

本轮不做：云端知识库、多人权限、知识图谱、自动改写原始文件和多向云盘同步。

## 4. 优先级和阶段

### 阶段 P0：先恢复可靠的当前检索

目标：先解决用户已经遇到的“索引失败、旧金额仍被回答”的问题。

#### P0-1：固定 Electron 原生模块 ABI（核心完成，跨平台待验收）

涉及文件：

- `apps/desktop/scripts/rebuild-native-dependencies.mjs`
- `apps/desktop/package.json`
- `apps/desktop/scripts/packaged-native-dependencies.mjs`
- 发布和 CI 配置

任务：

- 启动开发版前检查 `better-sqlite3` 是否能被当前 Electron 加载。
- 失败时按当前 Electron 版本自动执行 `@electron/rebuild`。
- 检查 `sqlite-vec` 及平台扩展是否与目标架构一致。
- 增加 macOS arm64、macOS x64、Windows x64、Linux x64 的真实加载检查。macOS arm64 已完成，其他平台待执行。
- 在打包验证中执行一次真实 `knowledge.sqlite` 创建、写入和查询，而不只检查文件是否被 stage。
- 对 ABI 失败给出用户可读错误，并明确说明如何执行重建。
- Electron 使用 Electron ABI 原生模块；Vitest/普通 Node 使用 `.native/node/<版本-平台-架构-ABI>/` 隔离副本，不允许互相覆盖。

验收：

- `better-sqlite3` 可在开发版 Electron 中执行 `SELECT 1`。
- 点击“重建索引”不再出现 `NODE_MODULE_VERSION` 错误。
- 至少在当前 macOS 开发环境完成一次真实 FTS5 查询。
- 打包产物启动后能够创建或打开 `knowledge.sqlite`。
- Node v26 下知识库索引测试不再修改 Electron 原生模块。

#### P0-2：修复索引不可用时的回退检索（已完成）

涉及文件：

- `packages/runtime-knowledge/src/query/knowledge-search.ts`
- `packages/runtime-knowledge/src/query/knowledge-query.ts`
- `packages/runtime-node/src/host/knowledge-runtime.ts`

历史问题：早期回退路径只按标题和正文做子串匹配，没有应用版本状态、有效期和过滤条件；当前实现已补齐这些规则。

任务：

- 回退路径默认只保留活跃 Wiki 页面。
- 从 frontmatter 和 `policy-metadata.json` 读取 `revisionLabel`、`effectiveFrom`、`effectiveTo`、`status`。
- 支持 `current`、`as-of`、`all` 三种最小模式；`compare` 暂时明确返回“比较能力未启用”，不能静默当作全量查询。
- 回退命中必须返回 `versionStatus`、`effectiveFrom`、`effectiveTo`、`updatedAt` 和 `sourceLocator`。
- 回退路径支持 `documentIds`、`tags`、`updatedAfter` 等已有过滤条件。
- 标签回退不再只返回 `summary`，应返回可用于回答的正文片段。
- 回退结果明确标注 `source: tags`，让问答层知道当前不是 SQLite 索引结果。

验收：

- 索引不可用时，2025 版 400 元可以命中。
- 2024 版旧金额不会作为当前政策优先答案。
- 明确查询历史年份时，可以返回对应历史版本并标注“已替代/已过期”。
- 删除的 Wiki 页面不能进入回退结果。

#### P0-3：建立当前版本回归测试（核心场景已完成）

必须覆盖：

- 600 元改为 400 元后，默认查询只命中 400 元。
- 旧版本仍保留在数据库中，但状态为 `superseded`。
- SQLite 不可用时，回退查询仍只返回当前有效版本。
- 删除原文件后，SQLite 和回退查询都不再返回该文档。
- 同名文件覆盖后不会新增重复文档。
- 应用内删除原始文件后 Wiki 和 SQLite 同步清理。
- OCR 旁车文件不出现在知识库文件列表，也不参与 raws 扫描。

## 5. 阶段 P1：完成真正的增量索引和向量检索

### P1-1：接入实际 EmbeddingProvider（基础能力已完成，历史回填待补齐）

涉及文件：

- `packages/runtime-knowledge-index/src/ingest/embedding-indexer.ts`
- `packages/runtime-knowledge-index/src/ingest/http-embedding-provider.ts`
- `packages/runtime-knowledge/src/query/knowledge-search.ts`
- `apps/desktop/src/main/knowledge/knowledge-service.ts`
- `apps/desktop/src/main/knowledge/poller.ts`
- 知识库设置页和配置存储

任务：

- 定义桌面端的 embedding 配置来源：provider、model、endpoint、维度和隐私提示。
- 明确默认模式为 FTS5；用户主动配置并确认后才启用远程 embedding。
- 将 provider 传入首次同步、轮询同步、手动重建、单文档重建和查询。
- 记录 active model，模型变化时创建新向量表并重建，不覆盖旧模型数据。
- embedding 失败不阻塞 FTS5，必须显示向量降级原因和待处理数量。
- 查询端的 `semantic` 模式没有 provider 时返回明确错误或降级结果，不能静默伪装为语义检索。

验收：

- 设置中能看到当前向量模型和向量数量。
- 新增文档后 `vectors` 大于 0。
- `semantic` 查询能返回 `vectorScore`。
- `hybrid` 查询同时返回 lexical/vector 分数并进行 RRF 融合。
- embedding 服务失败时，关键词搜索仍然可用。

后续补齐任务（2026-12-05 已完成前三项）：

- ~~开启 Embedding 后检测现有文档的向量覆盖率；历史文档缺向量时显示“需要构建向量索引”~~（已完成：vectorCoverage 统计 + 设置页提示）。
- ~~增加“构建历史向量/重建向量索引”入口，并显示进度、成功数、失败数和剩余数~~（已完成：设置页「回填向量」）。
- ~~切换模型、维度或 provider 时标记向量索引过期，禁止把旧模型向量误当成新模型结果~~（已完成：切模型即建新向量表，回填切换 active model）。
- API Key、endpoint 修复并测试成功后，允许只重试待处理 embedding，不必重复整理 Wiki。
- 关闭向量时停止远程请求并强制 FTS5；已有本地向量是否删除应提供单独的隐私清理操作。

### P1-2：实现跨版本内容块复用（已完成）

当前实现已按 `document_id + content_hash + heading_path` 复用跨版本未变化块及其 embedding；后续仅维护一致性检查和统计口径。

任务：

- 以 `document_id + content_hash + heading_path` 建立可复用块查找。
- 新版本生成时，对未变化块复用正文、定位信息和 embedding 引用。
- 变化块创建新记录并只为变化块生成 embedding。
- 删除块不参与当前版本检索，但保留历史版本审计记录。
- 明确 `reusedBlocks` 统计含义，区分“同版本重复同步”和“跨版本复用”。
- 增加块级一致性检查，防止 FTS、content_block 和向量表互相缺行。

验收：

- 只改一段正文时，未改段落不重新生成 embedding。
- 未变内容块的 block identity 或复用引用可追溯。
- 新旧版本检索结果互不串版本。
- 重复同步不会产生重复 FTS 行和向量行。

### P1-3：完善文档来源和逻辑文档去重（后端与基础 UI 已完成）

任务：

- 保留物理文件、逻辑文档和文档版本三层身份。
- 同一文件内容重复上传：不创建新版本，只记录导入事件或来源资产。
- 同一内容不同文件名：生成 `duplicate_candidate`，不自动合并。
- 增加人工选择：合并为新版本、作为独立文档、标记为副本。
- 支持选择一个权威来源，回答引用优先使用权威来源。
- 增加重复候选列表和处理状态。
- 后续补齐权威来源选择，并让回答引用优先使用权威来源。

涉及数据：

- `document_asset`
- `document_relation`
- `document`
- `document_version`

验收：

- 相同文件重复上传后文档数和版本数不增加。
- 不同文件名但内容相同的文件不会静默合并。
- 用户确认合并后保持同一 `document_id` 并生成正确版本关系。

## 6. 阶段 P1：完善政策版本管理（后端与桌面 UI 均已完成）

### P1-4：版本生命周期和关系

当前状态：索引层已具备版本状态、关系、恢复和条款比较 API；桌面端已提供完整版本管理对话框（2026-12-09 补齐）。

支持状态：

```text
draft → pending_review → active → superseded
                              ├→ expired
                              └→ revoked
```

任务：

- 导入时从正文抽取候选发布日期、生效日期、失效日期和版本号。
- 对不确定字段显示确认卡片，不把推测直接当作正式元数据。
- 新版本默认不直接成为 active，允许用户确认版本关系。
- 写入 `supersedes`、`amends`、`supplements`、`interprets`、`revokes`、`references` 关系。
- 自动根据有效期刷新 `expired`。
- 明确撤销文档不能进入当前查询。
- 增加历史版本浏览、恢复为当前版本和查看关系链入口。

桌面 UI 任务（2026-12-09 已完成）：

- [x] 在知识库文档右键菜单提供「版本历史」入口，展示版本列表、状态、生效范围。
- [x] 提供版本确认、设为当前、撤销、恢复历史版本和查看关系链操作。
- [x] 提供两个版本的新增、删除、修改条款对比视图。

### P1-5：实现四种政策查询模式

当前状态：索引检索和回退检索已支持 `current`、`as-of`、`all`；`compare` 的索引层 API 已存在，回退路径会明确提示不可用。后续需要把这些状态和比较结果接入桌面端 UI/回答展示。

1. `current`：当前有效政策。
2. `as-of`：指定日期有效政策。
3. `compare`：指定两个版本并输出条款差异。
4. `all`：用户明确要求时查看全部历史版本。

要求：

- `compare` 不能只返回多个命中，必须提供新增、删除和修改条款。
- 旧版本命中时必须显示版本状态和生效范围。
- 不确定有效期时不得在回答中表述为“当前规定”。

## 7. 阶段 P1：索引运维和用户可观测性

### P1-6：索引状态页补齐（2026-12-05 已完成）

统计、全量重建、失败重试、孤立清理、备份恢复按钮，以及以下补齐项均已提供：

- ~~展示实际数据库路径、数据库大小、active/历史文档数、块数、FTS 行数、向量覆盖率~~。
- 展示 embedding 当前模型、待处理数量、失败阶段、错误摘要和受影响文档。
- ~~增加单文档“重新建立索引”入口~~。
- ~~增加“打开数据库所在目录”以及明确的索引备份入口~~。
### P1-7：自动恢复和任务状态

- 启动时发现数据库不存在：自动初始化。
- 发现 schema 不兼容：备份旧库，迁移或明确提示重建。
- ~~发现数据库损坏：保留备份并自动从 raws/wiki 重建一次；失败后再进入降级状态~~（已完成：同步入口遇 corrupt 自动备份重建，recovered 记录含备份路径）。
- 进程异常退出后，`running` 任务要恢复为 `pending` 或 `failed`，不能长期显示处理中。
- 失败任务需要记录尝试次数、阶段、开始时间、结束时间和重试结果。
- 日志只记录脱敏错误摘要，不记录知识库正文。

针对当前用户反馈追加：

- ~~为 raws 目录增加文件变化监听或短周期增量检查；Finder 删除原始文件后立即清理对应 Wiki 和 SQLite，不等待普通轮询周期~~（已完成：`raws-watcher.ts` fs.watch + 去抖对账）。
- ~~删除、移动、重命名事件要与加工轮互斥，避免监听事件与 LLM 整理轮同时修改 Wiki~~（已完成：对账在维护互斥内执行，加工中延后重试）。
- ~~数据库打开、迁移、查询或写入发现损坏时，先保留可恢复备份，再自动从 raws/wiki 重建；重建失败时明确显示降级原因~~（已完成）。
- ~~数据库损坏、ABI 不匹配、FTS5 缺失、sqlite-vec 缺失分别显示不同处理建议~~（已完成：IndexErrorKind 分类 + 设置页分类文案）。
## 8. 阶段 P2：引用、评测和发布验证

### P2-1：引用定位

- Markdown：支持文件链接和行号定位。
- PDF：记录页码；无法提供页码时明确标注仅支持文件级引用。
- DOCX：记录标题路径和段落序号。
- XLSX：记录工作表和单元格范围。
- 来源链接必须区分 raw 文件和 wiki 页面，不能把 wiki 相对路径拼到 raws 目录。

### P2-2：建立评测集

至少准备 50 个标注问题，覆盖：

- 精确术语
- 文件名和文件编号
- 同义改写
- 跨段落归纳
- 跨文档比较
- 当前政策和历史政策
- 已删除文档
- 不存在答案的问题

记录指标：

- Recall@5
- Recall@10
- MRR
- 引用准确率
- 旧版本误命中率
- 无依据回答率
- P50/P95 检索耗时

建议目标：

- 精确问题 Recall@10 ≥ 90%。
- 语义问题 Recall@10 ≥ 75%。
- 正确文档引用率 ≥ 90%。
- 删除文档默认命中率接近 0%。
- 本地检索 P95 ≤ 500ms，不含远程 embedding 生成时间。

### P2-3：跨平台和打包验证

至少完成：

- macOS arm64：Electron ABI、FTS5、sqlite-vec、写入和检索。
- macOS x64：同上。
- Windows x64：原生模块、路径含中文和空格、打包启动。
- Linux x64：原生模块、权限、打包启动。

每个平台验证：

- 首次启动。
- 升级启动和 schema 迁移。
- 创建索引。
- 修改文件并增量同步。
- 删除文件并过滤检索。
- sqlite-vec 不可用时退化到 FTS5。
- 数据库损坏后的备份与恢复。

## 9. 推荐实施顺序

```text
第 1 步  ✅ 完成 Embedding 历史文档回填、模型切换检测和向量覆盖率展示
第 2 步  ✅ 完成政策版本浏览、确认、恢复、关系链和 compare UI（2026-12-09）
第 3 步  ✅ 增加单文档重建、数据库路径/备份入口和失败详情
第 4 步  ✅ 增加 Finder 删除事件的即时 Wiki/SQLite 清理
第 5 步  ✅ 完成数据库损坏自动备份、重建和可操作错误提示
第 6 步  完成 macOS x64、Windows x64、Linux x64 的 Electron/打包真实验证（未开始）
第 7 步  建立 50 条评测集并记录 Recall、MRR、引用准确率和 P50/P95（未开始）
```

### 本轮补齐记录（2026-12-05）

| 任务 | 主要改动 | 验证 |
| --- | --- | --- |
| 向量回填与覆盖率 | `runtime-knowledge-index/src/ingest/embedding-indexer.ts`（missingVectorBlocks/backfillMissingVectors/vectorCoverage）、`apps/desktop/src/main/knowledge/{knowledge-service,ipc}.ts`、设置页「回填向量」与缺向量提示 | `test/vector-backfill.test.ts`、设置页组件测试 |
| 索引状态页 | `index-maintenance.ts` 失败详情、`KnowledgeBaseSettingsView` 单文档重建/数据库路径/打开目录 | `index-recovery.test.ts`、设置页组件测试 |
| Finder 删除即时清理 | 新增 `apps/desktop/src/main/knowledge/raws-watcher.ts`：fs.watch + 800ms 去抖，在维护互斥内逐页校对源文件、删 Wiki 页、重建缓存并同步 SQLite；加工中延后 3s 重试不打断 LLM 轮 | `raws-watcher.test.ts`（3 用例） |
| 损坏自动恢复 | 新增 `runtime-knowledge-index/src/db/index-errors.ts` 错误分类；`syncKnowledgeIndex` 遇 corrupt 先备份再从事实源重建一次，`IndexSyncResult.recovered` 透出备份路径；备份文件名同毫秒去重；`IndexStats.reasonKind` 贯通到设置页分类文案 | `index-recovery.test.ts` 新增 3 用例（分类、统计分类原因、自动备份重建） |

### 政策版本 UI 补齐记录（2026-12-09）

后端版本 API（`listKnowledgeVersions` / `listKnowledgeVersionRelations` / `confirmKnowledgeVersion` / `restoreKnowledgeVersion` / `compareKnowledgeVersions`）、IPC 与 preload 契约此前已就绪，本轮只补 renderer 缺口与 documentId 桥梁：

| 部分 | 主要改动 | 验证 |
| --- | --- | --- |
| documentId 桥梁 | `runtime-knowledge` 新增 `readWikiDocumentId(wikiAbsolutePath)`，从 wiki 页 frontmatter 读 id；桌面 `knowledge-service.resolveDocumentId` + IPC `astravia:kb:resolve-document-id` + preload `resolveDocumentId` 贯通。无 wiki 页或 frontmatter 损坏返回 null，UI 显示「尚未建立索引」而非崩溃 | `read-wiki-document-id.test.ts` 3 用例（合法/文件缺失/损坏） |
| 版本对话框 | `theme-ui/knowledge` 新增 `KnowledgeVersionHistoryDialogView`（版本列表、状态徽标、生效范围、设为当前/确认/撤销/恢复、关系链、两段式 compare 选择与条款 diff）；`desktop` 新增 `useKnowledgeVersionHistoryModel` 与 host 组件；知识库文件右键菜单在有 wiki 页时新增「版本历史」入口 | `KnowledgeVersionHistoryDialogView.test.tsx` 4 用例（列表渲染/设为当前/未索引态/compare 门禁） |
| i18n | 中英文 `settings.json` 补齐 `kbMenuVersions` 与 25 个 `kbVersions*` 键 | 根目录 `tsgo --noEmit` 与桌面端 `tsc --noEmit` 均通过 |

验证：runtime-knowledge 21 文件 119/119 + theme-ui knowledge 4/4（合计 22 文件 123/123）；`git diff --check` 通过。余下：macOS x64 / Windows x64 / Linux x64 真机打包验证（P2-3）。

## 10. 每阶段质量门禁

每个阶段完成前必须通过：

- 相关包 TypeScript 类型检查。
- Biome 格式和 lint 检查。
- 新增或修改行为对应的单元/集成测试。
- 真实文件流程测试：导入、覆盖、修改、删除、重建、查询。
- `git diff --check`。
- 开发版关键流程使用当前 Electron，而不是只用普通 Node 验证原生模块。

不得以“Node 下测试失败但 Electron 应该可以”为完成依据；原生依赖必须在实际 Electron 运行时验证。

## 11. 最终验收清单

- [x] 当前 macOS arm64 开发版可以加载 `better-sqlite3`，并执行 FTS5 查询。
- [x] `knowledge.sqlite` 自动生成于开发版知识库 `indexes/` 目录。
- [x] 600 元改为 400 元后，默认搜索只返回 400 元。
- [x] 索引不可用时，回退搜索同样不会返回已替代版本。
- [x] 同名文件覆盖有确认提示，确认后不会创建重复文档。
- [x] 通过应用删除文件后默认搜索不再命中，历史数据仍可审计。
- [x] 文件移动不新建版本，不重新生成 embedding。
- [x] 只修改一个段落时，仅变化块重新索引。
- [x] 配置 embedding 后，向量数量和语义检索结果可验证；历史文档可通过设置页「回填向量」补齐。
- [x] sqlite-vec 失败时自动退化到 FTS5。
- [x] 基础来源链接和 Markdown 定位已实现；PDF/DOCX/XLSX 需完成各格式真实验收。
- [x] 政策版本查看、确认、恢复、关系链和 compare UI 完成。
- [x] 索引失败页面提供失败详情、单文档重建和完整路径/备份操作。
- [x] Finder 删除后能即时清理 Wiki 和 SQLite，不依赖下一轮轮询。
- [x] 数据库损坏时自动备份并从 raws/wiki 恢复；损坏/版本超前/原生模块/被占用/FTS5 缺失分类提示。
- [ ] 完成 macOS x64、Windows x64、Linux x64 的真实打包验证。
- [ ] 完成 50 条评测集和性能基线。

## 12. 当前不纳入本轮的后续事项

- 云端知识库和多人协同。
- 文档级权限和组织级访问控制。
- 知识图谱、实体关系和复杂推理。
- 自动发现知识冲突并自动改写原始文件。
- 多向云盘同步和冲突合并。
- 全量历史版本的长期保留策略和自动压缩。
