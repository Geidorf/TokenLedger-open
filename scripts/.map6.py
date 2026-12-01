import io

p = 'docs/architecture/architecture-map.md'
s = io.open(p, encoding='utf-8').read()

start = s.index('## 门禁判据（`scripts/check-architecture.mjs`，共 10 条）')
end = s.index('\n## ', start + 10)

new_block = '''## 门禁判据按类别（逐条清单见 `scripts.md`）

**这里不写条数**：条数写在状态页与 `scripts.md`，两处都由判据核过；第三处再抄一遍只会漂
（曾经这里写着「共 10 条」，而脚本当时已经有 32 条）。下面按**类别**说明它们拦什么。

| 类别 | 拦什么 |
|---|---|
| 分层与依赖 | 跨层反向依赖、模块依赖环、`src/utils/**` 引入 React、`src/hooks/**` 依赖组件 |
| 泄漏 | 生产代码引用 `src/prototypes/**`；除 `main.tsx` 外引用开发 mock |
| 测试质量 | 测试里 `x.slice(x.indexOf(...))` 这类无锚点定位；每条判据的测试必须**构造违规样本**（不能只跑真实仓库） |
| 三份权威清单 | 环境变量（`environment.md`）、持久化文件（`state-files.md`）、脚本索引（`scripts.md`），均**双向**核对：漏登记与过期都报 |
| 文档与代码同源 | 状态页数字、架构地图分层表、脚本索引的自测条数、`DESIGN.md` 的 schema 版本、顶层模块清单、ADR 索引完整性与引用落地、当前事实类文档的路径与相对链接、文档里点名的 npm 脚本、工具链版本四处一致 |
| 契约 | 每份契约都必须被代码或文档引用 |
| 安卓 | 加密信封只允许白名单两处、偏好文件必须登记进 `state-files.md`、资源必须被引用、只走 RPC 不得直连表 |
| 门禁自身 | 判据脚本必须有测试、测试必须跑在 PR 主路径、CI 与本地 `npm run check` 的步骤对齐、`cargo test` 必须串行 |

'''

s = s[:start] + new_block + s[end + 1:]
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('§6 已改为按类别、不写条数')