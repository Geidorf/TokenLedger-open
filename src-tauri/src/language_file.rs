//! 界面语言的记录（`ui_language.json`）：主窗口写，下次启动与命令行读。
//! 与 `language.rs` 分开，是为了让那边不依赖别的模块，能被独立的示例程序直接引用。

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::language::Lang;

const LANGUAGE_FILE: &str = "ui_language.json";
const MAX_FILE_BYTES: usize = 1024;

/// `language` 缺失表示界面还没报过语言。
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    #[serde(default)]
    language: Option<Lang>,
}

/// 界面报过的语言；从没报过返回 `None`。
pub(crate) fn saved(app_data_dir: &Path) -> Option<Lang> {
    crate::private_state::load_json::<Saved>(app_data_dir, LANGUAGE_FILE, MAX_FILE_BYTES).language
}

pub(crate) fn save(app_data_dir: &Path, lang: Lang) {
    let state = Saved {
        language: Some(lang),
    };
    crate::private_state::save_json(app_data_dir, LANGUAGE_FILE, &state, "ui language");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_saved_language_survives_a_restart() {
        let dir =
            std::env::temp_dir().join(format!("tokenledger-ui-language-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(saved(&dir), None);
        save(&dir, Lang::En);
        assert_eq!(saved(&dir), Some(Lang::En));
        std::fs::write(dir.join(LANGUAGE_FILE), "{broken").unwrap();
        assert_eq!(saved(&dir), None);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
