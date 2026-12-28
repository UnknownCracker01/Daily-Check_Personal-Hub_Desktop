use daily_check_error::{AppError, AppResult, ErrorCode};
use serde_json::Value;

/// Validates a JSON document strictly offline against a Draft 2020-12 JSON Schema.
pub fn validate_draft202012(schema_json: &Value, instance: &Value) -> AppResult<()> {
    let validator = jsonschema::draft202012::new(schema_json).map_err(|e| {
        AppError::new(
            ErrorCode::SchemaValidationFailed,
            "Internal JSON schema definition could not be compiled.",
        )
        .with_internal(e.to_string())
    })?;

    if let Err(err) = validator.validate(instance) {
        return Err(AppError::new(
            ErrorCode::SchemaValidationFailed,
            format!("Schema validation failed: {}", err),
        )
        .with_field_hint(err.instance_path.to_string(), err.to_string()));
    }
    Ok(())
}
