//! 扫描工具清单：每个被扫描的工具一行，写下不止一处要用的事实。
//!
//! 扫描调度、「已安装工具」检测、历史费用重算名单、工具兜底价、长上下文分档和项目索引的
//! 记录前缀都从这里取。新增一个本机工具：写好扫描函数，在 [`SCAN_TOOLS`] 加一行，再把显示名
//! 与图表色登记到 `fixtures/`。`scanner/tests/catalog.rs` 核对清单本身是否登记齐全；
//! `scanner/fuzz_tests/catalog_rows.rs` 拿假数据跑每个登记的扫描入口，核对账本身份、记录前缀与
//! 占位名是否真是它写出的；兜底价与分档在 `pricing/tests/price_override_tests.rs` 逐个写死。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::antigravity::ANTIGRAVITY_CHECKPOINT_SOURCE_KIND;
use super::checkpoints::SourceCursorMap;
use super::cline::{scan_cline_family, CLINE_FAMILY_CHECKPOINT_SOURCE_KIND};
use super::codex::codex_homes;
use super::copilot::{scan_copilot, COPILOT_CLI_CHECKPOINT_SOURCE_KIND};
use super::dsh::{scan_dsh, DSH_CHECKPOINT_SOURCE_KIND};
use super::gemini::{scan_gemini, GEMINI_CLI_CHECKPOINT_SOURCE_KIND};
use super::goose::{goose_db_candidates, scan_goose};
use super::grok::{scan_grok, GROK_CHECKPOINT_SOURCE_KIND};
use super::helpers::opencode_like_db_path;
use super::kimi::{
    kimi_desktop_wire_candidates, kimi_wire_candidates, scan_kimi, scan_kimi_desktop,
    KIMI_CHECKPOINT_SOURCE_KIND, KIMI_DESKTOP_CHECKPOINT_SOURCE_KIND,
};
use super::minimax::scan_minimax_marvis_incremental;
use super::other_tools::{
    scan_deepseekgui, scan_hermes, scan_opencode_like, scan_qclaw, scan_tencent_marvis, scan_trae,
    scan_workbuddy, scan_zcode, DEEPSEEKGUI_CHECKPOINT_SOURCE_KIND, TRAE_CHECKPOINT_SOURCE_KIND,
    WORKBUDDY_PROJECT_CHECKPOINT_SOURCE_KIND,
};
use super::pi::{scan_pi, PI_CHECKPOINT_SOURCE_KIND};
use super::qwen::{scan_qwen, QWEN_CODE_CHECKPOINT_SOURCE_KIND};
use super::reasonix::scan_reasonix;
use super::types::LogRecord;
use crate::db::{ScanCheckpoint, ScanSourceCursor};

pub(crate) struct ScanTool {
    /// 设置里的扫描开关与「已安装工具」列表用的 id，不一定等于账本里的工具名。
    pub(crate) id: &'static str,
    pub(crate) label: &'static str,
    /// 任一路径存在就算装了这个工具。
    pub(crate) detect: &'static [DetectPath],
    /// 这个扫描器会写进 `token_logs.tool` 的身份。
    pub(crate) ledger: &'static [LedgerTool],
    /// 这个扫描器写出的 `unique_key` 前缀。
    pub(crate) sources: &'static [RecordSource],
    /// 来源没给型号时扫描器写的占位名，不进待定价型号列表。
    pub(crate) placeholder_models: &'static [&'static str],
    pub(crate) flow: ScanFlow,
}

pub(crate) enum DetectPath {
    Home(&'static str),
    /// `$XDG_CONFIG_HOME`，缺省 `~/.config`。
    Config(&'static str),
    /// `$XDG_DATA_HOME`，缺省 `~/.local/share`。
    Data(&'static str),
    /// 扫描函数实际会读的位置；装在别处、由环境变量指定或三个系统各不相同的工具用这一种。
    Scanned(fn(&Path) -> Vec<PathBuf>),
}

impl DetectPath {
    pub(crate) fn exists(&self, home: &Path, config_home: &Path, data_home: &Path) -> bool {
        match self {
            Self::Home(path) => home.join(path).exists(),
            Self::Config(path) => config_home.join(path).exists(),
            Self::Data(path) => data_home.join(path).exists(),
            Self::Scanned(paths) => paths(home).iter().any(|path| path.exists()),
        }
    }
}

/// 账本里的一个工具身份。
pub(crate) struct LedgerTool {
    pub(crate) id: &'static str,
    /// `true`：费用全部由本机价格表估算，保存价格时可以整体清空重算。
    /// `false`：来源可能自带账单，已存金额任何时候都不能清掉。
    pub(crate) cost_is_estimated: bool,
    /// 型号不在价格表里时用哪个条目估价。
    pub(crate) fallback_price: &'static str,
    /// 来源没写型号时的占位名，以及它单独用的估价条目；`None` 表示同样用 `fallback_price`。
    pub(crate) placeholder_price: Option<(&'static str, &'static str)>,
    /// 一行就是一次模型请求，可以按提示长度套用长上下文分档。
    pub(crate) per_request: bool,
}

const fn estimated(id: &'static str, fallback_price: &'static str) -> LedgerTool {
    LedgerTool {
        id,
        cost_is_estimated: true,
        fallback_price,
        placeholder_price: None,
        per_request: false,
    }
}

const fn may_report_cost(id: &'static str, fallback_price: &'static str) -> LedgerTool {
    LedgerTool {
        cost_is_estimated: false,
        ..estimated(id, fallback_price)
    }
}

impl LedgerTool {
    const fn per_request(self) -> Self {
        Self {
            per_request: true,
            ..self
        }
    }

    const fn pricing_placeholder(self, model: &'static str, price: &'static str) -> Self {
        Self {
            placeholder_price: Some((model, price)),
            ..self
        }
    }

    /// `model` 不在价格表里时用哪个条目估价。
    pub(crate) fn unlisted_price(&self, model: &str) -> &'static str {
        match self.placeholder_price {
            Some((placeholder, price)) if placeholder == model => price,
            _ => self.fallback_price,
        }
    }
}

pub(crate) struct RecordSource {
    pub(crate) prefix: &'static str,
    /// 项目索引按哪个来源族找工作目录；[`SourceFamily::Unknown`] 表示还不支持。
    pub(crate) family: SourceFamily,
}

const fn source(prefix: &'static str, family: SourceFamily) -> RecordSource {
    RecordSource { prefix, family }
}

type CheckpointedScan =
    fn(&mut Vec<LogRecord>, &HashMap<String, ScanCheckpoint>, &mut Vec<ScanCheckpoint>) -> usize;
type CursoredScan = fn(&mut Vec<LogRecord>, &SourceCursorMap, &mut Vec<ScanSourceCursor>) -> usize;

/// 扫描函数及它的增量方式。
pub(crate) enum ScanFlow {
    /// 自己读检查点，失败中止整轮扫描。
    Claude,
    /// 另有旧账本重建流程。
    Codex,
    /// 另带用量来源说明。
    Antigravity,
    /// 按文件检查点跳过没变的文件；第一项是检查点的来源种类。
    Checkpointed(&'static str, CheckpointedScan),
    /// 按来源游标只读新行。
    Cursored(CursoredScan),
    /// 每次全量重读，靠 `unique_key` 去重。
    Full(fn(&mut Vec<LogRecord>) -> usize),
}

impl ScanFlow {
    /// 要在扫描前载入的检查点种类。
    pub(crate) fn checkpoint_kind(&self) -> Option<&'static str> {
        match self {
            Self::Checkpointed(kind, _) => Some(kind),
            Self::Antigravity => Some(ANTIGRAVITY_CHECKPOINT_SOURCE_KIND),
            Self::Claude | Self::Codex | Self::Cursored(_) | Self::Full(_) => None,
        }
    }
}

fn scan_opencode(
    logs: &mut Vec<LogRecord>,
    cursors: &SourceCursorMap,
    pending_cursors: &mut Vec<ScanSourceCursor>,
) -> usize {
    let db_path = opencode_like_db_path("opencode");
    scan_opencode_like(logs, "opencode", &db_path, cursors, pending_cursors)
}

fn scan_kilo(
    logs: &mut Vec<LogRecord>,
    cursors: &SourceCursorMap,
    pending_cursors: &mut Vec<ScanSourceCursor>,
) -> usize {
    let db_path = opencode_like_db_path("kilo");
    scan_opencode_like(logs, "kilo", &db_path, cursors, pending_cursors)
}

fn scan_minimax(
    logs: &mut Vec<LogRecord>,
    cursors: &SourceCursorMap,
    pending_cursors: &mut Vec<ScanSourceCursor>,
) -> usize {
    // Framework-backed rows in ~/.mavis mirror requests that the native
    // opencode/kilo scanners already cover. Skip them iff the native DB file
    // exists — a stable rule that cannot flip between scan passes.
    scan_minimax_marvis_incremental(
        logs,
        opencode_like_db_path("opencode").exists(),
        opencode_like_db_path("kilo").exists(),
        cursors,
        pending_cursors,
    )
}

// 由不止一个扫描器写入的身份与前缀。
const OPENCODE: LedgerTool = may_report_cost("opencode", "minimax-model");
const KILO: LedgerTool = may_report_cost("kilo", "minimax-model");
const HERMES: LedgerTool = may_report_cost("hermes", "default");
const HERMES_ROWS: RecordSource = source("hermes_", SourceFamily::Hermes);

/// 次序就是扫描次序（同一 `unique_key` 先到先得），也是检测列表的展示次序。
pub(crate) static SCAN_TOOLS: &[ScanTool] = &[
    ScanTool {
        id: "claude",
        label: "Claude Code",
        detect: &[DetectPath::Home(".claude")],
        ledger: &[estimated("claude", "claude-unknown").per_request()],
        sources: &[source("claude_", SourceFamily::Claude)],
        placeholder_models: &["claude-unknown"],
        flow: ScanFlow::Claude,
    },
    ScanTool {
        id: "codex",
        label: "Codex",
        detect: &[DetectPath::Scanned(codex_homes)],
        ledger: &[estimated("codex", "codex-agent").per_request()],
        sources: &[source("codex_", SourceFamily::Codex)],
        placeholder_models: &["codex-agent"],
        flow: ScanFlow::Codex,
    },
    ScanTool {
        id: "opencode",
        label: "OpenCode",
        detect: &[
            DetectPath::Config("opencode"),
            DetectPath::Data("opencode/opencode.db"),
        ],
        ledger: &[OPENCODE],
        sources: &[source("opencode_", SourceFamily::OpenCode)],
        placeholder_models: &["opencode-model"],
        flow: ScanFlow::Cursored(scan_opencode),
    },
    ScanTool {
        id: "kilo",
        label: "Kilo",
        detect: &[DetectPath::Config("kilo"), DetectPath::Data("kilo/kilo.db")],
        ledger: &[KILO],
        sources: &[source("kilo_", SourceFamily::Kilo)],
        placeholder_models: &["kilo-model"],
        flow: ScanFlow::Cursored(scan_kilo),
    },
    ScanTool {
        id: "antigravity",
        label: "Antigravity",
        detect: &[DetectPath::Home(".gemini/antigravity")],
        ledger: &[estimated("antigravity", "gemini-3.5-flash-agent")],
        sources: &[source("antigravity_", SourceFamily::Antigravity)],
        placeholder_models: &["antigravity-unknown", "gemini-3.5-flash-agent"],
        flow: ScanFlow::Antigravity,
    },
    ScanTool {
        id: "minimax",
        label: "MiniMax",
        detect: &[DetectPath::Home(".minimax"), DetectPath::Home(".mavis")],
        // 来源报的 0 视为没报，账本里的金额全部来自估算。
        ledger: &[estimated("minimax", "minimax-model"), OPENCODE, KILO],
        sources: &[source("mavis_", SourceFamily::MiniMax)],
        placeholder_models: &["minimax-unknown", "minimax-model"],
        flow: ScanFlow::Cursored(scan_minimax),
    },
    ScanTool {
        id: "tencent-marvis",
        label: "Tencent Marvis",
        detect: &[DetectPath::Home(".marvis")],
        ledger: &[estimated("marvis", "minimax-model")],
        sources: &[source("marvis_tencent_", SourceFamily::MarvisTencent)],
        placeholder_models: &["marvis-unknown"],
        flow: ScanFlow::Cursored(scan_tencent_marvis),
    },
    ScanTool {
        id: "workbuddy",
        label: "WorkBuddy",
        detect: &[DetectPath::Home(".workbuddy")],
        ledger: &[may_report_cost("workbuddy", "default")],
        // 查找取第一个匹配的前缀，长的在前。
        sources: &[
            source("workbuddy_project_", SourceFamily::WorkBuddyProject),
            source("workbuddy_", SourceFamily::WorkBuddyAgent),
        ],
        placeholder_models: &["workbuddy-model", "workbuddy-workbuddy-agent"],
        flow: ScanFlow::Checkpointed(WORKBUDDY_PROJECT_CHECKPOINT_SOURCE_KIND, scan_workbuddy),
    },
    ScanTool {
        id: "qclaw",
        label: "QClaw",
        detect: &[DetectPath::Home(".qclaw")],
        ledger: &[may_report_cost("qclaw", "default"), HERMES],
        sources: &[source("qclaw_jsonl_", SourceFamily::Qclaw), HERMES_ROWS],
        placeholder_models: &["qclaw-model", "hermes-model"],
        flow: ScanFlow::Full(scan_qclaw),
    },
    ScanTool {
        id: "hermes",
        label: "Hermes",
        detect: &[DetectPath::Home(".hermes")],
        ledger: &[HERMES],
        sources: &[HERMES_ROWS],
        placeholder_models: &["hermes-agent"],
        flow: ScanFlow::Full(scan_hermes),
    },
    ScanTool {
        id: "reasonix",
        label: "Reasonix",
        detect: &[DetectPath::Home(".reasonix")],
        ledger: &[may_report_cost("reasonix", "reasonix-agent")],
        sources: &[source("reasonix_", SourceFamily::Reasonix)],
        placeholder_models: &["reasonix-agent"],
        flow: ScanFlow::Full(scan_reasonix),
    },
    ScanTool {
        id: "trae",
        label: "Trae",
        detect: &[DetectPath::Home(".trae")],
        ledger: &[
            estimated("trae", "minimax-model").pricing_placeholder("trae-unknown", "minimax-m2.7")
        ],
        sources: &[source("trae_", SourceFamily::Trae)],
        placeholder_models: &["trae-unknown"],
        flow: ScanFlow::Checkpointed(TRAE_CHECKPOINT_SOURCE_KIND, scan_trae),
    },
    ScanTool {
        id: "deepseekgui",
        label: "DeepSeek GUI",
        detect: &[DetectPath::Home(".deepseekgui")],
        ledger: &[estimated("deepseek", "deepseek")
            .pricing_placeholder("deepseek-unknown", "deepseek-v4-pro")],
        sources: &[source("deepseekgui_", SourceFamily::DeepSeekGui)],
        placeholder_models: &["deepseek-unknown"],
        flow: ScanFlow::Checkpointed(DEEPSEEKGUI_CHECKPOINT_SOURCE_KIND, scan_deepseekgui),
    },
    ScanTool {
        id: "dsh",
        label: "DSH",
        detect: &[DetectPath::Home(".dsh")],
        ledger: &[estimated("dsh", "default")],
        sources: &[source("dsh_", SourceFamily::Dsh)],
        placeholder_models: &["dsh-unknown"],
        flow: ScanFlow::Checkpointed(DSH_CHECKPOINT_SOURCE_KIND, scan_dsh),
    },
    ScanTool {
        id: "grok",
        label: "Grok",
        detect: &[DetectPath::Home(".grok")],
        ledger: &[estimated("grok", "grok-4.3").per_request()],
        sources: &[source("grok_", SourceFamily::Grok)],
        placeholder_models: &["grok-unknown"],
        flow: ScanFlow::Checkpointed(GROK_CHECKPOINT_SOURCE_KIND, scan_grok),
    },
    ScanTool {
        id: "gemini",
        label: "Gemini CLI",
        detect: &[DetectPath::Home(".gemini")],
        ledger: &[estimated("gemini", "gemini-3.5-flash").per_request()],
        sources: &[source("gemini_cli_", SourceFamily::Gemini)],
        placeholder_models: &["gemini-unknown"],
        flow: ScanFlow::Checkpointed(GEMINI_CLI_CHECKPOINT_SOURCE_KIND, scan_gemini),
    },
    ScanTool {
        id: "zcode",
        label: "ZCode",
        detect: &[DetectPath::Home(".zcode")],
        ledger: &[estimated("zcode", "default")],
        sources: &[source("zcode_", SourceFamily::Zcode)],
        placeholder_models: &[],
        flow: ScanFlow::Full(scan_zcode),
    },
    ScanTool {
        id: "kimi",
        label: "Kimi CLI",
        detect: &[DetectPath::Scanned(kimi_wire_candidates)],
        ledger: &[estimated("kimi", "kimi-k2.6")],
        sources: &[source("kimi_", SourceFamily::Kimi)],
        placeholder_models: &["kimi-unknown"],
        flow: ScanFlow::Checkpointed(KIMI_CHECKPOINT_SOURCE_KIND, scan_kimi),
    },
    ScanTool {
        id: "kimidesktop",
        label: "Kimi Desktop",
        detect: &[DetectPath::Scanned(|_| kimi_desktop_wire_candidates())],
        ledger: &[estimated("kimidesktop", "kimi-k2.6")],
        sources: &[source("kimidesktop_", SourceFamily::KimiDesktop)],
        placeholder_models: &["kimi-unknown"],
        flow: ScanFlow::Checkpointed(KIMI_DESKTOP_CHECKPOINT_SOURCE_KIND, scan_kimi_desktop),
    },
    ScanTool {
        id: "pi",
        label: "Pi",
        detect: &[DetectPath::Home(".pi")],
        // Pi is a multi-provider harness: a discovered model can belong to any
        // vendor, so the honest fallback is the generic default price, not a
        // specific model from one provider.
        ledger: &[estimated("pi", "default")],
        sources: &[source("pi_", SourceFamily::Pi)],
        placeholder_models: &["pi-unknown"],
        flow: ScanFlow::Checkpointed(PI_CHECKPOINT_SOURCE_KIND, scan_pi),
    },
    ScanTool {
        id: "qwen",
        label: "Qwen Code",
        detect: &[DetectPath::Home(".qwen")],
        ledger: &[estimated("qwen", "default")],
        sources: &[source("qwen_", SourceFamily::Qwen)],
        placeholder_models: &["qwen-unknown"],
        flow: ScanFlow::Checkpointed(QWEN_CODE_CHECKPOINT_SOURCE_KIND, scan_qwen),
    },
    ScanTool {
        id: "copilot",
        label: "Copilot CLI",
        detect: &[DetectPath::Home(".copilot")],
        ledger: &[estimated("copilot", "default")],
        sources: &[source("copilot_", SourceFamily::Copilot)],
        placeholder_models: &["copilot-unknown"],
        flow: ScanFlow::Checkpointed(COPILOT_CLI_CHECKPOINT_SOURCE_KIND, scan_copilot),
    },
    ScanTool {
        id: "cline",
        label: "Cline",
        detect: &[DetectPath::Home(".cline")],
        ledger: &[
            may_report_cost("cline", "default"),
            may_report_cost("roo", "default"),
            may_report_cost("kilocode", "default"),
        ],
        sources: &[
            source("cline_", SourceFamily::Unknown),
            source("roo_", SourceFamily::Unknown),
            source("kilocode_", SourceFamily::Unknown),
        ],
        placeholder_models: &["cline-unknown", "roo-unknown", "kilocode-unknown"],
        flow: ScanFlow::Checkpointed(CLINE_FAMILY_CHECKPOINT_SOURCE_KIND, scan_cline_family),
    },
    ScanTool {
        id: "goose",
        label: "Goose",
        detect: &[DetectPath::Scanned(goose_db_candidates)],
        ledger: &[may_report_cost("goose", "default")],
        sources: &[source("goose_", SourceFamily::Unknown)],
        placeholder_models: &["goose-unknown"],
        flow: ScanFlow::Cursored(scan_goose),
    },
];

/// 所有账本身份；由两个扫描器写入的会出现两次，内容相同。
pub(crate) fn ledger_tools() -> impl Iterator<Item = &'static LedgerTool> {
    SCAN_TOOLS.iter().flat_map(|tool| tool.ledger)
}

/// 按账本工具名查身份，不分大小写；网关等其他来源写入的工具不在清单里。
pub(crate) fn ledger_tool(id: &str) -> Option<&'static LedgerTool> {
    ledger_tools().find(|tool| tool.id.eq_ignore_ascii_case(id))
}

pub(crate) fn record_sources() -> impl Iterator<Item = &'static RecordSource> {
    SCAN_TOOLS.iter().flat_map(|tool| tool.sources)
}

/// Source family, decided by the `unique_key` prefix (spec §2.1): the `tool`
/// column is ambiguous (MiniMax rows may be `opencode`; two Hermes stores).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum SourceFamily {
    Claude,
    Codex,
    OpenCode,
    Kilo,
    MiniMax,
    WorkBuddyProject,
    Qclaw,
    Hermes,
    Reasonix,
    DeepSeekGui,
    Dsh,
    Grok,
    Gemini,
    Zcode,
    Kimi,
    KimiDesktop,
    Pi,
    Qwen,
    Copilot,
    Antigravity,
    MarvisTencent,
    Trae,
    WorkBuddyAgent,
    Unknown,
}

impl SourceFamily {
    pub(crate) fn from_unique_key(unique_key: &str) -> Self {
        record_sources()
            .find(|source| unique_key.starts_with(source.prefix))
            .map_or(Self::Unknown, |source| source.family)
    }

    /// Inverse of [`SourceFamily::as_str`], for rows stored in the index.
    pub(crate) fn parse(value: &str) -> Option<Self> {
        record_sources()
            .map(|source| source.family)
            .chain(std::iter::once(Self::Unknown))
            .find(|family| family.as_str() == value)
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::OpenCode => "opencode",
            Self::Kilo => "kilo",
            Self::MiniMax => "minimax",
            Self::WorkBuddyProject => "workbuddy_project",
            Self::Qclaw => "qclaw",
            Self::Hermes => "hermes",
            Self::Reasonix => "reasonix",
            Self::DeepSeekGui => "deepseekgui",
            Self::Dsh => "dsh",
            Self::Grok => "grok",
            Self::Gemini => "gemini",
            Self::Zcode => "zcode",
            Self::Kimi => "kimi",
            Self::KimiDesktop => "kimidesktop",
            Self::Pi => "pi",
            Self::Qwen => "qwen",
            Self::Copilot => "copilot",
            Self::Antigravity => "antigravity",
            Self::MarvisTencent => "marvis_tencent",
            Self::Trae => "trae",
            Self::WorkBuddyAgent => "workbuddy_agent",
            Self::Unknown => "unknown",
        }
    }

    /// Families whose logs record no working directory (spec §2.2 “无”).
    pub(crate) fn is_supported(self) -> bool {
        !matches!(
            self,
            Self::Antigravity
                | Self::MarvisTencent
                | Self::Trae
                | Self::WorkBuddyAgent
                | Self::Unknown
        )
    }
}
