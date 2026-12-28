use jiff::civil::Date;
use jiff::ToSpan;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TaskMetricInput {
    pub priority: String,
    pub status: String,
    pub area: String,
    pub due_date: Option<String>,
    pub estimated_minutes: i64,
    pub actual_minutes: i64,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LearningMetricInput {
    pub category: String,
    pub date: String,
    pub minutes_spent: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiaryMetricInput {
    pub entry_date: String,
    pub mood: String,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LabeledValue {
    pub label: String,
    pub value: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailyTrendPoint {
    pub date: String,
    pub learning_minutes: i64,
    pub has_diary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalyticsDashboard {
    pub active_tasks: i64,
    pub completed_tasks: i64,
    pub overdue_tasks: i64,
    pub completion_rate_bps: i64, // exact basis points (10000 = 100.00%)
    pub total_learning_minutes: i64,
    pub total_estimated_minutes: i64,
    pub total_actual_minutes: i64,
    pub diary_entries_count: i64,
    pub diary_streak_days: i64,
    pub tasks_by_priority: Vec<LabeledValue>,
    pub tasks_by_status: Vec<LabeledValue>,
    pub tasks_by_area: Vec<LabeledValue>,
    pub learning_minutes_by_category: Vec<LabeledValue>,
    pub mood_distribution: Vec<LabeledValue>,
    pub activity_trend_10d: Vec<DailyTrendPoint>,
    pub activity_trend_14d: Vec<DailyTrendPoint>,
}

/// Computes exact-integer analytics metrics (minutes, counts, basis points).
pub fn compute_dashboard(
    today_iso: &str,
    tasks: &[TaskMetricInput],
    learning: &[LearningMetricInput],
    diary: &[DiaryMetricInput],
) -> AnalyticsDashboard {
    let mut active_tasks = 0i64;
    let mut completed_tasks = 0i64;
    let mut overdue_tasks = 0i64;
    let mut total_estimated_minutes = 0i64;
    let mut total_actual_minutes = 0i64;

    let mut by_priority: BTreeMap<String, i64> = BTreeMap::new();
    let mut by_status: BTreeMap<String, i64> = BTreeMap::new();
    let mut by_area: BTreeMap<String, i64> = BTreeMap::new();

    for t in tasks {
        if t.archived {
            continue;
        }
        *by_status.entry(t.status.clone()).or_insert(0) += 1;
        *by_priority.entry(t.priority.clone()).or_insert(0) += 1;
        *by_area.entry(t.area.clone()).or_insert(0) += 1;
        total_estimated_minutes += t.estimated_minutes.max(0);
        total_actual_minutes += t.actual_minutes.max(0);

        let is_done = matches!(t.status.as_str(), "Completed" | "Done" | "Submitted");
        if is_done {
            completed_tasks += 1;
        } else {
            active_tasks += 1;
            if let Some(due) = &t.due_date {
                if !due.is_empty() && due.as_str() < today_iso {
                    overdue_tasks += 1;
                }
            }
        }
    }

    let total_tasks = active_tasks + completed_tasks;
    let completion_rate_bps = if total_tasks == 0 {
        0
    } else {
        (completed_tasks * 10_000) / total_tasks
    };

    let mut total_learning_minutes = 0i64;
    let mut learning_by_cat: BTreeMap<String, i64> = BTreeMap::new();
    let mut learning_by_day: BTreeMap<String, i64> = BTreeMap::new();

    for l in learning {
        let mins = l.minutes_spent.max(0);
        total_learning_minutes += mins;
        *learning_by_cat.entry(l.category.clone()).or_insert(0) += mins;
        *learning_by_day.entry(l.date.clone()).or_insert(0) += mins;
    }

    let mut diary_dates: BTreeSet<String> = BTreeSet::new();
    let mut mood_counts: BTreeMap<String, i64> = BTreeMap::new();
    for d in diary {
        if d.archived {
            continue;
        }
        diary_dates.insert(d.entry_date.clone());
        *mood_counts.entry(d.mood.clone()).or_insert(0) += 1;
    }

    let today = today_iso.parse::<Date>().ok();
    let diary_streak_days = compute_streak(today, &diary_dates);
    let activity_trend_14d = build_trend(today, 14, &learning_by_day, &diary_dates);
    let activity_trend_10d = activity_trend_14d[activity_trend_14d.len().saturating_sub(10)..].to_vec();

    AnalyticsDashboard {
        active_tasks,
        completed_tasks,
        overdue_tasks,
        completion_rate_bps,
        total_learning_minutes,
        total_estimated_minutes,
        total_actual_minutes,
        diary_entries_count: diary_dates.len() as i64,
        diary_streak_days,
        tasks_by_priority: map_to_labeled(by_priority),
        tasks_by_status: map_to_labeled(by_status),
        tasks_by_area: map_to_labeled(by_area),
        learning_minutes_by_category: map_to_labeled(learning_by_cat),
        mood_distribution: map_to_labeled(mood_counts),
        activity_trend_10d,
        activity_trend_14d,
    }
}

fn map_to_labeled(map: BTreeMap<String, i64>) -> Vec<LabeledValue> {
    map.into_iter()
        .map(|(label, value)| LabeledValue { label, value })
        .collect()
}

fn compute_streak(today: Option<Date>, dates: &BTreeSet<String>) -> i64 {
    let Some(mut cursor) = today else {
        return 0;
    };
    let mut streak = 0i64;
    // Allow streak to start from yesterday if today hasn't been written yet
    if !dates.contains(&cursor.to_string()) {
        if let Ok(yesterday) = cursor.checked_sub(1.day()) {
            cursor = yesterday;
        } else {
            return 0;
        }
    }
    while dates.contains(&cursor.to_string()) {
        streak += 1;
        match cursor.checked_sub(1.day()) {
            Ok(prev) => cursor = prev,
            Err(_) => break,
        }
    }
    streak
}

fn build_trend(
    today: Option<Date>,
    days: i64,
    learning_by_day: &BTreeMap<String, i64>,
    diary_dates: &BTreeSet<String>,
) -> Vec<DailyTrendPoint> {
    let Some(end) = today else {
        return vec![];
    };
    let mut points = Vec::with_capacity(days as usize);
    for offset in (0..days).rev() {
        if let Ok(d) = end.checked_sub(offset.days()) {
            let key = d.to_string();
            points.push(DailyTrendPoint {
                learning_minutes: *learning_by_day.get(&key).unwrap_or(&0),
                has_diary: diary_dates.contains(&key),
                date: key,
            });
        }
    }
    points
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FrozenPeriodMetrics {
    pub period_type: String,
    pub period_key: String,
    pub tasks_completed: i64,
    pub tasks_overdue: i64,
    pub learning_minutes: i64,
    pub diary_entries: i64,
    pub completion_rate_bps: i64,
}

pub fn compute_frozen_period_metrics(
    period_type: &str,
    period_key: &str,
    today_iso: &str,
    tasks: &[TaskMetricInput],
    learning: &[LearningMetricInput],
    diary: &[DiaryMetricInput],
) -> FrozenPeriodMetrics {
    let scoped_tasks: Vec<&TaskMetricInput> = tasks
        .iter()
        .filter(|t| {
            !t.archived
                && t.due_date
                    .as_deref()
                    .map(|d| d.starts_with(period_key))
                    .unwrap_or(false)
        })
        .collect();
    let tasks_completed = scoped_tasks
        .iter()
        .filter(|t| matches!(t.status.as_str(), "Completed" | "Done" | "Submitted"))
        .count() as i64;
    let tasks_overdue = scoped_tasks
        .iter()
        .filter(|t| {
            !matches!(t.status.as_str(), "Completed" | "Done" | "Submitted")
                && t.due_date
                    .as_deref()
                    .map(|d| d < today_iso)
                    .unwrap_or(false)
        })
        .count() as i64;
    let total = scoped_tasks.len() as i64;
    let completion_rate_bps = if total == 0 {
        0
    } else {
        (tasks_completed * 10_000) / total
    };
    let learning_minutes: i64 = learning
        .iter()
        .filter(|l| l.date.starts_with(period_key))
        .map(|l| l.minutes_spent.max(0))
        .sum();
    let diary_entries = diary
        .iter()
        .filter(|d| !d.archived && d.entry_date.starts_with(period_key))
        .count() as i64;

    FrozenPeriodMetrics {
        period_type: period_type.to_string(),
        period_key: period_key.to_string(),
        tasks_completed,
        tasks_overdue,
        learning_minutes,
        diary_entries,
        completion_rate_bps,
    }
}
