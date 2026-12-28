use daily_check_error::{AppError, AppResult, ErrorCode};

pub const MAX_IPC_FRAME_BYTES: usize = 2 * 1024 * 1024; // 2 MiB
pub const TRUSTED_ORIGIN: &str = "app://hub";

pub fn verify_frame_and_origin(
    frame_len: usize,
    origin: Option<&str>,
    is_main_frame: Option<bool>,
) -> AppResult<()> {
    if frame_len > MAX_IPC_FRAME_BYTES {
        return Err(AppError::new(
            ErrorCode::FrameTooLarge,
            "IPC request frame exceeded the 2 MiB security limit.",
        ));
    }
    if let Some(false) = is_main_frame {
        return Err(AppError::new(
            ErrorCode::InvalidOrigin,
            "IPC requests from sub-frames are blocked.",
        ));
    }
    if let Some(orig) = origin {
        if orig != TRUSTED_ORIGIN {
            return Err(AppError::new(
                ErrorCode::InvalidOrigin,
                format!("Untrusted request origin '{orig}' was rejected."),
            ));
        }
    }
    Ok(())
}
