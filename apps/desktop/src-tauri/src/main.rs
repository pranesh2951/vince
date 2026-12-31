// Prevents an extra console window on Windows release builds
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "vince_core=info,vince_desktop=info".into()),
        )
        .try_init();

    tauri::Builder::default()
        .setup(|_app| {
            // Embed and launch the VINCE Rust Core intelligence engine inside this desktop app.
            tauri::async_runtime::spawn(async {
                if let Err(err) = vince_core::run_server("127.0.0.1:8787").await {
                    tracing::error!("VINCE Core server error: {}", err);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running VINCE desktop application");
}
