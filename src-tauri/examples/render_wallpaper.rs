// Standalone render harness for fast wallpaper-fidelity iteration on fixed sample
// numbers. For the real ledger use the wallpaper preview in Settings.
// Usage: cargo run --example render_wallpaper -- <out_dir> <width> <height>
use std::path::Path;

use chrono::{Duration, Local};

#[allow(dead_code, unused_macros)]
#[macro_use]
#[path = "../src/language.rs"]
mod language;
#[allow(dead_code)]
#[path = "../src/number_format.rs"]
mod number_format;
#[allow(dead_code)]
#[path = "../src/wallpaper/mod.rs"]
mod wallpaper;

fn sample_stats() -> wallpaper::WallStats {
    let now = Local::now();
    let hourly: Vec<i64> = (0..24).map(|hour| 40_000 + hour * 9_000).collect();
    wallpaper::WallStats {
        today_total: hourly.iter().sum(),
        yesterday_total: 1_480_000,
        today_requests: 386,
        yesterday_requests: 342,
        hourly_trend: hourly,
        yesterday_hourly_trend: (0..24).map(|hour| 30_000 + hour * 4_000).collect(),
        tool_distribution: vec![
            ("claude".to_string(), 860_000),
            ("codex".to_string(), 650_000),
            ("cursor".to_string(), 210_000),
        ],
        model_ranking: vec![
            ("claude-sonnet-5".to_string(), 900_000),
            ("gpt-5.6".to_string(), 560_000),
            ("composer-2.5".to_string(), 260_000),
        ],
        heatmap: (0..364)
            .map(|days| {
                let date = (now - Duration::days(days)).format("%Y-%m-%d").to_string();
                (date, days % 11 * 120_000)
            })
            .collect(),
        day_start_hour: 0,
        generated_at: now,
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let out_dir = args.get(1).cloned().unwrap_or_else(|| ".".to_string());
    let width: u32 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(3440);
    let height: u32 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(1440);
    println!("out: {out_dir}  {width}x{height}");
    std::fs::create_dir_all(&out_dir).unwrap();

    let stats = sample_stats();
    for (name, image) in [
        (
            "rs_desktop_new.png",
            wallpaper::draw_desktop_wallpaper_image(&stats, width * 2, height * 2),
        ),
        (
            "rs_lock_new.png",
            wallpaper::draw_lockscreen_wallpaper_image(&stats, width * 2, height * 2),
        ),
    ] {
        let Some(image) = image else {
            eprintln!("render failed: {name}");
            continue;
        };
        let filter = image::imageops::FilterType::CatmullRom;
        let path = Path::new(&out_dir).join(name);
        image::imageops::resize(&image, width, height, filter)
            .save(&path)
            .unwrap();
        println!("wrote {}", path.display());
    }
}
