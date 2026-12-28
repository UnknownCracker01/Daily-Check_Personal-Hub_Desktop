use crate::models::{
    list_diary, list_events, list_learning, list_skills, list_tasks, CalendarEvent, DiaryEntry,
    LearningRecord, SkillRecord, TaskRecord,
};
use daily_check_analytics::{
    compute_dashboard, AnalyticsDashboard, DiaryMetricInput, LearningMetricInput, TaskMetricInput,
};
use daily_check_database::{db_err, today_civil_date};
use daily_check_error::AppResult;
use daily_check_roadmap::{analyze_roadmap, RoadmapAnalysis, RoadmapEdge, RoadmapNode, SideQuest};
use daily_check_rubric::{
    built_in_rubric_packs, evaluate_skill_rubric_with_overrides, LearningEvidenceRecord,
    ManualLevelOverride, RubricEvaluationResult,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OverviewView {
    pub active_tasks: i64,
    pub overdue_tasks: i64,
    pub active_skills: i64,
    pub total_learning_minutes: i64,
    pub completion_rate_bps: i64,
    pub monthly_completion_pct: i64,
    pub yearly_completion_pct: i64,
    pub todays_focus_tasks: Vec<TaskRecord>,
    pub upcoming_events: Vec<CalendarEvent>,
    pub next_unblocked_steps: Vec<Value>,
    pub activity_trend_10d: Value,
    pub diary_streak_days: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoadmapView {
    pub id: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub nodes: Vec<RoadmapNode>,
    pub edges: Vec<RoadmapEdge>,
    pub side_quests: Vec<SideQuest>,
    pub forked_from_id: Option<String>,
    pub archived: bool,
    pub rev: i64,
    pub analysis: RoadmapAnalysis,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub entity: String,
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub route: String,
}

pub fn build_analytics_dashboard(conn: &Connection) -> AppResult<AnalyticsDashboard> {
    let today = today_civil_date();
    let tasks = list_tasks(conn, false)?;
    let skills = list_skills(conn, true)?;
    let learning = list_learning(conn, None)?;
    let diary = list_diary(conn, None)?;

    let skill_cat = |sid: &str| {
        skills
            .iter()
            .find(|s| s.id == sid)
            .map(|s| s.category.clone())
            .unwrap_or_else(|| "General".to_string())
    };

    let task_inputs: Vec<TaskMetricInput> = tasks
        .into_iter()
        .map(|t| TaskMetricInput {
            priority: t.priority,
            status: t.status,
            area: t.area,
            due_date: t.due_date,
            estimated_minutes: t.estimated_minutes,
            actual_minutes: t.actual_minutes,
            archived: t.archived,
        })
        .collect();
    let learning_inputs: Vec<LearningMetricInput> = learning
        .into_iter()
        .map(|l| LearningMetricInput {
            category: skill_cat(&l.skill_id),
            date: l.end_date,
            minutes_spent: l.minutes_spent,
        })
        .collect();
    let diary_inputs: Vec<DiaryMetricInput> = diary
        .into_iter()
        .map(|d| DiaryMetricInput {
            entry_date: d.entry_date,
            mood: d.mood,
            archived: d.archived,
        })
        .collect();

    Ok(compute_dashboard(&today, &task_inputs, &learning_inputs, &diary_inputs))
}

pub fn build_roadmap_views(conn: &Connection, include_archived: bool) -> AppResult<Vec<RoadmapView>> {
    let sql = if include_archived {
        "SELECT id, title, description, status, nodes_json, edges_json, side_quests_json, forked_from_id, archived, rev FROM roadmaps ORDER BY updated_at DESC"
    } else {
        "SELECT id, title, description, status, nodes_json, edges_json, side_quests_json, forked_from_id, archived, rev FROM roadmaps WHERE archived = 0 ORDER BY updated_at DESC"
    };
    let mut stmt = conn.prepare(sql).map_err(db_err)?;
    let rows = stmt
        .query_map([], |r| {
            let nodes: Vec<RoadmapNode> =
                serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or_default();
            let edges: Vec<RoadmapEdge> =
                serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default();
            let side_quests: Vec<SideQuest> =
                serde_json::from_str(&r.get::<_, String>(6)?).unwrap_or_default();
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                nodes,
                edges,
                side_quests,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, i64>(8)? != 0,
                r.get::<_, i64>(9)?,
            ))
        })
        .map_err(db_err)?;

    let mut views = Vec::new();
    for item in rows.filter_map(Result::ok) {
        let analysis = analyze_roadmap(&item.4, &item.5)?;
        views.push(RoadmapView {
            id: item.0,
            title: item.1,
            description: item.2,
            status: item.3,
            nodes: item.4,
            edges: item.5,
            side_quests: item.6,
            forked_from_id: item.7,
            archived: item.8,
            rev: item.9,
            analysis,
        });
    }
    Ok(views)
}

pub fn build_overview_view(conn: &Connection) -> AppResult<OverviewView> {
    let today = today_civil_date();
    let dash = build_analytics_dashboard(conn)?;
    let tasks = list_tasks(conn, false)?;
    let skills = list_skills(conn, false)?;
    let events = list_events(conn)?;
    let roadmaps = build_roadmap_views(conn, false)?;

    let month_prefix = &today[..7.min(today.len())];
    let year_prefix = &today[..4.min(today.len())];
    let is_done = |s: &str| matches!(s, "Completed" | "Done" | "Submitted");

    let month_tasks: Vec<&TaskRecord> = tasks
        .iter()
        .filter(|t| t.due_date.as_deref().map(|d| d.starts_with(month_prefix)).unwrap_or(false))
        .collect();
    let monthly_completion_pct = if month_tasks.is_empty() {
        0
    } else {
        (month_tasks.iter().filter(|t| is_done(&t.status)).count() as i64 * 100) / (month_tasks.len() as i64)
    };

    let year_tasks: Vec<&TaskRecord> = tasks
        .iter()
        .filter(|t| t.due_date.as_deref().map(|d| d.starts_with(year_prefix)).unwrap_or(false))
        .collect();
    let yearly_completion_pct = if year_tasks.is_empty() {
        0
    } else {
        (year_tasks.iter().filter(|t| is_done(&t.status)).count() as i64 * 100) / (year_tasks.len() as i64)
    };

    let todays_focus_tasks: Vec<TaskRecord> = tasks
        .into_iter()
        .filter(|t| !is_done(&t.status))
        .filter(|t| {
            t.due_date
                .as_deref()
                .map(|d| d <= today.as_str())
                .unwrap_or(false)
                || t.priority == "Critical"
                || t.priority == "High"
        })
        .take(8)
        .collect();

    let upcoming_events: Vec<CalendarEvent> = events
        .into_iter()
        .filter(|e| e.event_date.as_str() >= today.as_str())
        .take(5)
        .collect();

    let mut next_unblocked_steps = Vec::new();
    for rm in roadmaps {
        if rm.status != "active" && !next_unblocked_steps.is_empty() {
            continue;
        }
        for step in rm.analysis.next_unblocked.into_iter().take(4) {
            next_unblocked_steps.push(json!({
                "roadmap_id": rm.id,
                "roadmap_title": rm.title,
                "node_id": step.id,
                "title": step.title,
                "estimated_minutes": step.estimated_minutes
            }));
        }
    }

    Ok(OverviewView {
        active_tasks: dash.active_tasks,
        overdue_tasks: dash.overdue_tasks,
        active_skills: skills.len() as i64,
        total_learning_minutes: dash.total_learning_minutes,
        completion_rate_bps: dash.completion_rate_bps,
        monthly_completion_pct,
        yearly_completion_pct,
        todays_focus_tasks,
        upcoming_events,
        next_unblocked_steps,
        activity_trend_10d: serde_json::to_value(dash.activity_trend_10d).unwrap_or(json!([])),
        diary_streak_days: dash.diary_streak_days,
    })
}

pub fn evaluate_skill_rubric_view(conn: &Connection, skill_id: &str) -> AppResult<RubricEvaluationResult> {
    let packs = built_in_rubric_packs();
    let pack = &packs[0];
    let recs: Vec<LearningEvidenceRecord> = list_learning(conn, Some(skill_id))?
        .into_iter()
        .map(|l| LearningEvidenceRecord {
            minutes_spent: l.minutes_spent,
            practice_project: l.practice_project,
            evidence_link: l.evidence_link,
            outcome: l.outcome,
        })
        .collect();
    let saved_overrides: Vec<ManualLevelOverride> = conn
        .query_row(
            "SELECT level_statuses_json FROM rubric_evaluations WHERE skill_id = ?1 AND pack_id = ?2 ORDER BY evaluated_at DESC LIMIT 1",
            rusqlite::params![skill_id, pack.id],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<ManualLevelOverride>>(&raw).ok())
        .unwrap_or_default();
    Ok(evaluate_skill_rubric_with_overrides(pack, &recs, &saved_overrides))
}

pub fn global_search(conn: &Connection, query: &str) -> AppResult<Vec<SearchHit>> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return Ok(vec![]);
    }
    let mut hits = Vec::new();

    for t in list_tasks(conn, false)? {
        if t.task_name.to_ascii_lowercase().contains(&q) || t.notes.to_ascii_lowercase().contains(&q) {
            hits.push(SearchHit {
                entity: "task".into(),
                id: t.id,
                title: t.task_name,
                snippet: format!("{} · {} · {}", t.status, t.priority, t.area),
                route: "tasks".into(),
            });
        }
    }
    for s in list_skills(conn, false)? {
        if s.skill_name.to_ascii_lowercase().contains(&q) || s.category.to_ascii_lowercase().contains(&q) {
            hits.push(SearchHit {
                entity: "skill".into(),
                id: s.id,
                title: s.skill_name,
                snippet: format!("{} · L{} → L{}", s.category, s.current_level, s.target_level),
                route: "skills".into(),
            });
        }
    }
    for d in list_diary(conn, Some(&q))? {
        hits.push(SearchHit {
            entity: "diary".into(),
            id: d.id,
            title: if d.headline.is_empty() { d.entry_date.clone() } else { d.headline },
            snippet: format!("{} · {}", d.entry_date, d.mood),
            route: "diary".into(),
        });
    }
    for l in list_learning(conn, None)? {
        if l.activity_focus.to_ascii_lowercase().contains(&q) || l.what_learned.to_ascii_lowercase().contains(&q) {
            hits.push(SearchHit {
                entity: "learning".into(),
                id: l.id,
                title: l.activity_focus,
                snippet: format!("{} · {} min", l.end_date, l.minutes_spent),
                route: "learning".into(),
            });
        }
    }
    for rm in build_roadmap_views(conn, false)? {
        if rm.title.to_ascii_lowercase().contains(&q) || rm.description.to_ascii_lowercase().contains(&q) {
            hits.push(SearchHit {
                entity: "roadmap".into(),
                id: rm.id,
                title: rm.title,
                snippet: format!("{} · {}%", rm.status, rm.analysis.progress_pct),
                route: "roadmap".into(),
            });
        }
    }

    hits.truncate(30);
    Ok(hits)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiaryDayBundle {
    pub entry: Option<DiaryEntry>,
    pub linked_tasks: Vec<TaskRecord>,
    pub linked_learning: Vec<LearningRecord>,
    pub events: Vec<CalendarEvent>,
}

pub fn build_diary_day_bundle(conn: &Connection, date: &str) -> AppResult<DiaryDayBundle> {
    let entry = crate::models::get_diary_by_date(conn, date)?;
    let linked_tasks: Vec<TaskRecord> = list_tasks(conn, false)?
        .into_iter()
        .filter(|t| t.due_date.as_deref() == Some(date) || t.start_date.as_deref() == Some(date))
        .collect();
    let linked_learning: Vec<LearningRecord> = list_learning(conn, None)?
        .into_iter()
        .filter(|l| l.end_date == date || l.start_date == date)
        .collect();
    let events: Vec<CalendarEvent> = list_events(conn)?
        .into_iter()
        .filter(|e| e.event_date == date)
        .collect();

    Ok(DiaryDayBundle {
        entry,
        linked_tasks,
        linked_learning,
        events,
    })
}

pub fn unused_skill_warning_check(skill: &SkillRecord) -> bool {
    skill.total_minutes == 0 && !skill.archived
}
