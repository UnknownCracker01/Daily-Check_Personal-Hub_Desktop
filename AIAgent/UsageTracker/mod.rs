use crate::providers::AiProvider;
use daily_check_database::{db_err, now_iso_utc};
use daily_check_error::AppResult;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsageLedgerEntry {
    pub id: String,
    pub provider: String,
    pub model: String,
    pub mode: String,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub estimated_cost_micro_usd: i64,
    pub request_summary: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderUsageTotal {
    pub provider: String,
    pub requests: i64,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub estimated_cost_micro_usd: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsageSummary {
    pub total_requests: i64,
    pub total_input_tokens: i64,
    pub total_output_tokens: i64,
    pub total_estimated_cost_micro_usd: i64,
    pub by_provider: Vec<ProviderUsageTotal>,
    pub recent_entries: Vec<UsageLedgerEntry>,
}

pub fn record_usage(
    conn: &Connection,
    provider: AiProvider,
    model: &str,
    mode: &str,
    input_tokens: i64,
    output_tokens: i64,
    request_summary: &str,
) -> AppResult<UsageLedgerEntry> {
    let id = Uuid::now_v7().to_string();
    let cost = provider.estimate_cost_micro_usd(input_tokens, output_tokens);
    let created_at = now_iso_utc();
    let clipped: String = request_summary.chars().take(200).collect();

    conn.execute(
        "INSERT INTO ai_usage_ledger
         (id, provider, model, mode, input_tokens, output_tokens, estimated_cost_micro_usd, request_summary, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            provider.as_str(),
            model,
            mode,
            input_tokens.max(0),
            output_tokens.max(0),
            cost,
            clipped,
            created_at
        ],
    )
    .map_err(db_err)?;

    Ok(UsageLedgerEntry {
        id,
        provider: provider.as_str().to_string(),
        model: model.to_string(),
        mode: mode.to_string(),
        input_tokens: input_tokens.max(0),
        output_tokens: output_tokens.max(0),
        estimated_cost_micro_usd: cost,
        request_summary: clipped,
        created_at,
    })
}

pub fn get_usage_summary(conn: &Connection) -> AppResult<UsageSummary> {
    let mut stmt = conn
        .prepare(
            "SELECT provider, COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0), COALESCE(SUM(estimated_cost_micro_usd), 0)
             FROM ai_usage_ledger GROUP BY provider ORDER BY provider ASC",
        )
        .map_err(db_err)?;
    let by_provider: Vec<ProviderUsageTotal> = stmt
        .query_map([], |row| {
            Ok(ProviderUsageTotal {
                provider: row.get(0)?,
                requests: row.get(1)?,
                input_tokens: row.get(2)?,
                output_tokens: row.get(3)?,
                estimated_cost_micro_usd: row.get(4)?,
            })
        })
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();

    let total_requests = by_provider.iter().map(|p| p.requests).sum();
    let total_input_tokens = by_provider.iter().map(|p| p.input_tokens).sum();
    let total_output_tokens = by_provider.iter().map(|p| p.output_tokens).sum();
    let total_estimated_cost_micro_usd = by_provider
        .iter()
        .map(|p| p.estimated_cost_micro_usd)
        .sum();

    let mut rstmt = conn
        .prepare(
            "SELECT id, provider, model, mode, input_tokens, output_tokens, estimated_cost_micro_usd, request_summary, created_at
             FROM ai_usage_ledger ORDER BY created_at DESC LIMIT 50",
        )
        .map_err(db_err)?;
    let recent_entries: Vec<UsageLedgerEntry> = rstmt
        .query_map([], |row| {
            Ok(UsageLedgerEntry {
                id: row.get(0)?,
                provider: row.get(1)?,
                model: row.get(2)?,
                mode: row.get(3)?,
                input_tokens: row.get(4)?,
                output_tokens: row.get(5)?,
                estimated_cost_micro_usd: row.get(6)?,
                request_summary: row.get(7)?,
                created_at: row.get(8)?,
            })
        })
        .map_err(db_err)?
        .filter_map(Result::ok)
        .collect();

    Ok(UsageSummary {
        total_requests,
        total_input_tokens,
        total_output_tokens,
        total_estimated_cost_micro_usd,
        by_provider,
        recent_entries,
    })
}
