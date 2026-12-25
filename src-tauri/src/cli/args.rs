//! 手写的参数解析：命令少、选项少，不为此引入解析库。

use crate::language::{Lang, Text};
use crate::machine_report::{GatewayArgs, RangeArg, UsageArgs, UsageGroup};
use crate::usage::LedgerExportFormat;

pub(crate) const HELP: Text = Text::new(
    "\
tokenledger-cli —— TokenLedger 命令行

用法：tokenledger-cli <命令> [选项] [--json]

命令：
  usage [范围]            用量合计（默认今日）
      --by agent|model|account   按 Agent / 模型 / 账号拆分
      --agent <名>               只看某个 Agent（可重复，不分大小写）
      --model <名>               只看某个模型（可重复，不分大小写）
  quota                   订阅额度剩余（只读设置里已授权的来源）
  budget                  预算状态
  gateway [--limit N]     本机网关状态与最近 N 条路由（默认 10）
  scan                    立即扫描本机日志入库，并更新查询用的统计快照
  export [范围]           导出账本（默认全部）
      --format csv|json          默认 csv
      --output <文件>            写到文件；默认写到标准输出
  status [--no-quota]     一行摘要，给状态栏插件用
  mcp                     以 stdio 运行只读 MCP 服务，给 Agent 用（见 docs/mcp.md）
  help                    显示本帮助
  version                 显示版本

范围：today | week | month | year | all，或 --from YYYY-MM-DD --to YYYY-MM-DD
全局选项：--json 输出 JSON（字段见 docs/cli.md）
          --lang zh|en 选择文字语言；默认跟随桌面端，没设过时看系统语言

数据目录与桌面端相同；设置环境变量 TOKENLEDGER_APPDATA 可指向别的目录。
退出码：0 成功，1 执行失败，2 参数错误。
",
    "\
tokenledger-cli — the TokenLedger command line

Usage: tokenledger-cli <command> [options] [--json]

Commands:
  usage [range]           Usage totals (today by default)
      --by agent|model|account   Split by agent, model or account
      --agent <name>             Only this agent (repeatable, case-insensitive)
      --model <name>             Only this model (repeatable, case-insensitive)
  quota                   What is left of your plan quotas (only sources allowed in settings)
  budget                  Budget status
  gateway [--limit N]     Local gateway status and the last N routes (10 by default)
  scan                    Scan logs on this computer now and refresh the snapshot queries use
  export [range]          Export the ledger (all of it by default)
      --format csv|json          csv by default
      --output <file>            Write to a file; standard output by default
  status [--no-quota]     A one-line summary for status bar plugins
  mcp                     Run the read-only MCP server over stdio for agents (see docs/mcp.md)
  help                    Show this help
  version                 Show the version

Ranges: today | week | month | year | all, or --from YYYY-MM-DD --to YYYY-MM-DD
Global options: --json prints JSON (fields are listed in docs/cli.md)
                --lang zh|en chooses the language; it follows the desktop app, then the system

Uses the same data folder as the desktop app; set TOKENLEDGER_APPDATA to use another one.
Exit codes: 0 success, 1 failure, 2 wrong arguments.
",
);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ExportArgs {
    /// `None` 导出整本账本。
    pub range: Option<RangeArg>,
    pub format: LedgerExportFormat,
    pub output: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Command {
    Usage(UsageArgs),
    Quota,
    Budget,
    Gateway(GatewayArgs),
    Scan,
    Export(ExportArgs),
    Status { quota: bool },
    Help,
    Version,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Invocation {
    pub command: Command,
    pub json: bool,
}

const RANGES: [&str; 5] = ["today", "week", "month", "year", "all"];
const MAX_GATEWAY_LIMIT: usize = 500;

/// 逐个取参数；`--name value` 与 `--name=value` 两种写法都认。
struct Cursor<'a> {
    args: &'a [String],
    index: usize,
}

impl<'a> Cursor<'a> {
    fn next(&mut self) -> Option<&'a str> {
        let value = self.args.get(self.index)?;
        self.index += 1;
        Some(value.as_str())
    }

    fn value_for(&mut self, flag: &str, inline: Option<&'a str>) -> Result<&'a str, String> {
        if let Some(value) = inline {
            return Ok(value);
        }
        match self.next() {
            Some(value) if !value.starts_with("--") => Ok(value),
            _ => Err(msg!("{flag} 需要一个值", "{flag} needs a value")),
        }
    }
}

fn split_flag(arg: &str) -> (&str, Option<&str>) {
    match arg.split_once('=') {
        Some((flag, value)) if flag.starts_with("--") => (flag, Some(value)),
        _ => (arg, None),
    }
}

fn valid_date(value: &str) -> Result<String, String> {
    chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map(|date| date.format("%Y-%m-%d").to_string())
        .map_err(|_| {
            msg!(
                "日期 {value} 应为 YYYY-MM-DD",
                "The date {value} must be written as YYYY-MM-DD"
            )
        })
}

/// 收集范围：位置参数 `today` 等，或 `--from`/`--to`（必须成对）。
#[derive(Default)]
struct RangeBuilder {
    named: Option<String>,
    from: Option<String>,
    to: Option<String>,
}

impl RangeBuilder {
    fn take_positional(&mut self, value: &str) -> Result<bool, String> {
        let lower = value.to_ascii_lowercase();
        if !RANGES.contains(&lower.as_str()) {
            return Ok(false);
        }
        if self.named.is_some() {
            return Err(msg!("只能指定一个范围", "Only one range can be given"));
        }
        self.named = Some(lower);
        Ok(true)
    }

    fn build(self) -> Result<Option<RangeArg>, String> {
        match (self.named, self.from, self.to) {
            (Some(_), Some(_), _) | (Some(_), _, Some(_)) => Err(msg!(
                "范围名与 --from/--to 不能同时使用",
                "A range name cannot be combined with --from/--to"
            )),
            (Some(named), None, None) => Ok(Some(RangeArg::Named(named))),
            (None, Some(start), Some(end)) => {
                if start > end {
                    return Err(msg!(
                        "--from 不能晚于 --to",
                        "--from cannot be later than --to"
                    ));
                }
                Ok(Some(RangeArg::Custom { start, end }))
            }
            (None, None, None) => Ok(None),
            _ => Err(msg!(
                "--from 与 --to 需要同时给出",
                "--from and --to must be given together"
            )),
        }
    }
}

/// 先把 `--lang` 摘出来：其余参数写错时，报错也要用选定的语言。
pub(crate) fn take_lang(args: Vec<String>) -> Result<(Option<Lang>, Vec<String>), String> {
    let mut lang = None;
    let mut rest = Vec::with_capacity(args.len());
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let value = match split_flag(&arg) {
            ("--lang", Some(value)) => Some(value.to_string()),
            ("--lang", None) => args.next(),
            _ => {
                rest.push(arg);
                continue;
            }
        };
        lang = Some(match value.as_deref() {
            Some("zh") => Lang::Zh,
            Some("en") => Lang::En,
            _ => return Err(msg!("--lang 只接受 zh 或 en", "--lang accepts zh or en")),
        });
    }
    Ok((lang, rest))
}

pub(crate) fn parse(args: &[String]) -> Result<Invocation, String> {
    let mut json = false;
    let mut rest: Vec<String> = Vec::with_capacity(args.len());
    for arg in args {
        match arg.as_str() {
            "--json" => json = true,
            "-h" | "--help" => {
                return Ok(Invocation {
                    command: Command::Help,
                    json,
                })
            }
            "-V" | "--version" => {
                return Ok(Invocation {
                    command: Command::Version,
                    json,
                })
            }
            _ => rest.push(arg.clone()),
        }
    }
    let mut cursor = Cursor {
        args: &rest,
        index: 0,
    };
    let command = match cursor.next() {
        None | Some("help") => Command::Help,
        Some("version") => Command::Version,
        Some("usage") => parse_usage(&mut cursor)?,
        Some("quota") => no_options("quota", &mut cursor, Command::Quota)?,
        Some("budget") => no_options("budget", &mut cursor, Command::Budget)?,
        Some("scan") => no_options("scan", &mut cursor, Command::Scan)?,
        Some("gateway") => parse_gateway(&mut cursor)?,
        Some("export") => parse_export(&mut cursor)?,
        Some("status") => parse_status(&mut cursor)?,
        Some(other) => return Err(msg!("未知命令 {other}", "Unknown command {other}")),
    };
    Ok(Invocation { command, json })
}

fn no_options(name: &str, cursor: &mut Cursor<'_>, command: Command) -> Result<Command, String> {
    match cursor.next() {
        None => Ok(command),
        Some(extra) => Err(msg!(
            "{name} 不认识参数 {extra}",
            "{name} does not know the argument {extra}"
        )),
    }
}

fn parse_usage(cursor: &mut Cursor<'_>) -> Result<Command, String> {
    let mut range = RangeBuilder::default();
    let mut by = None;
    let mut tools = Vec::new();
    let mut models = Vec::new();
    while let Some(arg) = cursor.next() {
        let (flag, inline) = split_flag(arg);
        match flag {
            "--by" => {
                by = Some(match cursor.value_for(flag, inline)? {
                    "agent" | "tool" => UsageGroup::Agent,
                    "model" => UsageGroup::Model,
                    "account" | "provider" => UsageGroup::Account,
                    other => {
                        return Err(msg!(
                            "--by 只接受 agent、model、account，收到 {other}",
                            "--by accepts agent, model or account, not {other}"
                        ))
                    }
                })
            }
            "--agent" | "--tool" => tools.push(cursor.value_for(flag, inline)?.to_string()),
            "--model" => models.push(cursor.value_for(flag, inline)?.to_string()),
            "--from" => range.from = Some(valid_date(cursor.value_for(flag, inline)?)?),
            "--to" => range.to = Some(valid_date(cursor.value_for(flag, inline)?)?),
            _ if range.take_positional(arg)? => {}
            _ => {
                return Err(msg!(
                    "usage 不认识参数 {arg}",
                    "usage does not know the argument {arg}"
                ))
            }
        }
    }
    Ok(Command::Usage(UsageArgs {
        range: range
            .build()?
            .unwrap_or_else(|| RangeArg::Named("today".to_string())),
        by,
        tools,
        models,
    }))
}

fn parse_gateway(cursor: &mut Cursor<'_>) -> Result<Command, String> {
    let mut limit = 10;
    while let Some(arg) = cursor.next() {
        let (flag, inline) = split_flag(arg);
        match flag {
            "--limit" | "-n" => {
                let raw = cursor.value_for(flag, inline)?;
                limit = raw
                    .parse::<usize>()
                    .ok()
                    .filter(|value| (1..=MAX_GATEWAY_LIMIT).contains(value))
                    .ok_or_else(|| {
                        msg!(
                            "--limit 应为 1 到 {MAX_GATEWAY_LIMIT} 的整数",
                            "--limit must be a whole number from 1 to {MAX_GATEWAY_LIMIT}"
                        )
                    })?;
            }
            _ => {
                return Err(msg!(
                    "gateway 不认识参数 {arg}",
                    "gateway does not know the argument {arg}"
                ))
            }
        }
    }
    Ok(Command::Gateway(GatewayArgs { limit }))
}

fn parse_export(cursor: &mut Cursor<'_>) -> Result<Command, String> {
    let mut range = RangeBuilder::default();
    let mut format = LedgerExportFormat::Csv;
    let mut output = None;
    while let Some(arg) = cursor.next() {
        let (flag, inline) = split_flag(arg);
        match flag {
            "--format" => {
                format = match cursor.value_for(flag, inline)? {
                    "csv" => LedgerExportFormat::Csv,
                    "json" => LedgerExportFormat::Json,
                    other => {
                        return Err(msg!(
                            "--format 只接受 csv 或 json，收到 {other}",
                            "--format accepts csv or json, not {other}"
                        ))
                    }
                }
            }
            "--output" | "-o" => output = Some(cursor.value_for(flag, inline)?.to_string()),
            "--from" => range.from = Some(valid_date(cursor.value_for(flag, inline)?)?),
            "--to" => range.to = Some(valid_date(cursor.value_for(flag, inline)?)?),
            _ if range.take_positional(arg)? => {}
            _ => {
                return Err(msg!(
                    "export 不认识参数 {arg}",
                    "export does not know the argument {arg}"
                ))
            }
        }
    }
    Ok(Command::Export(ExportArgs {
        range: range.build()?,
        format,
        output,
    }))
}

fn parse_status(cursor: &mut Cursor<'_>) -> Result<Command, String> {
    let mut quota = true;
    while let Some(arg) = cursor.next() {
        match arg {
            "--no-quota" => quota = false,
            _ => {
                return Err(msg!(
                    "status 不认识参数 {arg}",
                    "status does not know the argument {arg}"
                ))
            }
        }
    }
    Ok(Command::Status { quota })
}
