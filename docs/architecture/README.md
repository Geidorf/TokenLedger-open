# 架构治理材料

本目录是**工程结构本身**的事实源，与 `docs/DESIGN.md`（技术设计与跨端约束）分工如下：

| 问题 | 看哪里 |
|---|---|
| 某个功能怎么实现、跨端如何一致 | `docs/DESIGN.md`、`docs/contracts/**` |
| 模块怎么分层、谁拥有什么、依赖允许朝哪个方向 | 本目录 `architecture-map.md` |
| 已经做过的结构决策与代价 | 本目录 `decisions.md`（`ADR-ARCH-NNN`） |
| 还没做完的结构债、优先级、为什么排队 | 本目录 `backlog.md` |
| 哪些结构约束已经机器化 | `scripts/check-architecture.mjs`（`npm run check:architecture`） |

## 与 PROJECT.md 的关系

`docs/PROJECT.md` §7 的 `ADR-NNN` 记录**产品与平台**决策（契约、平台边界、发布门槛）。
`ADR-ARCH-NNN` 只记录**代码结构**决策：分层方向、模块所有权、去重与删除。
两者编号不互相占用；发生冲突时以 PRODUCT 侧的契约为准，结构决策不得改变统计口径。

## 维护方式

- 每完成一批结构调整，更新 `architecture-map.md` 里受影响的层与所有权，并在
  `decisions.md` 追加一条 `ADR-ARCH-NNN`（只追加，不改写历史结论）。
- `backlog.md` 里每项都要写清「为什么现在不做」，避免下一轮重复论证。
- 结构约束一旦确立，就把它变成 `scripts/check-architecture.mjs` 里的判据；
  只写在文档里的约定会退化。
