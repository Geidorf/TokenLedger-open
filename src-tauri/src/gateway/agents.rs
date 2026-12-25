//! Agent registry for the config writer (T10.269, T10.291). Each Agent lives
//! in its own module, which knows where its files are, which keys to set and
//! how its client names itself. Codex has its own writer (`codex_config`).

use std::path::{Path, PathBuf};

mod claude_code;
mod crush;
mod gemini_cli;
mod goose;
mod hermes;
mod kimi;
mod minimax_code;
mod oh_my_opencode;
mod omp;
mod opencode;
mod pi;
mod zed;

use super::agent_config::{AgentConfig, AgentSpec};

/// 一个可接管的 Agent。各模块只导出自己的 `AGENT`；接管、崩溃恢复与 User-Agent 识别
/// 都从 [`AGENTS`] 取，新增一个 Agent 就是加一个模块并在这里登记。
struct Agent {
    id: &'static str,
    /// 它的客户端在 User-Agent 里自报的产品名前缀；空表示产品名就是 id 或不可识别。
    user_agents: &'static [&'static str],
    /// 读环境变量与主目录，找到配置文件的位置。
    discover: fn() -> Result<AgentSpec, String>,
}

const AGENTS: [&Agent; 12] = [
    &opencode::AGENT,
    &crush::AGENT,
    &gemini_cli::AGENT,
    &pi::AGENT,
    &kimi::AGENT,
    &hermes::AGENT,
    &goose::AGENT,
    &omp::AGENT,
    &zed::AGENT,
    &claude_code::AGENT,
    &oh_my_opencode::AGENT,
    &minimax_code::AGENT,
];

fn home() -> Result<PathBuf, String> {
    dirs::home_dir().ok_or_else(|| msg!("找不到用户主目录。", "Could not find your home folder."))
}

/// An absolute directory from `var`, else `fallback`.
fn env_dir(
    var: &str,
    fallback: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<PathBuf, String> {
    match std::env::var_os(var) {
        Some(value) if !value.is_empty() => {
            let dir = PathBuf::from(value);
            if dir.is_absolute() {
                Ok(dir)
            } else {
                Err(msg!(
                    "{var} 不是绝对路径，无法确定配置位置。",
                    "{var} is not an absolute path, so the config location is unknown."
                ))
            }
        }
        _ => fallback(),
    }
}

/// `$XDG_CONFIG_HOME`, else `~/.config` (also on macOS and Windows, which is
/// where these CLIs look).
fn config_home() -> Result<PathBuf, String> {
    env_dir("XDG_CONFIG_HOME", || Ok(home()?.join(".config")))
}

pub(super) fn discover(agent: &str, gateway_dir: &Path) -> Result<AgentConfig, String> {
    let entry = AGENTS
        .into_iter()
        .find(|entry| entry.id == agent)
        .ok_or_else(|| {
            msg!(
                "暂不支持 Agent「{agent}」。",
                "The agent “{agent}” is not supported yet."
            )
        })?;
    Ok(AgentConfig::new((entry.discover)()?, gateway_dir))
}

pub(super) fn ids() -> impl Iterator<Item = &'static str> {
    AGENTS.into_iter().map(|entry| entry.id)
}

/// "codex_cli_rs/0.48.0 (Mac OS 15.0; arm64)" → "codex". An unknown product
/// is kept as its own lowercase name.
pub(super) fn from_user_agent(user_agent: &str) -> Option<String> {
    // Gemini CLI in a VS Code-family terminal sends "CloudCodeVSCode/… proxy_client=geminicli".
    if user_agent.contains("proxy_client=geminicli") {
        return Some("gemini-cli".to_string());
    }
    let product = user_agent
        .split_whitespace()
        .next()?
        .split('/')
        .next()?
        .to_ascii_lowercase();
    if product.is_empty() {
        return None;
    }
    let known = std::iter::once(("codex", &["codex"][..]))
        .chain(AGENTS.map(|entry| (entry.id, entry.user_agents)))
        .find(|(_, prefixes)| prefixes.iter().any(|prefix| product.starts_with(prefix)));
    Some(match known {
        Some((id, _)) => id.to_string(),
        None => product.chars().take(32).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_agent_maps_to_agent_id() {
        for (user_agent, expected) in [
            ("codex_cli_rs/0.48.0 (Mac OS)", Some("codex")),
            ("claude-cli/2.3.1 (external, cli)", Some("claude-code")),
            ("claude-code/2.3.1", Some("claude-code")),
            ("opencode/1.0", Some("opencode")),
            ("GeminiCLI/0.62.0/chat/m1 (darwin)", Some("gemini-cli")),
            ("CloudCodeVSCode/0.62.0 (aidev_client; os_type=macOS; host_path=VSCode/3.2; proxy_client=geminicli)", Some("gemini-cli")),
            ("goose/1.2", Some("goose")),
            ("Crush/0.9", Some("crush")),
            ("SomethingElse/1", Some("somethingelse")),
            ("/1", None),
            ("", None),
        ] {
            assert_eq!(from_user_agent(user_agent).as_deref(), expected, "{user_agent}");
        }
    }

    /// 后端能接管的与界面列出来的必须是同一批，漏登记任何一边都在这里红。
    #[test]
    fn the_frontend_lists_exactly_the_registered_agents() {
        let source = include_str!("../../../src/features/gateway/agents.ts");
        let mut listed: Vec<&str> = source
            .split("  jsonAgent('")
            .skip(1)
            .filter_map(|rest| rest.split('\'').next())
            .collect();
        listed.sort_unstable();
        let mut registered: Vec<&str> = ids().collect();
        registered.sort_unstable();
        assert_eq!(listed, registered);
    }
}
