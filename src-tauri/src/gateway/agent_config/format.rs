//! 四种配置文件格式的读写：`.env`、TOML、YAML、JSONC。
//!
//! 从 `agent_config.rs` 切出。被接管的 agent 配置文件格式各不相同，而且**都允许注释**——
//! 这一层负责在保留原有格式与注释的前提下改我们关心的那几个键：
//!
//! - `.env` 逐行处理，保留 `export` 前缀与引号风格；
//! - TOML 走 `toml_edit`（保注释），YAML 走 `yaml_edit`，JSONC 走 `json_comments`；
//! - 读不到的文件不是错误（`Ok(None)`），读得到但解析失败才是错误。
//!
//! 上一层的「受管键」逻辑（`agent_config.rs`）只用这里的访问器，不碰任何格式细节。

use std::path::Path;

use super::jsonc;
use super::yaml::YamlDoc;
use super::Render;
use serde_json::{Map, Value};
use toml_edit::{Document, Item, Table};

/// A dotenv file (`.env`, `foo.env`) is read as `KEY → string` and rewritten
/// line by line, so comments, blank lines and other keys stay as they were.
pub(super) fn is_env(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name == ".env" || name.ends_with(".env"))
}

/// `(key, value, has export prefix)` of a `KEY=value` line.
pub(super) fn env_assignment(line: &str) -> Option<(&str, String, bool)> {
    let trimmed = line.trim_start();
    if trimmed.starts_with('#') {
        return None;
    }
    let (exported, rest) = match trimmed.strip_prefix("export ") {
        Some(rest) => (true, rest),
        None => (false, trimmed),
    };
    let (key, value) = rest.split_once('=')?;
    let key = key.trim();
    if key.is_empty() || key.contains(char::is_whitespace) {
        return None;
    }
    let value = value.trim();
    let quoted = ['"', '\'', '`'].into_iter().find_map(|quote| {
        let inner = value.strip_prefix(quote)?;
        inner.find(quote).map(|end| inner[..end].to_string())
    });
    let value = quoted.unwrap_or_else(|| {
        let bare = value.find(" #").map_or(value, |index| &value[..index]);
        bare.trim().to_string()
    });
    Some((key, value, exported))
}

pub(super) fn parse_env(text: &str) -> Map<String, Value> {
    text.lines()
        .filter_map(env_assignment)
        .map(|(key, value, _)| (key.to_string(), Value::from(value)))
        .collect()
}

pub(super) fn env_line(key: &str, value: &Value, exported: bool) -> String {
    let value = value
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| value.to_string());
    let plain = !value.is_empty()
        && !value
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '#' | '"' | '\'' | '`' | '\\'));
    let value = if plain {
        value
    } else {
        format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
    };
    format!("{}{key}={value}", if exported { "export " } else { "" })
}

pub(super) fn serialize_env(original: Option<&[u8]>, doc: &Map<String, Value>) -> Vec<u8> {
    let original = original.map(String::from_utf8_lossy).unwrap_or_default();
    let mut written = std::collections::HashSet::new();
    let mut lines = Vec::new();
    for line in original.lines() {
        let Some((key, value, exported)) = env_assignment(line) else {
            lines.push(line.to_string());
            continue;
        };
        written.insert(key.to_string());
        match doc.get(key) {
            Some(next) if next.as_str() == Some(value.as_str()) => lines.push(line.to_string()),
            Some(next) => lines.push(env_line(key, next, exported)),
            None => {}
        }
    }
    for (key, value) in doc {
        if !written.contains(key) {
            lines.push(env_line(key, value, false));
        }
    }
    let mut text = lines.join("\n");
    text.push('\n');
    text.into_bytes()
}

pub(super) fn text<'a>(bytes: &'a [u8], path: &Path, name: &str) -> Result<&'a str, String> {
    std::str::from_utf8(bytes).map_err(|_| {
        msg!(
            "{name} 配置不是 UTF-8 文本：{}",
            "The {name} config is not UTF-8 text: {}",
            path.display()
        )
    })
}

pub(super) fn parse_toml(text: &str, path: &Path, name: &str) -> Result<Document, String> {
    text.parse::<Document>().map_err(|_| {
        msg!(
            "{name} 配置不是有效的 TOML，未做改动：{}",
            "The {name} config is not valid TOML. Nothing was changed: {}",
            path.display()
        )
    })
}

pub(super) fn parse_yaml(text: &str, path: &Path, name: &str) -> Result<YamlDoc, String> {
    YamlDoc::parse(text).map_err(|_| {
        msg!(
            "{name} 配置里有本工具不能安全改写的 YAML，未做改动：{}",
            "The {name} config contains YAML this tool cannot edit safely. Nothing was changed: {}",
            path.display()
        )
    })
}

pub(super) fn toml_value(value: &toml_edit::Value) -> Value {
    use toml_edit::Value as T;
    match value {
        T::String(text) => Value::from(text.value().as_str()),
        T::Integer(number) => Value::from(*number.value()),
        T::Float(number) => Value::from(*number.value()),
        T::Boolean(flag) => Value::from(*flag.value()),
        T::Datetime(time) => Value::from(time.value().to_string()),
        T::Array(items) => Value::Array(items.iter().map(toml_value).collect()),
        T::InlineTable(table) => Value::Object(
            table
                .iter()
                .map(|(key, value)| (key.to_string(), toml_value(value)))
                .collect(),
        ),
    }
}

pub(super) fn toml_table(table: &Table) -> Map<String, Value> {
    table
        .iter()
        .map(|(key, item)| (key.to_string(), toml_item(item)))
        .collect()
}

pub(super) fn toml_item(item: &Item) -> Value {
    match item {
        Item::None => Value::Null,
        Item::Value(value) => toml_value(value),
        Item::Table(table) => Value::Object(toml_table(table)),
        Item::ArrayOfTables(tables) => Value::Array(
            tables
                .iter()
                .map(|table| Value::Object(toml_table(table)))
                .collect(),
        ),
    }
}

/// `parent[key]` as a standard `[table]`, created when missing; errors on an
/// inline table or another type rather than reformatting it.
pub fn toml_child<'a>(parent: &'a mut Table, key: &str) -> Result<&'a mut Table, String> {
    if parent.get(key).is_none() {
        let mut table = Table::new();
        table.set_implicit(true);
        parent.insert(key, Item::Table(table));
    }
    parent
        .get_mut(key)
        .and_then(Item::as_table_mut)
        .ok_or_else(|| {
            msg!(
                "配置里的「{key}」不是标准表格写法，为安全起见未做改动。",
                "“{key}” in the config is not a standard table. To be safe, nothing was changed."
            )
        })
}

/// Sets a value, keeping the comments and spacing around an existing one.
pub fn toml_set(table: &mut Table, key: &str, value: impl Into<toml_edit::Value>) {
    let mut value = value.into();
    if let Some(existing) = table.get_mut(key).and_then(Item::as_value_mut) {
        *value.decor_mut() = existing.decor().clone();
        *existing = value;
    } else {
        table.insert(key, Item::Value(value));
    }
}

pub(super) fn parse(
    bytes: &[u8],
    path: &Path,
    name: &str,
    render: &Render,
) -> Result<Map<String, Value>, String> {
    let text = text(bytes, path, name)?;
    match render {
        Render::Toml(_) => return Ok(toml_table(parse_toml(text, path, name)?.as_table())),
        Render::Yaml(_) => {
            return parse_yaml(text, path, name)?
                .to_map()
                .map_err(|_| msg!(
                    "{name} YAML 配置结构无法安全读取，未做改动。",
                    "The structure of the {name} YAML config could not be read safely. Nothing was changed."
                ))
        }
        Render::Json(_) => {}
    }
    if is_env(path) {
        return Ok(parse_env(text));
    }
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err(msg!(
            "{name} 配置顶层不是 JSON 对象，未做改动：{}",
            "The top level of the {name} config is not a JSON object. Nothing was changed: {}",
            path.display()
        )),
        Err(_) => jsonc::parse(text).ok_or_else(|| {
            msg!(
                "{name} 配置不是有效的 JSON 或 JSONC 对象，为安全起见未做改动：{}",
                "The {name} config is not a valid JSON or JSONC object. To be safe, nothing was changed: {}",
                path.display()
            )
        }),
    }
}

/// JSONC files (comments or trailing commas) are patched in place so the
/// comments survive; standard JSON keeps the plain rewrite.
pub(super) fn render_jsonc(
    raw: Option<&[u8]>,
    doc: &Map<String, Value>,
    path: &Path,
    name: &str,
) -> Option<Result<Vec<u8>, String>> {
    let text = std::str::from_utf8(raw?).ok()?;
    if text.trim().is_empty() || serde_json::from_str::<Value>(text).is_ok() {
        return None;
    }
    Some(
        jsonc::patch(text, doc)
            .map(String::into_bytes)
            .map_err(|_| {
                msg!(
                    "{name} 配置含注释或尾逗号且无法安全定位改动，为安全起见未做改动：{}",
                    "The {name} config has comments or trailing commas and the edit could not be placed safely. Nothing was changed: {}",
                    path.display()
                )
            }),
    )
}

pub(super) fn serialize(map: &Map<String, Value>) -> Vec<u8> {
    let mut text = serde_json::to_string_pretty(map).unwrap_or_else(|_| "{}".to_string());
    text.push('\n');
    text.into_bytes()
}

/// `parent[key]` as an object, created when missing; errors on another type.
pub fn object_at<'a>(
    parent: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Map<String, Value>, String> {
    let entry = parent
        .entry(key.to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    entry.as_object_mut().ok_or_else(|| {
        msg!(
            "配置里的「{key}」不是对象，为安全起见未做改动。",
            "“{key}” in the config is not an object. To be safe, nothing was changed."
        )
    })
}

/// `parent[key]` as an array, created when missing; errors on another type.
pub fn array_at<'a>(
    parent: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Vec<Value>, String> {
    let entry = parent
        .entry(key.to_string())
        .or_insert_with(|| Value::Array(Vec::new()));
    entry.as_array_mut().ok_or_else(|| {
        msg!(
            "配置里的「{key}」不是数组，为安全起见未做改动。",
            "“{key}” in the config is not an array. To be safe, nothing was changed."
        )
    })
}

/// Read-only path lookup through nested objects.
pub fn lookup<'a>(map: &'a Map<String, Value>, path: &[&str]) -> Option<&'a Value> {
    let (first, rest) = path.split_first()?;
    let mut value = map.get(*first)?;
    for key in rest {
        value = value.as_object()?.get(*key)?;
    }
    Some(value)
}

pub fn lookup_str<'a>(map: &'a Map<String, Value>, path: &[&str]) -> Option<&'a str> {
    lookup(map, path).and_then(Value::as_str)
}
