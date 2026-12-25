//! 恢复设置：「保留本机的」不改本机改过的任何一项，新电脑仍能拿到旧设置。

use super::*;

fn settings_of(pc: &Computer) -> AppSettings {
    settings::load_settings_result(&pc.app).unwrap()
}

fn save(pc: &Computer, edit: impl FnOnce(&mut AppSettings)) {
    let mut settings = settings_of(pc);
    edit(&mut settings);
    settings::save_settings_file(&pc.app, &settings).unwrap();
}

fn use_for_days(pc: &Computer, name: &str, days: u32) {
    let machine = crate::device_identity::local_machine_id(&pc.app);
    for day in 1..=days {
        pc.conn()
            .execute(
                "INSERT INTO token_logs (tool, model, input_tokens, output_tokens, cached_tokens,
                     timestamp, session_id, unique_key, machine_id)
                 VALUES ('claude', 'm', 1, 1, 0, ?1, 's', ?2, ?3)",
                params![
                    format!("2026-10-{day:02} 10:00:00"),
                    format!("{name}-{day}"),
                    machine
                ],
            )
            .unwrap();
    }
}

const SETUP: Sections = Sections {
    ledger: false,
    gateway_requests: false,
    providers: false,
    routing_groups: false,
    budgets: true,
    settings: true,
    prices: false,
    quota_alerts: true,
};

/// Restores with the answers the page starts from.
fn restore(pc: &Computer, bundle: &Bundle, conflict: Conflict) -> (Preview, ApplyResult) {
    let plan = preview(&pc.app, &pc.gateway, bundle, "d".into()).unwrap();
    let result = apply(
        &pc.app,
        &pc.gateway,
        bundle,
        &SETUP,
        conflict,
        plan.fill_untouched,
    )
    .unwrap();
    (plan, result)
}

#[test]
fn a_computer_in_use_keeps_days_starting_at_midnight() {
    let old = Computer::new("old");
    save(&old, |settings| settings.day_rollover_hour = 4);
    let bundle = old.export();
    let here = Computer::new("here");
    use_for_days(&here, "here", 7);

    let (plan, result) = restore(&here, &bundle, Conflict::KeepLocal);
    assert!(!plan.fill_untouched);
    assert_eq!(
        plan.setting_diffs,
        SettingDiffs {
            changed_here: 0,
            untouched_here: 1
        }
    );
    assert_eq!(settings_of(&here).day_rollover_hour, 0);
    let kept = SettingChanges {
        changed: 0,
        kept: 1,
    };
    assert_eq!(result.settings, Some(kept));
    assert!(!result.restart_suggested);

    let (_, result) = restore(&here, &bundle, Conflict::UseBackup);
    assert_eq!(settings_of(&here).day_rollover_hour, 4);
    assert_eq!(result.settings.unwrap().changed, 1);
}

#[test]
fn a_new_or_reinstalled_computer_gets_the_old_settings() {
    let old = Computer::new("old");
    save(&old, |settings| {
        settings.day_rollover_hour = 4;
        settings.scan_interval_secs = 1800;
    });
    use_for_days(&old, "old", 20);
    let bundle = old.export();
    for (name, days) in [("new", 0), ("few-days", 6), ("old", 20)] {
        // The last one is a reinstall: its logs hold the backup's own rows.
        let new = Computer::new(name);
        use_for_days(&new, name, days);
        save(&new, |settings| {
            settings.tray_text_enabled = !settings.tray_text_enabled
        });
        let changed_here = settings_of(&new).tray_text_enabled;
        let (plan, result) = restore(&new, &bundle, Conflict::KeepLocal);
        assert!(plan.fill_untouched, "{name}");
        let settings = settings_of(&new);
        assert_eq!(
            (settings.day_rollover_hour, settings.scan_interval_secs),
            (4, 1800)
        );
        assert_eq!(settings.tray_text_enabled, changed_here);
        assert_eq!(
            result.settings,
            Some(SettingChanges {
                changed: 2,
                kept: 1
            })
        );
        // Doing it again changes nothing.
        let (_, again) = restore(&new, &bundle, Conflict::KeepLocal);
        assert_eq!(again.settings.unwrap().changed, 0);
    }
}

#[test]
fn no_setting_changed_here_is_ever_overwritten() {
    let old = Computer::new("old");
    // Every switch flipped and every number moved, except on the other side.
    let flip = |settings: &AppSettings| -> AppSettings {
        let mut fields = serde_json::to_value(settings).unwrap();
        for (_, value) in fields.as_object_mut().unwrap() {
            if let Some(on) = value.as_bool() {
                *value = serde_json::json!(!on);
            }
        }
        serde_json::from_value::<AppSettings>(fields)
            .unwrap()
            .sanitized()
    };
    let bundle = old.export();
    let here = Computer::new("here");
    let mut local = flip(&AppSettings::default().sanitized());
    local.day_rollover_hour = 6;
    local.scan_interval_secs = 900;
    settings::save_settings_file(&here.app, &local).unwrap();
    let before = settings_of(&here);
    for fill in [false, true] {
        apply(
            &here.app,
            &here.gateway,
            &bundle,
            &SETUP,
            Conflict::KeepLocal,
            fill,
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(settings_of(&here)).unwrap(),
            serde_json::to_value(&before).unwrap()
        );
    }
}

#[test]
fn quota_alerts_and_budget_reminders_follow_the_same_rule() {
    let old = Computer::new("old");
    let alerts_on = QuotaAlertSettings {
        enabled: true,
        thresholds: vec![5],
    };
    alerts::save_settings(old.app.app_data_dir(), &alerts_on).unwrap();
    let budgets = |notify: bool, rules: Vec<BudgetRule>| BudgetSettings {
        notify: Some(notify),
        rules,
        ..BudgetSettings::default()
    };
    budget::save_settings(
        old.app.app_data_dir(),
        &budgets(true, vec![budget_rule("daily", 5.0)]),
    )
    .unwrap();
    let bundle = old.export();

    // In use, with reminders deliberately off.
    let here = Computer::new("here");
    use_for_days(&here, "here", 7);
    budget::save_settings(
        here.app.app_data_dir(),
        &budgets(false, vec![budget_rule("mine", 9.0)]),
    )
    .unwrap();
    let (_, result) = restore(&here, &bundle, Conflict::KeepLocal);
    assert_eq!(
        alerts::load_settings(here.app.app_data_dir()),
        QuotaAlertSettings::default()
    );
    assert_eq!(result.quota_alerts.unwrap().changed, 0);
    let kept = budget::load_settings(here.app.app_data_dir());
    assert_eq!(kept.notify, Some(false));
    assert_eq!(kept.rules.len(), 2);

    let new = Computer::new("new");
    let (_, result) = restore(&new, &bundle, Conflict::KeepLocal);
    assert_eq!(alerts::load_settings(new.app.app_data_dir()), alerts_on);
    assert_eq!(result.quota_alerts.unwrap().kept, 0);
    assert_eq!(
        budget::load_settings(new.app.app_data_dir()).notify,
        Some(true)
    );
}
