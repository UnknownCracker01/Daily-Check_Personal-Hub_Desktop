use daily_check_backend::controllers::{AppState, MasterController};
use daily_check_backend::ipc_loop::run_framed_ipc_loop;
use std::path::PathBuf;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut workspace_dir: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {
        if args[i] == "--workspace-dir" && i + 1 < args.len() {
            workspace_dir = Some(PathBuf::from(&args[i + 1]));
            i += 2;
        } else {
            i += 1;
        }
    }

    let dir = workspace_dir.unwrap_or_else(|| {
        std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".daily-check-personal-hub")
    });

    let controller = MasterController::new(AppState::new(dir));
    if let Err(err) = run_framed_ipc_loop(&controller, tokio::io::stdin(), tokio::io::stdout()).await {
        eprintln!("daily-check-backend IPC error: {err}");
        std::process::exit(1);
    }
}
