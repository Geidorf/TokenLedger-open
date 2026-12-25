//! 后端直接给人看的文字用哪种语言，以及中英两句怎么并排写。
//!
//! 托盘、系统通知、命令行、告警推送和命令返回的错误句子都在后端成文：同一句会被界面、
//! 命令行、托盘与网关回应共用，所以中英两句写在同一处，由编译器核对占位符：
//!
//! - `msg!("找不到 {name}", "{name} was not found")`：写法同 `format!`，得到 `String`；
//! - `pick!("今日", "Today")`：不带参数，得到 `&'static str`；
//! - `Text`：要当常量用的句子；语言在读取时才定。
//!
//! 语言是进程级的：桌面端由界面告诉后端（`commands::set_ui_language`）并记在
//! `ui_language.json`（`language_file.rs`），下次启动在界面加载之前就能用；命令行见 `for_cli`。没有记录时是中文。
//! 新写的中文字面量不走这里会被 `npm run check:copy` 拦下。

use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Lang {
    #[default]
    Zh,
    En,
}

static ENGLISH: AtomicBool = AtomicBool::new(false);

#[cfg(test)]
thread_local! {
    static TEST_LANG: std::cell::Cell<Option<Lang>> = const { std::cell::Cell::new(None) };
}

pub(crate) fn current() -> Lang {
    #[cfg(test)]
    if let Some(lang) = TEST_LANG.get() {
        return lang;
    }
    if ENGLISH.load(Ordering::Relaxed) {
        Lang::En
    } else {
        Lang::Zh
    }
}

/// 本进程从现在起用哪种语言。
pub(crate) fn set_current(lang: Lang) {
    ENGLISH.store(lang == Lang::En, Ordering::Relaxed);
}

/// 命令行用哪种语言：`--lang` 最优先，其次是应用里选的，再次是系统语言；都没有就是中文。
pub(crate) fn for_cli(
    flag: Option<Lang>,
    saved: Option<Lang>,
    env: impl Fn(&str) -> Option<String>,
) -> Lang {
    flag.or(saved)
        .or_else(|| {
            // POSIX 的次序；空值与 `C`/`POSIX` 没有说明是哪种语言。
            let locale = ["LC_ALL", "LC_MESSAGES", "LANG"]
                .iter()
                .filter_map(|name| env(name))
                .find(|value| !value.is_empty())?;
            let name = locale.split(['.', '@']).next().unwrap_or_default();
            (!matches!(name, "C" | "POSIX")).then(|| from_locale(name))
        })
        .unwrap_or_default()
}

/// `zh`、`zh_CN`、`zh-Hans` 是中文，其余是英文。
pub(crate) fn from_locale(name: &str) -> Lang {
    let primary = name.split(['_', '-']).next().unwrap_or_default();
    if primary.eq_ignore_ascii_case("zh") {
        Lang::Zh
    } else {
        Lang::En
    }
}

/// 当常量用的一句话；`Display` 与 `get` 都取当前语言。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Text {
    zh: &'static str,
    en: &'static str,
}

impl Text {
    pub(crate) const fn new(zh: &'static str, en: &'static str) -> Self {
        Self { zh, en }
    }

    pub(crate) fn get(self) -> &'static str {
        match current() {
            Lang::Zh => self.zh,
            Lang::En => self.en,
        }
    }

    /// `text` 是否以这句话开头。落过盘的文字可能是另一种语言写的，两种都认。
    pub(crate) fn opens(self, text: &str) -> bool {
        text.starts_with(self.zh) || text.starts_with(self.en)
    }

    /// `text` 就是这句话，两种语言都认。
    pub(crate) fn is(self, text: &str) -> bool {
        text == self.zh || text == self.en
    }

    /// `text` 里是否有这句话，两种语言都认。
    pub(crate) fn is_in(self, text: &str) -> bool {
        text.contains(self.zh) || text.contains(self.en)
    }
}

impl std::fmt::Display for Text {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.pad(self.get())
    }
}

impl From<Text> for String {
    fn from(text: Text) -> Self {
        text.get().to_string()
    }
}

impl From<Text> for Box<dyn std::error::Error> {
    fn from(text: Text) -> Self {
        text.get().into()
    }
}

impl From<Text> for Cow<'static, str> {
    fn from(text: Text) -> Self {
        Cow::Borrowed(text.get())
    }
}

/// 中英各一句 `format!`，参数共用；得到当前语言的 `String`。
macro_rules! msg {
    ($zh:literal, $en:literal $(, $($args:tt)*)?) => {
        match $crate::language::current() {
            $crate::language::Lang::Zh => format!($zh $(, $($args)*)?),
            $crate::language::Lang::En => format!($en $(, $($args)*)?),
        }
    };
}

/// 中英各一句不带参数的文字；得到当前语言的 `&'static str`。
macro_rules! pick {
    ($zh:literal, $en:literal) => {
        $crate::language::Text::new($zh, $en).get()
    };
}

/// 在当前测试线程里换一种语言跑 `body`；别的测试线程不受影响。
#[cfg(test)]
pub(crate) fn with_lang<T>(lang: Lang, body: impl FnOnce() -> T) -> T {
    struct Restore(Option<Lang>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_LANG.set(self.0);
        }
    }
    let _restore = Restore(TEST_LANG.replace(Some(lang)));
    body()
}

/// 有没有汉字或全角标点：英文文案里都不该出现。
#[cfg(test)]
pub(crate) fn has_chinese(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(c, '\u{3000}'..='\u{303f}' | '\u{3400}'..='\u{9fff}' | '\u{ff00}'..='\u{ffef}')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| {
            pairs
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.to_string())
        }
    }

    #[test]
    fn cli_language_prefers_the_flag_then_the_app_then_the_system() {
        let german = [("LANG", "de_DE.UTF-8")];
        assert_eq!(
            for_cli(Some(Lang::Zh), Some(Lang::En), env(&german)),
            Lang::Zh
        );
        assert_eq!(for_cli(None, Some(Lang::Zh), env(&german)), Lang::Zh);
        assert_eq!(for_cli(None, None, env(&german)), Lang::En);
        assert_eq!(
            for_cli(None, None, env(&[("LANG", "zh_CN.UTF-8")])),
            Lang::Zh
        );
        // LC_ALL 盖过 LANG，空值不算。
        let mixed = [("LC_ALL", ""), ("LC_MESSAGES", "en_US"), ("LANG", "zh_CN")];
        assert_eq!(for_cli(None, None, env(&mixed)), Lang::En);
        // 没说语言的环境（脚本、容器）保持中文。
        assert_eq!(for_cli(None, None, env(&[("LANG", "C.UTF-8")])), Lang::Zh);
        assert_eq!(for_cli(None, None, env(&[])), Lang::Zh);
    }

    #[test]
    fn both_languages_share_their_arguments() {
        let name = "a";
        assert_eq!(msg!("{name}：{} 个", "{name}: {}", 2), "a：2 个");
        with_lang(Lang::En, || {
            assert_eq!(msg!("{name}：{} 个", "{name}: {}", 2), "a: 2");
            assert_eq!(pick!("今日", "Today"), "Today");
        });
        assert_eq!(pick!("今日", "Today"), "今日");
    }

    #[test]
    fn stored_text_is_recognised_in_either_language() {
        const GONE: Text = Text::new("客户端", "The client");
        assert!(GONE.opens("客户端提前断开。") && GONE.opens("The client left."));
        assert!(GONE.is_in("（客户端）") && !GONE.opens("（客户端）"));
    }
}
