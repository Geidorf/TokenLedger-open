//! 扫描清单：每个受支持的工具会去哪里找数据、本机有没有。
//!
//! 位置只来自 [`SCAN_TOOLS`] 的 `locations`，与扫描入口用的是同一组函数；这里不再列一份目录。
//! 只看路径是否存在，不打开任何文件。

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::catalog::{ScanTool, SCAN_TOOLS};
use super::types::ScanOptions;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanInventoryLocation {
    /// 展开后的本机路径；在家目录下的写成 `~` 开头，界面与日志里不出现用户名。
    pub path: String,
    pub exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanInventoryTool {
    /// 设置里扫描开关用的 id。
    pub id: &'static str,
    pub name: String,
    /// 设置里是否开着这个工具的扫描。
    pub enabled: bool,
    /// 至少一个位置在本机存在。
    pub detected: bool,
    pub locations: Vec<ScanInventoryLocation>,
}

/// 家目录下的路径写成 `~` 开头，其余原样。
pub(crate) fn abbreviate_home(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".to_string(),
        Ok(rest) => format!(
            "~{}{}",
            std::path::MAIN_SEPARATOR,
            native_separators(rest).display()
        ),
        Err(_) => native_separators(path).display().to_string(),
    }
}

/// 按本机的分隔符重拼一遍：目录表里用 `a/b` 写的相对段，在 Windows 上不该显示成
/// `~\.tool/sessions` 这样正反斜杠混着的路径。
fn native_separators(path: &Path) -> std::path::PathBuf {
    path.components().collect()
}

/// 这个扫描开关在界面上叫什么：它自己的账本身份的显示名；另有独立开关的身份
/// （例如 MiniMax 行里的 OpenCode）不算在内。
fn tool_name(tool: &ScanTool, tools: &[ScanTool], display_name: &dyn Fn(&str) -> String) -> String {
    let mut names = Vec::<String>::new();
    for (index, ledger) in tool.ledger.iter().enumerate() {
        let has_own_switch = tools
            .iter()
            .any(|other| other.id != tool.id && other.id == ledger.id);
        if index > 0 && has_own_switch {
            continue;
        }
        let name = display_name(ledger.id);
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names.join(" / ")
}

fn inventory_of(
    tools: &[ScanTool],
    options: &ScanOptions,
    home: &Path,
    display_name: &dyn Fn(&str) -> String,
) -> Vec<ScanInventoryTool> {
    tools
        .iter()
        .map(|tool| {
            let mut seen = Vec::<PathBuf>::new();
            let mut locations = Vec::new();
            for path in (tool.locations)(options) {
                if seen.contains(&path) {
                    continue;
                }
                locations.push(ScanInventoryLocation {
                    path: abbreviate_home(&path, home),
                    exists: path.exists(),
                });
                seen.push(path);
            }
            ScanInventoryTool {
                id: tool.id,
                name: tool_name(tool, tools, display_name),
                enabled: options.is_tool_enabled(tool.id),
                detected: locations.iter().any(|location| location.exists),
                locations,
            }
        })
        .collect()
}

/// 全部受支持工具的扫描位置，次序同扫描次序。
pub(crate) fn scan_inventory(
    options: &ScanOptions,
    display_name: &dyn Fn(&str) -> String,
) -> Vec<ScanInventoryTool> {
    inventory_of(
        SCAN_TOOLS,
        options,
        &super::helpers::get_home_dir(),
        display_name,
    )
}

#[cfg(test)]
mod tests {
    use super::super::catalog::{RecordSource, ScanFlow, SourceFamily};
    use super::super::test_support::temp_root;
    use super::*;
    use crate::scanner::catalog::LedgerTool;
    use std::sync::Mutex;

    static ROOT: Mutex<Option<PathBuf>> = Mutex::new(None);

    fn fake_locations(options: &ScanOptions) -> Vec<PathBuf> {
        let root = ROOT.lock().unwrap().clone().unwrap();
        let mut paths = vec![
            root.join("home/.tool/sessions"),
            root.join("home/.tool/sessions"),
            root.join("elsewhere/data.db"),
        ];
        paths.extend(options.codex_extra_dirs.iter().map(PathBuf::from));
        paths
    }

    fn no_scan(_: &mut Vec<crate::scanner::types::LogRecord>) -> usize {
        0
    }

    const fn ledger(id: &'static str) -> LedgerTool {
        LedgerTool {
            id,
            cost_is_estimated: true,
            fallback_price: "default",
            placeholder_price: None,
            per_request: false,
        }
    }

    const SOURCES: &[RecordSource] = &[RecordSource {
        prefix: "x_",
        family: SourceFamily::Unknown,
    }];

    const fn tool(id: &'static str, ledger: &'static [LedgerTool]) -> ScanTool {
        ScanTool {
            id,
            ledger,
            sources: SOURCES,
            placeholder_models: &[],
            flow: ScanFlow::Full(no_scan),
            locations: fake_locations,
        }
    }

    #[test]
    fn paths_under_home_are_shortened_and_others_are_left_alone() {
        let home = Path::new("/home/someone");
        let sep = std::path::MAIN_SEPARATOR;
        assert_eq!(abbreviate_home(home, home), "~");
        assert_eq!(
            abbreviate_home(&home.join(".codex").join("sessions"), home),
            format!("~{sep}.codex{sep}sessions")
        );
        // 只是前缀相同的另一个目录不算家目录下；不缩写的路径也按本机分隔符显示。
        assert_eq!(
            abbreviate_home(Path::new("/home/someone-else/.codex"), home),
            native_separators(Path::new("/home/someone-else/.codex"))
                .display()
                .to_string()
        );
        assert_eq!(
            abbreviate_home(Path::new("/data/codex"), home),
            native_separators(Path::new("/data/codex"))
                .display()
                .to_string()
        );
    }

    #[test]
    fn each_tool_lists_where_it_looks_and_whether_that_exists() {
        let root = temp_root("scan_inventory");
        let home = root.join("home");
        std::fs::create_dir_all(home.join(".tool/sessions")).unwrap();
        *ROOT.lock().unwrap() = Some(root.clone());
        static TOOLS: &[ScanTool] = &[
            tool("first", &[ledger("first")]),
            tool("family", &[ledger("family"), ledger("sibling")]),
            tool("wrapper", &[ledger("wrapper"), ledger("first")]),
        ];
        let options = ScanOptions {
            codex_extra_dirs: vec![root.join("extra").display().to_string()],
            disabled_tools: ["family".to_string()].into(),
            ..ScanOptions::default()
        };
        let upper = |id: &str| id.to_uppercase();
        let inventory = inventory_of(TOOLS, &options, &home, &upper);
        let sep = std::path::MAIN_SEPARATOR;
        assert_eq!(
            inventory[0].locations,
            vec![
                ScanInventoryLocation {
                    path: format!("~{sep}.tool{sep}sessions"),
                    exists: true
                },
                ScanInventoryLocation {
                    path: root.join("elsewhere").join("data.db").display().to_string(),
                    exists: false
                },
                ScanInventoryLocation {
                    path: root.join("extra").display().to_string(),
                    exists: false
                },
            ],
            "重复的位置只列一次，设置里的附加目录也在内"
        );
        assert!(inventory[0].detected && inventory[0].enabled);
        assert!(
            !inventory[1].enabled,
            "设置里关掉的工具照样列出，只是标成没开"
        );
        assert_eq!(
            inventory
                .iter()
                .map(|tool| tool.name.as_str())
                .collect::<Vec<_>>(),
            ["FIRST", "FAMILY / SIBLING", "WRAPPER"],
            "另有独立开关的身份不写进别的工具的名字里"
        );
        let json = serde_json::to_value(&inventory[0]).unwrap();
        assert_eq!(json["id"], "first");
        assert_eq!(json["locations"][0]["exists"], true);

        std::fs::remove_dir_all(home.join(".tool")).unwrap();
        assert!(!inventory_of(TOOLS, &options, &home, &upper)[0].detected);
    }

    #[test]
    fn the_real_catalog_gives_every_tool_a_name_and_a_place_to_look() {
        let inventory = scan_inventory(&ScanOptions::default(), &|id| id.to_string());
        assert_eq!(inventory.len(), SCAN_TOOLS.len());
        for tool in &inventory {
            assert!(!tool.name.is_empty(), "{}", tool.id);
            assert!(!tool.locations.is_empty(), "{} 没有登记扫描位置", tool.id);
        }
        let name = |id: &str| {
            inventory
                .iter()
                .find(|tool| tool.id == id)
                .map(|tool| tool.name.clone())
                .unwrap()
        };
        assert_eq!(name("minimax"), "minimax");
        assert_eq!(name("qclaw"), "qclaw");
        assert_eq!(name("cline"), "cline / roo / kilocode");
        assert_eq!(name("tencent-marvis"), "marvis");
    }
}
