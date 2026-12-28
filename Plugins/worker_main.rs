use daily_check_plugins::{execute_wasm_sandboxed, PluginRunRequest, PluginRunResponse, MAX_PLUGIN_IO_BYTES};
use std::io::{self, Read, Write};

fn main() {
    let mut stdin = io::stdin().lock();
    let mut len_buf = [0u8; 4];
    if stdin.read_exact(&mut len_buf).is_err() {
        std::process::exit(2);
    }
    let req_len = u32::from_be_bytes(len_buf) as usize;
    if req_len > 9 * 1024 * 1024 {
        write_response(&PluginRunResponse {
            ok: false,
            result_value: None,
            error_code: Some("IO_LIMIT".into()),
            error_message: Some("Plugin request exceeded size limit.".into()),
        });
        return;
    }

    let mut body = vec![0u8; req_len];
    if stdin.read_exact(&mut body).is_err() {
        std::process::exit(2);
    }

    let req: PluginRunRequest = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(_) => {
            write_response(&PluginRunResponse {
                ok: false,
                result_value: None,
                error_code: Some("BAD_REQUEST".into()),
                error_message: Some("Malformed plugin worker request.".into()),
            });
            return;
        }
    };

    let resp = execute_wasm_sandboxed(&req);
    write_response(&resp);
}

fn write_response(resp: &PluginRunResponse) {
    let mut bytes = serde_json::to_vec(resp).unwrap_or_default();
    if bytes.len() > MAX_PLUGIN_IO_BYTES {
        bytes = serde_json::to_vec(&PluginRunResponse {
            ok: false,
            result_value: None,
            error_code: Some("IO_LIMIT".into()),
            error_message: Some("Plugin output exceeded 256 KiB cap.".into()),
        })
        .unwrap_or_default();
    }
    let mut stdout = io::stdout().lock();
    let _ = stdout.write_all(&(bytes.len() as u32).to_be_bytes());
    let _ = stdout.write_all(&bytes);
    let _ = stdout.flush();
}
