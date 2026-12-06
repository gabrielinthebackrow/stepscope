//! The Quit menu item that replaces the platform's own. A test target without libtest (`harness =
//! false` in Cargo.toml): on macOS muda creates AppKit menu items on the main thread only, and
//! libtest runs every test on a worker thread.

use std::panic::catch_unwind;

use stepscope_lib::{configure, guarded_default_menu, route_quit, QUIT_ACCELERATOR, QUIT_ID};
use tauri::menu::{Menu, MenuItemKind, PredefinedMenuItem, Submenu};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::{AppHandle, Runtime};

fn the_app_configuration_installs_the_menu_with_our_quit_item() {
    // A menu laid out like the macOS one, whose default cannot be built on the other systems.
    fn mac_like<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        let quit = PredefinedMenuItem::quit(app, Some("Quit"))?;
        let menu = Menu::with_items(app, &[&Submenu::with_items(app, "App", true, &[&quit])?])?;
        route_quit(app, &menu)?;
        Ok(menu)
    }
    let app = configure(mock_builder(), Some(mac_like))
        .build(mock_context(noop_assets()))
        .unwrap();
    let menu = app
        .handle()
        .menu()
        .expect("the configuration sets the app menu");
    let MenuItemKind::Submenu(submenu) = menu.items().unwrap().remove(0) else {
        panic!("no app submenu");
    };
    let items = submenu.items().unwrap();
    assert!(matches!(&items[..], [MenuItemKind::MenuItem(item)] if item.id().as_ref() == QUIT_ID));
    assert_eq!(QUIT_ACCELERATOR, "CmdOrCtrl+Q");
    // NOTE: the mock runtime drops menu events (its event proxy does nothing), so that the registered
    // listener receives them is not tested here; `on_menu_event` is tested in the library.
}

fn the_guarded_default_menu_builds() {
    let app = configure(mock_builder(), Some(guarded_default_menu))
        .build(mock_context(noop_assets()))
        .unwrap();
    assert!(app.handle().menu().is_some());
}

fn route_quit_replaces_the_predefined_quit_item_with_ours() {
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    let handle = app.handle();
    // Windows names the predefined item "Exit" by default.
    let quit = PredefinedMenuItem::quit(handle, Some("Quit")).unwrap();
    let app_menu = Submenu::with_items(
        handle,
        "App",
        true,
        &[&PredefinedMenuItem::hide(handle, None).unwrap(), &quit],
    )
    .unwrap();
    let menu = Menu::with_items(handle, &[&app_menu]).unwrap();
    route_quit(handle, &menu).unwrap();
    let items = app_menu.items().unwrap();
    assert_eq!(items.len(), 2);
    assert!(matches!(&items[0], MenuItemKind::Predefined(_)));
    match &items[1] {
        MenuItemKind::MenuItem(item) => {
            assert_eq!(item.id().as_ref(), QUIT_ID);
            assert!(item.text().unwrap().starts_with("Quit"));
        }
        other => panic!("the last item is not ours: {:?}", other.id()),
    }
}

fn main() {
    let tests: [(&str, fn()); 3] = [
        (
            "the_app_configuration_installs_the_menu_with_our_quit_item",
            the_app_configuration_installs_the_menu_with_our_quit_item,
        ),
        (
            "the_guarded_default_menu_builds",
            the_guarded_default_menu_builds,
        ),
        (
            "route_quit_replaces_the_predefined_quit_item_with_ours",
            route_quit_replaces_the_predefined_quit_item_with_ours,
        ),
    ];
    let mut failed = 0;
    for (name, test) in tests {
        let ok = catch_unwind(test).is_ok();
        println!("test {name} ... {}", if ok { "ok" } else { "FAILED" });
        failed += usize::from(!ok);
    }
    if failed > 0 {
        std::process::exit(1);
    }
}
