use crate::controllers::{IpcRequest, IpcResponse, MasterController};
use daily_check_error::{AppError, ErrorCode};
use daily_check_security::middleware::origin_frame::MAX_IPC_FRAME_BYTES;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Runs the anonymous 4-byte big-endian length-prefixed JSON IPC loop over stdin/stdout.
/// Zero TCP/HTTP ports are opened.
pub async fn run_framed_ipc_loop<R, W>(
    controller: &MasterController,
    mut reader: R,
    mut writer: W,
) -> std::io::Result<()>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut len_buf = [0u8; 4];
    loop {
        if let Err(err) = reader.read_exact(&mut len_buf).await {
            if err.kind() == std::io::ErrorKind::UnexpectedEof {
                break;
            }
            return Err(err);
        }
        let frame_len = u32::from_be_bytes(len_buf) as usize;
        if frame_len == 0 || frame_len > MAX_IPC_FRAME_BYTES {
            let resp = IpcResponse {
                id: "frame-error".to_string(),
                ok: false,
                data: None,
                error: Some(
                    AppError::new(
                        ErrorCode::FrameTooLarge,
                        "IPC request frame size is invalid or exceeds 2 MiB.",
                    )
                    .to_user_payload(),
                ),
                issued_session_token: None,
            };
            write_frame(&mut writer, &resp).await?;
            continue;
        }

        let mut buf = vec![0u8; frame_len];
        reader.read_exact(&mut buf).await?;

        let resp = match serde_json::from_slice::<IpcRequest>(&buf) {
            Ok(req) => controller.handle_request(req).await,
            Err(e) => IpcResponse {
                id: "parse-error".to_string(),
                ok: false,
                data: None,
                error: Some(
                    AppError::new(ErrorCode::ValidationFailed, "Malformed IPC JSON request.")
                        .with_internal(e.to_string())
                        .to_user_payload(),
                ),
                issued_session_token: None,
            },
        };

        write_frame(&mut writer, &resp).await?;
    }
    Ok(())
}

async fn write_frame<W: AsyncWrite + Unpin>(writer: &mut W, resp: &IpcResponse) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(resp).unwrap_or_default();
    let len_prefix = (bytes.len() as u32).to_be_bytes();
    writer.write_all(&len_prefix).await?;
    writer.write_all(&bytes).await?;
    writer.flush().await?;
    Ok(())
}
