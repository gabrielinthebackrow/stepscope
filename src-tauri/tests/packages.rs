//! `pip_list` against a real app environment.
mod common;

use common::Harness;

#[tokio::test]
async fn pip_list_names_pip_in_the_app_environment() {
    let h = Harness::new();
    // The first call creates the environment, as `start_run` does.
    let list = h.runner.pip_list().await.unwrap();
    assert!(h.runner.app_python().exists());
    let pip = list.iter().find(|p| p.name == "pip").expect("pip is listed");
    assert!(pip.version.starts_with(|c: char| c.is_ascii_digit()), "{}", pip.version);
}
