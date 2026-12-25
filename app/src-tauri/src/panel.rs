//! The icon in the menu bar (macOS) or the taskbar, and the small panel that
//! opens next to it. The panel closes when something else is clicked.
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, Rect, WebviewWindow, WindowEvent};

pub const LABEL: &str = "main";
const TRAY: &str = "tray";
const WIDTH: f64 = 372.0;
const GAP: f64 = 6.0;
/// A click on the icon first takes the focus, which closes the panel; within
/// this time that same click must not open it again.
const SAME_CLICK: Duration = Duration::from_millis(250);

#[derive(Default)]
pub struct Panel {
    closed: Mutex<Option<Instant>>,
    icon: Mutex<Option<Rect>>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Centred on the icon: below it when the bar is at the top of the screen,
/// above it when the bar is at the bottom, and never outside the screen.
pub fn place(icon: Area, panel: (f64, f64), screen: Area, gap: f64) -> (f64, f64) {
    let (w, h) = panel;
    let within = |at: f64, from: f64, room: f64| at.min(from + room).max(from);
    let x = within(icon.x + icon.w / 2.0 - w / 2.0, screen.x + gap, screen.w - w - 2.0 * gap);
    let bar_on_top = icon.y + icon.h / 2.0 < screen.y + screen.h / 2.0;
    let y = if bar_on_top { icon.y + icon.h + gap } else { icon.y - h - gap };
    (x, within(y, screen.y, screen.h - h))
}

/// Kept open and shown at the start, to take pictures of it.
fn pinned() -> bool {
    std::env::var_os("PECKING_ORDER_PINNED").is_some()
}

/// The right corner where a bar keeps its icons: at the bottom on Windows, at the top elsewhere.
pub fn corner(free: Area, panel: (f64, f64), gap: f64, at_bottom: bool) -> (f64, f64) {
    let y = if at_bottom { free.y + free.h - panel.1 - gap } else { free.y + gap };
    (free.x + free.w - panel.0 - gap, y)
}

/// `scale` is that of the screen the panel goes to.
fn move_to(window: &WebviewWindow, (x, y): (f64, f64), scale: f64) {
    // macOS would divide by the scale of the screen the panel is on now.
    if cfg!(target_os = "macos") {
        let _ = window.set_position(LogicalPosition::new(x / scale, y / scale));
        return;
    }
    // Windows counts a border around the panel that nobody sees. On Linux the two
    // positions are of different moments, so there their difference means nothing.
    let border = match (window.inner_position(), window.outer_position()) {
        (Ok(inner), Ok(outer)) if cfg!(windows) => (f64::from(inner.x - outer.x), f64::from(inner.y - outer.y)),
        _ => (0.0, 0.0),
    };
    let _ = window.set_position(PhysicalPosition::new(x - border.0, y - border.1));
}

/// Linux never says where the icon is, and Windows not while the icon is tucked away.
fn move_to_corner(window: &WebviewWindow, height: f64) {
    let Ok(Some(screen)) = window.primary_monitor() else { return };
    let scale = screen.scale_factor();
    let area = screen.work_area();
    let free = Area {
        x: area.position.x as f64,
        y: area.position.y as f64,
        w: area.size.width as f64,
        h: area.size.height as f64,
    };
    move_to(window, corner(free, (WIDTH * scale, height * scale), GAP * scale, cfg!(windows)), scale);
}

fn move_to_icon(window: &WebviewWindow, height: f64) {
    let panel = window.state::<Panel>();
    let Some(icon) = *panel.icon.lock().unwrap() else { return move_to_corner(window, height) };
    // already physical: the scale changes nothing here
    let at = icon.position.to_physical::<f64>(1.0);
    let size = icon.size.to_physical::<f64>(1.0);
    let icon = Area { x: at.x, y: at.y, w: size.width, h: size.height };
    let centre = (icon.x + icon.w / 2.0, icon.y + icon.h / 2.0);
    let monitors = window.available_monitors().unwrap_or_default();
    let Some((screen, scale)) = monitors
        .iter()
        .map(|one| {
            let (at, size) = (one.position(), one.size());
            let area = Area { x: at.x as f64, y: at.y as f64, w: size.width as f64, h: size.height as f64 };
            (area, one.scale_factor())
        })
        .find(|(one, _)| centre.0 >= one.x && centre.0 < one.x + one.w && centre.1 >= one.y && centre.1 < one.y + one.h)
    else {
        return move_to_corner(window, height);
    };
    move_to(window, place(icon, (WIDTH * scale, height * scale), screen, GAP * scale), scale);
}

fn height_of(window: &WebviewWindow) -> f64 {
    let scale = window.scale_factor().unwrap_or(1.0);
    window.inner_size().map_or(440.0, |size| size.height as f64 / scale)
}

fn open(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    if let Some(Ok(Some(rect))) = app.tray_by_id(TRAY).map(|tray| tray.rect()) {
        *app.state::<Panel>().icon.lock().unwrap() = Some(rect);
    }
    move_to_icon(&window, height_of(&window));
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn close(window: &WebviewWindow) {
    *window.state::<Panel>().closed.lock().unwrap() = Some(Instant::now());
    let _ = window.hide();
}

fn toggle(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    if window.is_visible().unwrap_or(false) {
        return close(&window);
    }
    let closed = *app.state::<Panel>().closed.lock().unwrap();
    if closed.is_none_or(|at| at.elapsed() > SAME_CLICK) {
        open(app);
    }
}

/// The page says how tall it is; the panel is never taller than its content.
#[tauri::command]
pub fn fit(window: WebviewWindow, height: f64) {
    let height = height.clamp(120.0, 900.0);
    if (height - height_of(&window)).abs() < 1.0 {
        return;
    }
    set_height(&window, height);
    move_to_icon(&window, height);
}

fn set_height(window: &WebviewWindow, height: f64) {
    let size = LogicalSize::new(WIDTH, height);
    // GTK only sizes a window that may be resized, so there the limits keep it fixed.
    if cfg!(target_os = "linux") {
        let _ = window.set_min_size(None::<LogicalSize<f64>>);
        let _ = window.set_max_size(None::<LogicalSize<f64>>);
        let _ = window.set_size(size);
        let _ = window.set_min_size(Some(size));
        let _ = window.set_max_size(Some(size));
    } else {
        let _ = window.set_size(size);
    }
}

#[tauri::command]
pub fn hide(window: WebviewWindow) {
    close(&window);
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

/// Three perches, highest first. Black on clear: macOS colours it for the bar.
fn perches(size: u32) -> Vec<u8> {
    let unit = f64::from(size) / 18.0;
    let bars = [(2.5, 3.5, 5.0), (2.5, 7.5, 9.0), (2.5, 11.5, 13.0)];
    let (height, radius) = (3.0, 1.2);
    let mut pixels = Vec::with_capacity((size * size * 4) as usize);
    for row in 0..size {
        for column in 0..size {
            let (px, py) = ((f64::from(column) + 0.5) / unit, (f64::from(row) + 0.5) / unit);
            let cover = bars
                .iter()
                .map(|&(x, y, width)| {
                    let dx = (px - (x + width / 2.0)).abs() - (width / 2.0 - radius);
                    let dy = (py - (y + height / 2.0)).abs() - (height / 2.0 - radius);
                    let outside = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius;
                    (0.5 - outside * unit).clamp(0.0, 1.0)
                })
                .fold(0.0, f64::max);
            pixels.extend_from_slice(&[0, 0, 0, (cover * 255.0) as u8]);
        }
    }
    pixels
}

pub fn build(app: &mut App) -> tauri::Result<()> {
    app.manage(Panel::default());
    // An icon in the menu bar only: no icon in the Dock.
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);

    let show = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
    let leave = MenuItem::with_id(app, "quit", "Quit Pecking Order", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &leave])?;

    let icon = match app.default_window_icon() {
        Some(icon) if !cfg!(target_os = "macos") => icon.clone(),
        _ => Image::new_owned(perches(36), 36, 36),
    };
    TrayIconBuilder::with_id(TRAY)
        .icon(icon)
        .icon_as_template(true)
        .tooltip("Pecking Order")
        .menu(&menu)
        // Linux tells an app nothing about clicks on its icon: there the menu opens.
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => open(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                toggle(tray.app_handle());
            }
        })
        .build(app)?;

    let window = app.get_webview_window(LABEL).expect("the panel");
    #[cfg(target_os = "linux")]
    window.set_resizable(true)?;
    let panel = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) if !pinned() => close(&panel),
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            close(&panel);
        }
        _ => {}
    });

    // Whoever starts the app sees at once where it lives.
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(600));
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || open(&app));
    });
    Ok(())
}

/// Starting the app again opens the panel of the one that runs.
pub fn reopen(app: &AppHandle) {
    open(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area { x: 0.0, y: 0.0, w: 1440.0, h: 900.0 };

    #[test]
    fn below_an_icon_in_a_bar_at_the_top() {
        let icon = Area { x: 1000.0, y: 0.0, w: 30.0, h: 24.0 };
        assert_eq!(place(icon, (372.0, 440.0), SCREEN, 6.0), (829.0, 30.0));
    }

    #[test]
    fn above_an_icon_in_a_bar_at_the_bottom() {
        let icon = Area { x: 1000.0, y: 860.0, w: 30.0, h: 40.0 };
        assert_eq!(place(icon, (372.0, 440.0), SCREEN, 6.0), (829.0, 414.0));
    }

    #[test]
    fn never_past_the_edge_of_the_screen() {
        let icon = Area { x: 1410.0, y: 0.0, w: 30.0, h: 24.0 };
        assert_eq!(place(icon, (372.0, 440.0), SCREEN, 6.0).0, 1440.0 - 372.0 - 6.0);
    }

    #[test]
    fn on_the_second_screen() {
        let screen = Area { x: 1440.0, y: -200.0, w: 1920.0, h: 1080.0 };
        let icon = Area { x: 1450.0, y: -200.0, w: 30.0, h: 24.0 };
        assert_eq!(place(icon, (372.0, 440.0), screen, 6.0), (1446.0, -170.0));
    }

    #[test]
    fn in_the_corner_when_the_icon_is_nowhere() {
        // a taskbar of 40 at the bottom
        let free = Area { h: 860.0, ..SCREEN };
        assert_eq!(corner(free, (372.0, 440.0), 6.0, true), (1062.0, 414.0));
        // a bar of 32 at the top
        let free = Area { y: 32.0, h: 868.0, ..SCREEN };
        assert_eq!(corner(free, (372.0, 440.0), 6.0, false), (1062.0, 38.0));
    }

    #[test]
    fn a_panel_taller_than_the_screen_starts_at_its_top() {
        let icon = Area { x: 1000.0, y: 0.0, w: 30.0, h: 24.0 };
        assert_eq!(place(icon, (372.0, 2000.0), SCREEN, 6.0).1, 0.0);
    }

    #[test]
    fn the_icon_is_drawn() {
        let pixels = perches(36);
        assert_eq!(pixels.len(), 36 * 36 * 4);
        let inked = pixels.chunks(4).filter(|pixel| pixel[3] > 200).count();
        assert!(inked > 200, "only {inked} pixels");
    }
}
