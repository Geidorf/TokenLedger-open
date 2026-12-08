//! 壁纸绘制原语：像素级画布操作，不认识任何业务概念。
//!
//! 从 `wallpaper.rs`（6,496 行）切出的第一块。这里只有「怎么把东西画到 `RgbaImage` 上」——
//! 渐变背景、圆角卡片、折线/虚线/点线、圆环、多边形、文字测量与截断、系统字体加载。
//!
//! 它们此前与「读统计、算环比、排版面板」混在同一个文件里，结果是想调一处抗锯齿半径，
//! 要在 6,000 行里先找到绘制代码。分出来后，每个面板文件只调用这些原语，不再关心像素细节。

use ab_glyph::{Font, FontRef, ScaleFont};
use image::{Rgba, RgbaImage};
use std::fs;

use super::PixelRect;

pub(super) fn blend_colors(bg: Rgba<u8>, fg: Rgba<u8>, fg_alpha: u8) -> Rgba<u8> {
    let a_fg = fg_alpha as f32 / 255.0;
    let a_bg = bg[3] as f32 / 255.0;
    let out_a = a_fg + a_bg * (1.0 - a_fg);
    if out_a == 0.0 {
        return Rgba([0, 0, 0, 0]);
    }
    let r = (fg[0] as f32 * a_fg + bg[0] as f32 * a_bg * (1.0 - a_fg)) / out_a;
    let g = (fg[1] as f32 * a_fg + bg[1] as f32 * a_bg * (1.0 - a_fg)) / out_a;
    let b = (fg[2] as f32 * a_fg + bg[2] as f32 * a_bg * (1.0 - a_fg)) / out_a;
    Rgba([r as u8, g as u8, b as u8, (out_a * 255.0) as u8])
}

/// Draws vertical background gradient.
pub(super) fn draw_vertical_gradient(img: &mut RgbaImage, top: Rgba<u8>, bottom: Rgba<u8>) {
    let h = img.height();
    let w = img.width();
    for y in 0..h {
        let t = y as f32 / (h - 1) as f32;
        let color = Rgba([
            (top[0] as f32 + (bottom[0] as f32 - top[0] as f32) * t) as u8,
            (top[1] as f32 + (bottom[1] as f32 - top[1] as f32) * t) as u8,
            (top[2] as f32 + (bottom[2] as f32 - top[2] as f32) * t) as u8,
            255,
        ]);
        for x in 0..w {
            img.put_pixel(x, y, color);
        }
    }
}

/// Draws soft radial gradient (ambient blur blob).
pub(super) fn draw_ambient_blob(
    img: &mut RgbaImage,
    cx: i32,
    cy: i32,
    radius: i32,
    color: Rgba<u8>,
    max_alpha: u8,
) {
    let w = img.width() as i32;
    let h = img.height() as i32;

    let x_start = (cx - radius).max(0);
    let x_end = (cx + radius).min(w - 1);
    let y_start = (cy - radius).max(0);
    let y_end = (cy + radius).min(h - 1);

    let radius_f = radius as f32;

    for y in y_start..=y_end {
        for x in x_start..=x_end {
            let dx = x - cx;
            let dy = y - cy;
            let dist = ((dx * dx + dy * dy) as f32).sqrt();
            if dist < radius_f {
                let factor = (1.0 - dist / radius_f).powf(1.6);
                let alpha = (max_alpha as f32 * factor) as u8;
                if alpha > 0 {
                    let pixel = img.get_pixel_mut(x as u32, y as u32);
                    *pixel = blend_colors(*pixel, color, alpha);
                }
            }
        }
    }
}

/// Helper to render rounded rectangle cards.
pub(super) fn draw_card(
    img: &mut RgbaImage,
    bounds: PixelRect,
    radius: i32,
    fill: Rgba<u8>,
    border: Rgba<u8>,
) {
    let (x1, y1, x2, y2) = bounds;
    let w = img.width() as i32;
    let h = img.height() as i32;

    let card_w = x2 - x1;
    let card_h = y2 - y1;
    let half_w = card_w as f32 / 2.0;
    let half_h = card_h as f32 / 2.0;
    // A full capsule/pill (e.g. the model-ranking bar and the change-pill
    // background, both drawn with `radius = height / 2`) has `radius` exactly
    // equal to `half_h`; clamping here keeps the SDF below well-defined for
    // that case and for any caller that over-specifies the radius.
    let r_f = (radius as f32).max(0.0).min(half_w).min(half_h);
    let center_x = x1 as f32 + half_w;
    let center_y = y1 as f32 + half_h;

    let x_start = x1.max(0);
    let x_end = x2.min(w - 1);
    let y_start = y1.max(0);
    let y_end = y2.min(h - 1);

    for y in y_start..=y_end {
        for x in x_start..=x_end {
            let px = x as f32;
            let py = y as f32;

            // Signed distance to the rounded-rect boundary (<= 0 is inside),
            // via the standard rounded-box SDF (Inigo Quilez's `sdRoundBox`):
            // clamp each axis to >= 0 *before* combining them, rather than the
            // previous ad hoc branch on `dx > 0 && dy > 0`. The old branch
            // treated a point as "in the rounded corner" whenever both axes
            // were past the straight-edge zone — but when `radius == half_h`
            // (this capsule case), `half_h - r_f` is 0, so `qy` is >= 0 for
            // almost every row, misclassifying nearly the whole shape as
            // "corner" and letting the border colour (or a no-op transparent
            // border) cover the entire card instead of a thin ring (T10.210;
            // this is what made the model-ranking bar fail to draw at all).
            let qx = (px - center_x).abs() - (half_w - r_f);
            let qy = (py - center_y).abs() - (half_h - r_f);
            let dist = qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r_f;

            if dist <= 0.0 {
                let pixel = img.get_pixel_mut(x as u32, y as u32);
                let on_border = dist > -1.5;
                if on_border {
                    *pixel = blend_colors(*pixel, border, border[3]);
                } else {
                    *pixel = blend_colors(*pixel, fill, fill[3]);
                }
            }
        }
    }
}

/// Draw a straight line with arbitrary thickness and alpha.
pub(super) fn draw_line(
    img: &mut RgbaImage,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    color: Rgba<u8>,
    thickness: f32,
) {
    let w = img.width() as i32;
    let h = img.height() as i32;

    let min_x = (x1.min(x2) - thickness).floor() as i32;
    let max_x = (x1.max(x2) + thickness).ceil() as i32;
    let min_y = (y1.min(y2) - thickness).floor() as i32;
    let max_y = (y1.max(y2) + thickness).ceil() as i32;

    let min_x = min_x.max(0);
    let max_x = max_x.min(w - 1);
    let min_y = min_y.max(0);
    let max_y = max_y.min(h - 1);

    let l_vec_x = x2 - x1;
    let l_vec_y = y2 - y1;
    let l_len_sq = l_vec_x * l_vec_x + l_vec_y * l_vec_y;

    if l_len_sq == 0.0 {
        return;
    }

    for y in min_y..=max_y {
        for x in min_x..=max_x {
            let px = x as f32;
            let py = y as f32;

            let t = ((px - x1) * l_vec_x + (py - y1) * l_vec_y) / l_len_sq;
            let t_clamped = t.clamp(0.0, 1.0);

            let proj_x = x1 + t_clamped * l_vec_x;
            let proj_y = y1 + t_clamped * l_vec_y;

            let dx = px - proj_x;
            let dy = py - proj_y;
            let dist = (dx * dx + dy * dy).sqrt();

            if dist <= thickness {
                let alpha = if dist > thickness - 1.0 {
                    ((thickness - dist) * color[3] as f32) as u8
                } else {
                    color[3]
                };
                let pixel = img.get_pixel_mut(x as u32, y as u32);
                *pixel = blend_colors(*pixel, color, alpha);
            }
        }
    }
}

/// Draw a hollow donut chart segment using trigonometry.
pub(super) fn draw_donut(
    img: &mut RgbaImage,
    cx: i32,
    cy: i32,
    inner_r: f32,
    outer_r: f32,
    slices: &[(f32, Rgba<u8>)],
) {
    let w = img.width() as i32;
    let h = img.height() as i32;

    let bounding_r = outer_r + 2.0;
    let x_start = (cx - bounding_r as i32).max(0);
    let x_end = (cx + bounding_r as i32).min(w - 1);
    let y_start = (cy - bounding_r as i32).max(0);
    let y_end = (cy + bounding_r as i32).min(h - 1);

    let cx_f = cx as f32;
    let cy_f = cy as f32;

    let total_val: f32 = slices.iter().map(|s| s.0).sum();
    if total_val == 0.0 {
        return;
    }

    let mut angle_bounds = Vec::new();
    let mut current_angle = -std::f32::consts::FRAC_PI_2; // Start from top
    for slice in slices {
        let sweep = (slice.0 / total_val) * 2.0 * std::f32::consts::PI;
        angle_bounds.push((current_angle, current_angle + sweep, slice.1));
        current_angle += sweep;
    }

    for y in y_start..=y_end {
        for x in x_start..=x_end {
            let dx = x as f32 - cx_f;
            let dy = y as f32 - cy_f;
            let dist = (dx * dx + dy * dy).sqrt();

            if dist >= inner_r && dist <= outer_r {
                let mut angle = dy.atan2(dx);
                if angle < -std::f32::consts::FRAC_PI_2 {
                    angle += 2.0 * std::f32::consts::PI;
                }

                for &(start, end, color) in &angle_bounds {
                    if angle >= start && angle < end {
                        let mut alpha = color[3];
                        if dist < inner_r + 1.0 {
                            alpha = ((dist - inner_r) * color[3] as f32) as u8;
                        } else if dist > outer_r - 1.0 {
                            alpha = ((outer_r - dist) * color[3] as f32) as u8;
                        }

                        let pixel = img.get_pixel_mut(x as u32, y as u32);
                        *pixel = blend_colors(*pixel, color, alpha);
                        break;
                    }
                }
            }
        }
    }
}

/// Draw filled polygon using ray casting (even-odd rule)
pub(super) fn draw_polygon(img: &mut RgbaImage, points: &[(f32, f32)], color: Rgba<u8>) {
    if points.len() < 3 {
        return;
    }
    let w = img.width() as i32;
    let h = img.height() as i32;

    let mut min_x = w as f32;
    let mut max_x = 0.0_f32;
    let mut min_y = h as f32;
    let mut max_y = 0.0_f32;
    for &p in points {
        min_x = min_x.min(p.0);
        max_x = max_x.max(p.0);
        min_y = min_y.min(p.1);
        max_y = max_y.max(p.1);
    }

    let x_start = (min_x.floor() as i32).max(0);
    let x_end = (max_x.ceil() as i32).min(w - 1);
    let y_start = (min_y.floor() as i32).max(0);
    let y_end = (max_y.ceil() as i32).min(h - 1);

    for y in y_start..=y_end {
        for x in x_start..=x_end {
            let px = x as f32;
            let py = y as f32;

            let mut inside = false;
            let mut j = points.len() - 1;
            for i in 0..points.len() {
                let pi = points[i];
                let pj = points[j];
                if ((pi.1 > py) != (pj.1 > py))
                    && (px < (pj.0 - pi.0) * (py - pi.1) / (pj.1 - pi.1 + 0.00001) + pi.0)
                {
                    inside = !inside;
                }
                j = i;
            }

            if inside {
                let pixel = img.get_pixel_mut(x as u32, y as u32);
                *pixel = blend_colors(*pixel, color, color[3]);
            }
        }
    }
}

/// Draw a filled circle.
pub(super) fn draw_circle(img: &mut RgbaImage, cx: i32, cy: i32, r: i32, color: Rgba<u8>) {
    let w = img.width() as i32;
    let h = img.height() as i32;
    for dy in -r..=r {
        for dx in -r..=r {
            if dx * dx + dy * dy <= r * r {
                let px = cx + dx;
                let py = cy + dy;
                if px >= 0 && px < w && py >= 0 && py < h {
                    let pixel = img.get_pixel_mut(px as u32, py as u32);
                    *pixel = blend_colors(*pixel, color, color[3]);
                }
            }
        }
    }
}

/// Draw dotted line along a series of points.
pub(super) fn draw_dotted_line(
    img: &mut RgbaImage,
    points: &[(f32, f32)],
    color: Rgba<u8>,
    dot_spacing: f32,
    dot_r: f32,
) {
    if points.len() < 2 {
        return;
    }
    let mut distance_accumulator = 0.0;
    for i in 0..(points.len() - 1) {
        let p1 = points[i];
        let p2 = points[i + 1];
        let dx = p2.0 - p1.0;
        let dy = p2.1 - p1.1;
        let len = (dx * dx + dy * dy).sqrt();
        if len == 0.0 {
            continue;
        }
        let ux = dx / len;
        let uy = dy / len;
        let mut t = 0.0;
        while t < len {
            if distance_accumulator <= 0.0 {
                let px = p1.0 + t * ux;
                let py = p1.1 + t * uy;
                draw_circle(img, px as i32, py as i32, dot_r as i32, color);
                distance_accumulator = dot_spacing;
            }
            t += 1.0;
            distance_accumulator -= 1.0;
        }
    }
}

/// Draw dashed line between two points.
pub(super) fn draw_dashed_line(
    img: &mut RgbaImage,
    start: (f32, f32),
    end: (f32, f32),
    color: Rgba<u8>,
    pattern: (f32, f32),
    thickness: f32,
) {
    let (x1, y1) = start;
    let (x2, y2) = end;
    let (dash_len, gap_len) = pattern;
    let dx = x2 - x1;
    let dy = y2 - y1;
    let len = (dx * dx + dy * dy).sqrt();
    if len == 0.0 {
        return;
    }
    let ux = dx / len;
    let uy = dy / len;
    let mut t = 0.0;
    let mut drawing = true;
    while t < len {
        let step = if drawing { dash_len } else { gap_len };
        let next_t = (t + step).min(len);
        if drawing {
            draw_line(
                img,
                x1 + t * ux,
                y1 + t * uy,
                x1 + next_t * ux,
                y1 + next_t * uy,
                color,
                thickness,
            );
        }
        t = next_t;
        drawing = !drawing;
    }
}

/// Draw a horizontal line segment (optimized).
pub(super) fn draw_line_horizontal(
    img: &mut RgbaImage,
    x1: i32,
    x2: i32,
    y: i32,
    color: Rgba<u8>,
    alpha: u8,
) {
    let w = img.width() as i32;
    let h = img.height() as i32;
    if y >= 0 && y < h {
        let start = x1.max(0).min(w - 1) as u32;
        let end = x2.max(0).min(w - 1) as u32;
        for x in start..=end {
            let pixel = img.get_pixel_mut(x, y as u32);
            *pixel = blend_colors(*pixel, color, alpha);
        }
    }
}

// ============ FONT TEXT DRAWING ============

pub(super) fn load_system_font() -> Option<Vec<u8>> {
    let font_paths = if cfg!(target_os = "windows") {
        vec![
            "C:\\Windows\\Fonts\\msyhbd.ttc",
            "C:\\Windows\\Fonts\\msyhbd.ttf",
            "C:\\Windows\\Fonts\\segoeuib.ttf",
            "C:\\Windows\\Fonts\\arialbd.ttf",
            "C:\\Windows\\Fonts\\msyh.ttc",
            "C:\\Windows\\Fonts\\msyh.ttf",
            "C:\\Windows\\Fonts\\simhei.ttf",
            "C:\\Windows\\Fonts\\arial.ttf",
        ]
    } else if cfg!(target_os = "macos") {
        vec![
            "/System/Library/Fonts/PingFang.ttc",
            "/System/Library/Fonts/STHeiti Light.ttc",
            "/Library/Fonts/Arial Unicode.ttf",
        ]
    } else {
        vec![
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
        ]
    };

    for path in font_paths {
        if let Ok(data) = fs::read(path) {
            return Some(data);
        }
    }
    None
}

#[cfg(test)]
pub(crate) fn system_font_available() -> bool {
    load_system_font().is_some()
}

pub(super) fn draw_text(
    img: &mut RgbaImage,
    font: &FontRef,
    text: &str,
    x: i32,
    y: i32,
    scale: f32,
    color: Rgba<u8>,
) -> f32 {
    let scaled_font = font.as_scaled(scale);
    let mut px = x as f32;

    for c in text.chars() {
        let glyph = scaled_font.scaled_glyph(c);
        let outline = scaled_font.outline_glyph(glyph);
        if let Some(outlined) = outline {
            let bounds: ab_glyph::Rect = outlined.px_bounds();
            outlined.draw(|gx: u32, gy: u32, g_alpha: f32| {
                let gx = (px + bounds.min.x + gx as f32) as i32;
                let gy = (y as f32 + bounds.min.y + gy as f32) as i32;
                if gx >= 0 && gx < img.width() as i32 && gy >= 0 && gy < img.height() as i32 {
                    let pixel = img.get_pixel_mut(gx as u32, gy as u32);
                    let src_a = (g_alpha * color[3] as f32) as u8;
                    if src_a > 0 {
                        *pixel = blend_colors(*pixel, color, src_a);
                    }
                }
            });
        }
        px += scaled_font.h_advance(scaled_font.glyph_id(c));
    }
    px
}

pub(super) fn draw_text_top_left(
    img: &mut RgbaImage,
    font: &FontRef,
    text: &str,
    x: i32,
    y: i32,
    scale: f32,
    color: Rgba<u8>,
) -> f32 {
    let ascent = font.as_scaled(scale).ascent();
    draw_text(img, font, text, x, y + ascent.round() as i32, scale, color)
}

/// Draw a section header: a colored dot followed by title text, with the dot
/// vertically centered against the text's cap-height (baseline - 0.34*scale).
/// `baseline_y` is the text baseline (matches `draw_text`). Returns the x where
/// the title ends.
pub(super) fn draw_dot_title(
    img: &mut RgbaImage,
    font: &FontRef,
    position: (i32, i32),
    dot_layout: (i32, i32),
    title: &str,
    scale: f32,
    colors: (Rgba<u8>, Rgba<u8>),
) -> f32 {
    let (x, baseline_y) = position;
    let (dot_d, gap) = dot_layout;
    let (dot_color, text_color) = colors;
    let dot_center_y = baseline_y - (scale * 0.34) as i32;
    draw_circle(img, x + dot_d / 2, dot_center_y, dot_d / 2, dot_color);
    draw_text(
        img,
        font,
        title,
        x + dot_d + gap,
        baseline_y,
        scale,
        text_color,
    )
}

pub(super) fn text_width(font: &FontRef, text: &str, scale: f32) -> f32 {
    let scaled_font = font.as_scaled(scale);
    let mut width = 0.0;
    for c in text.chars() {
        width += scaled_font.h_advance(scaled_font.glyph_id(c));
    }
    width
}

pub(super) fn fit_font_size(
    font: &FontRef,
    text: &str,
    base_size: f32,
    max_w: f32,
    min_size: f32,
) -> f32 {
    let mut size = base_size;
    while size > min_size {
        if text_width(font, text, size) <= max_w {
            break;
        }
        size -= 1.0;
    }
    size
}

pub(super) fn truncate_text(font: &FontRef, text: &str, scale: f32, max_w: f32) -> String {
    let mut s = text.to_string();
    if text_width(font, &s, scale) <= max_w {
        return s;
    }
    while !s.is_empty() && text_width(font, &format!("{}...", s), scale) > max_w {
        s.pop();
    }
    if s.is_empty() {
        "...".to_string()
    } else {
        format!("{}...", s)
    }
}
