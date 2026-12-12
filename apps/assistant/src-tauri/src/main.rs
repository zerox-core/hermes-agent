#![cfg_attr(any(not(debug_assertions), feature = "private-preview"), windows_subsystem = "windows")]

fn main() {
    hermes_assistant_lib::run()
}
