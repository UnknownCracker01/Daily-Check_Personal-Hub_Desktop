use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RubricLevelCriterion {
    pub level: u8,
    pub name: String,
    pub description: String,
    pub min_sessions: usize,
    pub min_total_minutes: i64,
    pub min_projects: usize,
    pub min_evidence_links: usize,
    pub min_outcomes: usize,
    pub offline_exercise: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RubricPack {
    pub id: String,
    pub title: String,
    pub description: String,
    pub levels: Vec<RubricLevelCriterion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LearningEvidenceRecord {
    pub minutes_spent: i64,
    pub practice_project: String,
    pub evidence_link: String,
    pub outcome: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ManualLevelOverride {
    pub level: u8,
    #[serde(default)]
    pub manual_completed: bool,
    #[serde(default)]
    pub evidence_link: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LevelEvaluationStatus {
    pub level: u8,
    pub name: String,
    pub satisfied: bool,
    #[serde(default)]
    pub auto_satisfied: bool,
    #[serde(default)]
    pub manual_completed: bool,
    #[serde(default)]
    pub evidence_link: String,
    #[serde(default)]
    pub notes: String,
    pub counted_toward_contiguous: bool,
    pub checks: Vec<CriterionCheck>,
    pub offline_exercise: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CriterionCheck {
    pub label: String,
    pub current: i64,
    pub required: i64,
    pub passed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RubricEvaluationResult {
    pub pack_id: String,
    pub achieved_level: u8,
    pub achieved_level_name: String,
    pub progress_pct: i64,
    pub manual_levels: Vec<u8>,
    pub total_sessions: usize,
    pub total_minutes: i64,
    pub total_projects: usize,
    pub total_evidence_links: usize,
    pub total_outcomes: usize,
    pub level_statuses: Vec<LevelEvaluationStatus>,
    pub next_missing_criterion: Option<String>,
    pub recommended_offline_exercise: Option<String>,
}

pub fn built_in_rubric_packs() -> Vec<RubricPack> {
    vec![
        RubricPack {
            id: "general-mastery-v1".to_string(),
            title: "General 5-Level Mastery Rubric".to_string(),
            description: "Contiguous evidence-based progression from Beginner to Expert using logged practice records, URLs, local evidence files, or prior-knowledge check-offs.".to_string(),
            levels: vec![
                RubricLevelCriterion {
                    level: 1,
                    name: "Beginner".to_string(),
                    description: "Completed initial orientation and logged first practice session.".to_string(),
                    min_sessions: 1,
                    min_total_minutes: 60,
                    min_projects: 0,
                    min_evidence_links: 0,
                    min_outcomes: 0,
                    offline_exercise: "Complete a 60-minute foundational session and summarize 3 core concepts in your notes.".to_string(),
                },
                RubricLevelCriterion {
                    level: 2,
                    name: "Developing".to_string(),
                    description: "Builds repeatable habits with guided practice and documented outcomes.".to_string(),
                    min_sessions: 3,
                    min_total_minutes: 240,
                    min_projects: 1,
                    min_evidence_links: 0,
                    min_outcomes: 1,
                    offline_exercise: "Build one small guided mini-project without copying verbatim and record what broke and why.".to_string(),
                },
                RubricLevelCriterion {
                    level: 3,
                    name: "Proficient".to_string(),
                    description: "Applies the skill independently across real work with verifiable evidence.".to_string(),
                    min_sessions: 6,
                    min_total_minutes: 600,
                    min_projects: 2,
                    min_evidence_links: 1,
                    min_outcomes: 2,
                    offline_exercise: "Ship an independent end-to-end project and attach an https:// link or local evidence file (PDF, doc, image, or notes).".to_string(),
                },
                RubricLevelCriterion {
                    level: 4,
                    name: "Advanced".to_string(),
                    description: "Solves ambiguous problems, optimizes trade-offs, and documents repeatable patterns.".to_string(),
                    min_sessions: 10,
                    min_total_minutes: 1200,
                    min_projects: 3,
                    min_evidence_links: 2,
                    min_outcomes: 4,
                    offline_exercise: "Refactor or benchmark a complex build, compare 2 design trade-offs, and publish written notes.".to_string(),
                },
                RubricLevelCriterion {
                    level: 5,
                    name: "Expert".to_string(),
                    description: "Demonstrates sustained mastery, original artifacts, and teaching-grade clarity.".to_string(),
                    min_sessions: 15,
                    min_total_minutes: 2400,
                    min_projects: 5,
                    min_evidence_links: 3,
                    min_outcomes: 6,
                    offline_exercise: "Author a teaching guide or capstone artifact that another learner can follow offline from scratch.".to_string(),
                },
            ],
        },
    ]
}

fn is_valid_evidence_entry(raw: &str) -> bool {
    let s = raw.trim();
    s.starts_with("http://") || s.starts_with("https://") || s.starts_with("storage://")
}

/// Backward-compatible wrapper evaluating strictly from logged records.
pub fn evaluate_skill_rubric(
    pack: &RubricPack,
    records: &[LearningEvidenceRecord],
) -> RubricEvaluationResult {
    evaluate_skill_rubric_with_overrides(pack, records, &[])
}

/// Evaluates the highest **contiguous** level starting from Level 1 using both
/// read-only rubric criteria over Learning History records AND optional user manual
/// check-offs (e.g., marking Level 1 complete for prior knowledge).
/// Never alters the underlying `RubricPack` criteria definitions.
pub fn evaluate_skill_rubric_with_overrides(
    pack: &RubricPack,
    records: &[LearningEvidenceRecord],
    overrides: &[ManualLevelOverride],
) -> RubricEvaluationResult {
    let total_sessions = records.len();
    let total_minutes: i64 = records.iter().map(|r| r.minutes_spent.max(0)).sum();
    let total_projects = records
        .iter()
        .filter(|r| !r.practice_project.trim().is_empty())
        .count();
    let total_evidence_links = records
        .iter()
        .filter(|r| is_valid_evidence_entry(&r.evidence_link))
        .count();
    let total_outcomes = records
        .iter()
        .filter(|r| !r.outcome.trim().is_empty())
        .count();

    let mut achieved_level = 0u8;
    let mut achieved_level_name = "Unrated".to_string();
    let mut contiguous_broken = false;
    let mut next_missing_criterion = None;
    let mut recommended_offline_exercise = None;
    let mut manual_levels = Vec::new();
    let mut level_statuses = Vec::with_capacity(pack.levels.len());

    let mut ordered_levels = pack.levels.clone();
    ordered_levels.sort_by_key(|l| l.level);

    for lvl in ordered_levels {
        let checks = vec![
            CriterionCheck {
                label: "Practice sessions".to_string(),
                current: total_sessions as i64,
                required: lvl.min_sessions as i64,
                passed: total_sessions >= lvl.min_sessions,
            },
            CriterionCheck {
                label: "Total minutes".to_string(),
                current: total_minutes,
                required: lvl.min_total_minutes,
                passed: total_minutes >= lvl.min_total_minutes,
            },
            CriterionCheck {
                label: "Practice projects".to_string(),
                current: total_projects as i64,
                required: lvl.min_projects as i64,
                passed: total_projects >= lvl.min_projects,
            },
            CriterionCheck {
                label: "Evidence links / files".to_string(),
                current: total_evidence_links as i64,
                required: lvl.min_evidence_links as i64,
                passed: total_evidence_links >= lvl.min_evidence_links,
            },
            CriterionCheck {
                label: "Documented outcomes".to_string(),
                current: total_outcomes as i64,
                required: lvl.min_outcomes as i64,
                passed: total_outcomes >= lvl.min_outcomes,
            },
        ];

        let ov = overrides.iter().find(|o| o.level == lvl.level);
        let manual_completed = ov.map(|o| o.manual_completed).unwrap_or(false);
        let evidence_link = ov.map(|o| o.evidence_link.clone()).unwrap_or_default();
        let notes = ov.map(|o| o.notes.clone()).unwrap_or_default();
        if manual_completed {
            manual_levels.push(lvl.level);
        }

        let auto_satisfied = checks.iter().all(|c| c.passed);
        let satisfied = auto_satisfied || manual_completed;
        let counted = !contiguous_broken && satisfied;
        if counted {
            achieved_level = lvl.level;
            achieved_level_name = lvl.name.clone();
        } else if !contiguous_broken {
            contiguous_broken = true;
            if let Some(missing) = checks.iter().find(|c| !c.passed) {
                next_missing_criterion = Some(format!(
                    "Level {} ({}): {} ({} / {})",
                    lvl.level, lvl.name, missing.label, missing.current, missing.required
                ));
                recommended_offline_exercise = Some(lvl.offline_exercise.clone());
            }
        }

        level_statuses.push(LevelEvaluationStatus {
            level: lvl.level,
            name: lvl.name,
            satisfied,
            auto_satisfied,
            manual_completed,
            evidence_link,
            notes,
            counted_toward_contiguous: counted,
            checks,
            offline_exercise: lvl.offline_exercise,
        });
    }

    let total_levels = level_statuses.len() as i64;
    let progress_pct = if total_levels == 0 {
        0
    } else {
        ((achieved_level as i64) * 100) / total_levels
    };

    RubricEvaluationResult {
        pack_id: pack.id.clone(),
        achieved_level,
        achieved_level_name,
        progress_pct,
        manual_levels,
        total_sessions,
        total_minutes,
        total_projects,
        total_evidence_links,
        total_outcomes,
        level_statuses,
        next_missing_criterion,
        recommended_offline_exercise,
    }
}
