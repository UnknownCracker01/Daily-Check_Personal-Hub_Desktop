use daily_check_error::{AppError, AppResult, ErrorCode};
use serde::de::{DeserializeSeed, MapAccess, SeqAccess, Visitor};
use serde::Deserializer;
use serde_json::{Map, Number, Value};
use std::fmt;

pub const MAX_JSON_DEPTH: usize = 32;
pub const DEFAULT_MAX_JSON_BYTES: usize = 16 * 1024 * 1024; // 16 MiB

/// Parses JSON bytes strictly, enforcing:
/// 1. Maximum byte size cap
/// 2. Maximum nesting depth (32)
/// 3. Zero duplicate object keys at any nesting level
pub fn parse_strict_json(bytes: &[u8], max_bytes: usize) -> AppResult<Value> {
    if bytes.len() > max_bytes {
        return Err(AppError::new(
            ErrorCode::JsonSizeExceeded,
            format!("JSON input exceeds maximum size of {max_bytes} bytes."),
        ));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| {
        AppError::new(
            ErrorCode::ValidationFailed,
            "JSON input must be valid UTF-8 text.",
        )
    })?;

    let mut de = serde_json::Deserializer::from_str(text);
    let val = StrictValueSeed { depth: 0 }.deserialize(&mut de).map_err(|e| {
        let msg = e.to_string();
        if msg.starts_with("DUPLICATE_KEY:") {
            AppError::new(
                ErrorCode::DuplicateJsonKey,
                format!(
                    "Duplicate JSON key detected: '{}'.",
                    msg.trim_start_matches("DUPLICATE_KEY:")
                ),
            )
        } else if msg.starts_with("DEPTH_EXCEEDED:") {
            AppError::new(
                ErrorCode::JsonDepthExceeded,
                format!("JSON nesting depth exceeds the maximum allowed limit of {MAX_JSON_DEPTH}."),
            )
        } else {
            AppError::new(
                ErrorCode::ValidationFailed,
                "Malformed JSON payload.",
            )
            .with_internal(msg)
        }
    })?;

    de.end().map_err(|e| {
        AppError::new(
            ErrorCode::ValidationFailed,
            "Unexpected trailing content after JSON payload.",
        )
        .with_internal(e.to_string())
    })?;

    Ok(val)
}

struct StrictValueSeed {
    depth: usize,
}

impl<'de> DeserializeSeed<'de> for StrictValueSeed {
    type Value = Value;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_any(StrictValueVisitor { depth: self.depth })
    }
}

struct StrictValueVisitor {
    depth: usize,
}

impl<'de> Visitor<'de> for StrictValueVisitor {
    type Value = Value;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("any valid JSON value")
    }

    fn visit_bool<E>(self, v: bool) -> Result<Self::Value, E> {
        Ok(Value::Bool(v))
    }

    fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
        Ok(Value::Number(v.into()))
    }

    fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
        Ok(Value::Number(v.into()))
    }

    fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E>
    where
        E: serde::de::Error,
    {
        let num = Number::from_f64(v).ok_or_else(|| E::custom("non-finite JSON number"))?;
        Ok(Value::Number(num))
    }

    fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
        Ok(Value::String(v.to_owned()))
    }

    fn visit_string<E>(self, v: String) -> Result<Self::Value, E> {
        Ok(Value::String(v))
    }

    fn visit_unit<E>(self) -> Result<Self::Value, E> {
        Ok(Value::Null)
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let next_depth = self.depth + 1;
        if next_depth > MAX_JSON_DEPTH {
            return Err(serde::de::Error::custom(format!("DEPTH_EXCEEDED:{next_depth}")));
        }
        let mut arr = Vec::new();
        while let Some(elem) = seq.next_element_seed(StrictValueSeed { depth: next_depth })? {
            arr.push(elem);
        }
        Ok(Value::Array(arr))
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let next_depth = self.depth + 1;
        if next_depth > MAX_JSON_DEPTH {
            return Err(serde::de::Error::custom(format!("DEPTH_EXCEEDED:{next_depth}")));
        }
        let mut obj = Map::new();
        while let Some(key) = map.next_key::<String>()? {
            if obj.contains_key(&key) {
                return Err(serde::de::Error::custom(format!("DUPLICATE_KEY:{key}")));
            }
            let val = map.next_value_seed(StrictValueSeed { depth: next_depth })?;
            obj.insert(key, val);
        }
        Ok(Value::Object(obj))
    }
}
