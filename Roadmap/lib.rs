use daily_check_error::{AppError, AppResult, ErrorCode};
use daily_check_security::validators::text::{validate_safe_markdown, validate_text};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoadmapNode {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_true")]
    pub required: bool,
    #[serde(default)]
    pub completed: bool,
    #[serde(default = "default_node_level")]
    pub level: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub skill_id: Option<String>,
    #[serde(default)]
    pub task_id: Option<String>,
    #[serde(default)]
    pub estimated_minutes: i64,
    #[serde(default)]
    pub layer: usize,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
}

fn default_true() -> bool {
    true
}

fn default_node_level() -> String {
    "core".to_string()
}

fn default_edge_kind() -> String {
    "prerequisite".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoadmapEdge {
    pub from: String,
    pub to: String,
    #[serde(default = "default_edge_kind")]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SideQuest {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub skill_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ForkMode {
    KeepSkillMappings,
    BlankSkillMappings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoadmapAnalysis {
    pub is_valid_dag: bool,
    pub cycle_chain: Vec<String>,
    pub topological_order: Vec<String>,
    pub layered_nodes: Vec<Vec<String>>,
    pub next_unblocked: Vec<RoadmapNode>,
    pub incomplete_ancestor_warnings: Vec<String>,
    pub required_completed: usize,
    pub required_total: usize,
    pub progress_pct: i64,
}

/// Validates acyclicity, computes topological layers, required-closure warnings,
/// and the "Next Unblocked" queue.
pub fn analyze_roadmap(nodes: &[RoadmapNode], edges: &[RoadmapEdge]) -> AppResult<RoadmapAnalysis> {
    let node_map: BTreeMap<&str, &RoadmapNode> =
        nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut adj: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let mut preds: BTreeMap<&str, Vec<(&str, &str)>> = BTreeMap::new();
    let mut indegree: BTreeMap<&str, usize> = BTreeMap::new();

    for n in nodes {
        adj.entry(n.id.as_str()).or_default();
        preds.entry(n.id.as_str()).or_default();
        indegree.entry(n.id.as_str()).or_insert(0);
    }

    for e in edges {
        if !node_map.contains_key(e.from.as_str()) || !node_map.contains_key(e.to.as_str()) {
            return Err(AppError::new(
                ErrorCode::ValidationFailed,
                format!(
                    "Roadmap edge references unknown node ('{}' -> '{}').",
                    e.from, e.to
                ),
            ));
        }
        adj.entry(e.from.as_str()).or_default().push(e.to.as_str());
        preds
            .entry(e.to.as_str())
            .or_default()
            .push((e.from.as_str(), e.kind.as_str()));
        *indegree.entry(e.to.as_str()).or_insert(0) += 1;
    }

    // Kahn's topological sort
    let mut queue: VecDeque<&str> = indegree
        .iter()
        .filter(|(_, &deg)| deg == 0)
        .map(|(&id, _)| id)
        .collect();
    let mut topo_order: Vec<String> = Vec::new();
    let mut layer_of: BTreeMap<&str, usize> = BTreeMap::new();
    let mut rem_deg = indegree.clone();

    while let Some(u) = queue.pop_front() {
        topo_order.push(u.to_string());
        let u_layer = *layer_of.entry(u).or_insert(0);
        if let Some(children) = adj.get(u) {
            for &v in children {
                let entry = layer_of.entry(v).or_insert(0);
                if u_layer + 1 > *entry {
                    *entry = u_layer + 1;
                }
                let deg = rem_deg.get_mut(v).unwrap();
                *deg -= 1;
                if *deg == 0 {
                    queue.push_back(v);
                }
            }
        }
    }

    if topo_order.len() != nodes.len() {
        let cycle_chain = find_cycle_chain(nodes, &adj);
        return Ok(RoadmapAnalysis {
            is_valid_dag: false,
            cycle_chain,
            topological_order: topo_order,
            layered_nodes: vec![],
            next_unblocked: vec![],
            incomplete_ancestor_warnings: vec![],
            required_completed: 0,
            required_total: 0,
            progress_pct: 0,
        });
    }

    let max_layer = layer_of.values().copied().max().unwrap_or(0);
    let mut layered_nodes = vec![Vec::new(); if nodes.is_empty() { 0 } else { max_layer + 1 }];
    for id in &topo_order {
        let l = *layer_of.get(id.as_str()).unwrap_or(&0);
        layered_nodes[l].push(id.clone());
    }

    // Next unblocked queue: incomplete nodes whose all required ancestors are completed
    let mut next_unblocked = Vec::new();
    let mut incomplete_ancestor_warnings = Vec::new();

    for n in nodes {
        let ps = preds.get(n.id.as_str()).map(|v| v.as_slice()).unwrap_or(&[]);
        let incomplete_req_preds: Vec<&str> = ps
            .iter()
            .filter(|&&(_, kind)| kind != "branch")
            .map(|&(pid, _)| pid)
            .filter(|&pid| {
                node_map
                    .get(pid)
                    .map(|pn| pn.required && !pn.completed)
                    .unwrap_or(false)
            })
            .collect();

        if !n.completed && incomplete_req_preds.is_empty() {
            let mut cloned = n.clone();
            cloned.layer = *layer_of.get(n.id.as_str()).unwrap_or(&0);
            next_unblocked.push(cloned);
        }

        if n.completed && !incomplete_req_preds.is_empty() {
            incomplete_ancestor_warnings.push(format!(
                "'{}' is marked complete, but prerequisite(s) remain incomplete: {}",
                n.title,
                incomplete_req_preds
                    .iter()
                    .filter_map(|pid| node_map.get(pid).map(|p| p.title.as_str()))
                    .collect::<Vec<_>>()
                    .join(", ")
            ));
        }
    }

    let required_total = nodes.iter().filter(|n| n.required).count();
    let required_completed = nodes.iter().filter(|n| n.required && n.completed).count();
    let progress_pct = if required_total == 0 {
        0
    } else {
        ((required_completed as i64) * 100) / (required_total as i64)
    };

    Ok(RoadmapAnalysis {
        is_valid_dag: true,
        cycle_chain: vec![],
        topological_order: topo_order,
        layered_nodes,
        next_unblocked,
        incomplete_ancestor_warnings,
        required_completed,
        required_total,
        progress_pct,
    })
}

fn find_cycle_chain(nodes: &[RoadmapNode], adj: &BTreeMap<&str, Vec<&str>>) -> Vec<String> {
    let mut visited: BTreeSet<&str> = BTreeSet::new();
    let mut on_stack: Vec<&str> = Vec::new();
    let mut stack_set: BTreeSet<&str> = BTreeSet::new();

    fn dfs<'a>(
        u: &'a str,
        adj: &BTreeMap<&'a str, Vec<&'a str>>,
        visited: &mut BTreeSet<&'a str>,
        on_stack: &mut Vec<&'a str>,
        stack_set: &mut BTreeSet<&'a str>,
    ) -> Option<Vec<String>> {
        visited.insert(u);
        on_stack.push(u);
        stack_set.insert(u);
        if let Some(children) = adj.get(u) {
            for &v in children {
                if stack_set.contains(v) {
                    let pos = on_stack.iter().position(|&x| x == v).unwrap_or(0);
                    let mut chain: Vec<String> =
                        on_stack[pos..].iter().map(|s| (*s).to_string()).collect();
                    chain.push(v.to_string());
                    return Some(chain);
                }
                if !visited.contains(v) {
                    if let Some(found) = dfs(v, adj, visited, on_stack, stack_set) {
                        return Some(found);
                    }
                }
            }
        }
        on_stack.pop();
        stack_set.remove(u);
        None
    }

    for n in nodes {
        if !visited.contains(n.id.as_str()) {
            if let Some(chain) = dfs(n.id.as_str(), adj, &mut visited, &mut on_stack, &mut stack_set)
            {
                return chain;
            }
        }
    }
    vec![]
}

pub fn ensure_valid_dag(nodes: &[RoadmapNode], edges: &[RoadmapEdge]) -> AppResult<RoadmapAnalysis> {
    let analysis = analyze_roadmap(nodes, edges)?;
    if !analysis.is_valid_dag {
        return Err(AppError::new(
            ErrorCode::CycleDetected,
            format!(
                "Roadmap contains a circular dependency: {}",
                analysis.cycle_chain.join(" → ")
            ),
        ));
    }
    Ok(analysis)
}

/// Safe Markdown importer supporting heading + checklist items (`- [ ] Title` / `- [x] Title`)
/// with optional dependency arrows (`Title -> Depends: Prev`).
pub fn import_roadmap_markdown(raw_md: &str) -> AppResult<(String, Vec<RoadmapNode>, Vec<RoadmapEdge>)> {
    let safe = validate_safe_markdown("roadmap_markdown", raw_md, 64_000)?;
    let mut title = "Imported Roadmap".to_string();
    let mut nodes: Vec<RoadmapNode> = Vec::new();
    let mut edges: Vec<RoadmapEdge> = Vec::new();
    let mut prev_id: Option<String> = None;

    for line in safe.lines() {
        let trimmed = line.trim();
        if let Some(h) = trimmed.strip_prefix("# ") {
            title = validate_text("title", h, 160, true)?;
            continue;
        }
        let item_rest = trimmed
            .strip_prefix("- [ ] ")
            .map(|r| (false, r))
            .or_else(|| trimmed.strip_prefix("- [x] ").map(|r| (true, r)))
            .or_else(|| trimmed.strip_prefix("- [X] ").map(|r| (true, r)))
            .or_else(|| trimmed.strip_prefix("- ").map(|r| (false, r)));

        if let Some((completed, body)) = item_rest {
            let label = body.trim();
            if label.is_empty() {
                continue;
            }
            let (node_title, dep_ref) = if let Some((t, d)) = label.split_once("<-") {
                (t.trim(), Some(d.trim()))
            } else {
                (label, None)
            };
            let id = Uuid::now_v7().to_string();
            let node = RoadmapNode {
                id: id.clone(),
                title: validate_text("node_title", node_title, 160, true)?,
                description: String::new(),
                required: !node_title.to_ascii_lowercase().contains("(optional)"),
                completed,
                level: if node_title.to_ascii_lowercase().contains("(optional)") {
                    "optional".to_string()
                } else {
                    "core".to_string()
                },
                status: if completed {
                    "completed".to_string()
                } else {
                    "not_started".to_string()
                },
                skill_id: None,
                task_id: None,
                estimated_minutes: 120,
                layer: 0,
                x: None,
                y: None,
            };

            if let Some(dep_title) = dep_ref {
                if let Some(found) = nodes
                    .iter()
                    .find(|n| n.title.eq_ignore_ascii_case(dep_title))
                {
                    edges.push(RoadmapEdge {
                        from: found.id.clone(),
                        to: id.clone(),
                        kind: "prerequisite".to_string(),
                    });
                }
            } else if let Some(prev) = &prev_id {
                edges.push(RoadmapEdge {
                    from: prev.clone(),
                    to: id.clone(),
                    kind: "prerequisite".to_string(),
                });
            }
            prev_id = Some(id);
            nodes.push(node);
        }
    }

    if nodes.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "No roadmap items were found in the Markdown text. Use '- [ ] Step title' bullets.",
        ));
    }
    ensure_valid_dag(&nodes, &edges)?;
    Ok((title, nodes, edges))
}

/// Safe JSON importer for `{ title, nodes, edges, side_quests }`.
pub fn import_roadmap_json(
    raw_bytes: &[u8],
) -> AppResult<(String, Vec<RoadmapNode>, Vec<RoadmapEdge>, Vec<SideQuest>)> {
    let val = daily_check_security::validators::json_guard::parse_strict_json(
        raw_bytes,
        2 * 1024 * 1024,
    )?;
    let title = val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Imported Roadmap");
    let title = validate_text("title", title, 160, true)?;
    let nodes: Vec<RoadmapNode> = serde_json::from_value(
        val.get("nodes").cloned().unwrap_or_else(|| serde_json::json!([])),
    )
    .map_err(|e| {
        AppError::new(ErrorCode::ValidationFailed, "Roadmap 'nodes' array is invalid.")
            .with_internal(e.to_string())
    })?;
    let edges: Vec<RoadmapEdge> = serde_json::from_value(
        val.get("edges").cloned().unwrap_or_else(|| serde_json::json!([])),
    )
    .map_err(|e| {
        AppError::new(ErrorCode::ValidationFailed, "Roadmap 'edges' array is invalid.")
            .with_internal(e.to_string())
    })?;
    let side_quests: Vec<SideQuest> = serde_json::from_value(
        val.get("side_quests")
            .cloned()
            .unwrap_or_else(|| serde_json::json!([])),
    )
    .unwrap_or_default();

    if nodes.is_empty() {
        return Err(AppError::new(
            ErrorCode::ValidationFailed,
            "Imported roadmap must contain at least one node.",
        ));
    }
    ensure_valid_dag(&nodes, &edges)?;
    Ok((title, nodes, edges, side_quests))
}

pub fn fork_nodes(nodes: &[RoadmapNode], mode: ForkMode) -> Vec<RoadmapNode> {
    nodes
        .iter()
        .map(|n| {
            let mut copy = n.clone();
            copy.completed = false;
            copy.status = "not_started".to_string();
            if mode == ForkMode::BlankSkillMappings {
                copy.skill_id = None;
                copy.task_id = None;
            }
            copy
        })
        .collect()
}

/// Exports a roadmap as safe Markdown checklist format with `<-` prerequisites.
pub fn export_roadmap_markdown(
    title: &str,
    _description: &str,
    nodes: &[RoadmapNode],
    edges: &[RoadmapEdge],
) -> String {
    let mut lines = vec![format!("# {title}")];
    let title_by_id: BTreeMap<&str, &str> = nodes
        .iter()
        .map(|n| (n.id.as_str(), n.title.as_str()))
        .collect();
    for n in nodes {
        let box_mark = if n.completed { "x" } else { " " };
        let opt = if !n.required && !n.title.to_ascii_lowercase().contains("(optional)") {
            " (optional)"
        } else {
            ""
        };
        let pred = edges
            .iter()
            .find(|e| e.to == n.id)
            .and_then(|e| title_by_id.get(e.from.as_str()).copied());
        if let Some(p) = pred {
            lines.push(format!("- [{box_mark}] {}{opt} <- {p}", n.title));
        } else {
            lines.push(format!("- [{box_mark}] {}{opt}", n.title));
        }
    }
    lines.join("\n")
}

/// Exports a roadmap as portable JSON DAG compatible with `import_roadmap_json`.
pub fn export_roadmap_json(
    title: &str,
    description: &str,
    nodes: &[RoadmapNode],
    edges: &[RoadmapEdge],
    side_quests: &[SideQuest],
) -> AppResult<String> {
    serde_json::to_string_pretty(&serde_json::json!({
        "title": title,
        "description": description,
        "nodes": nodes,
        "edges": edges,
        "side_quests": side_quests
    }))
    .map_err(|e| {
        AppError::new(ErrorCode::InternalError, "Failed to serialize roadmap JSON.")
            .with_internal(e.to_string())
    })
}
