use chrono::{DateTime, Utc};
use rusqlite::params;
use uuid::Uuid;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    now_utc_rfc3339, validate_date_only, validate_utc_timestamp, Actor, Entity, EntityFilter,
    EntityType, HabitOccurrence, MetricValueRecord, ReviewDueItem, SkillLevel, SkillOverviewItem,
    UpdateEntityInput,
};
use crate::service::audit::{record_change_set, ChangeEntry};
use crate::service::entity::{
    fetch_entity_conn, list_entities, row_to_entity, update_entity,
};

pub fn list_skills_overview(vault: &Vault) -> DomainResult<Vec<SkillOverviewItem>> {
    let conn = vault.connect()?;
    let skills = list_entities(
        vault,
        EntityFilter {
            types: Some(vec![EntityType::Skill]),
            include_archived: false,
            limit: Some(500),
            ..Default::default()
        },
    )?;

    let mut ev_stmt = conn.prepare(
        "SELECT e.id, e.type, e.title, e.description, e.status, e.priority,
                e.properties_json, e.created_at, e.updated_at, e.archived_at, e.revision
         FROM relations r
         INNER JOIN entities e ON e.id = r.source_id
         WHERE r.target_id = ?1 AND r.type = 'evidence_for' AND e.archived_at IS NULL
         ORDER BY e.created_at DESC, e.id ASC",
    )?;

    let mut out = Vec::with_capacity(skills.len());
    for skill in skills {
        let level = skill
            .properties_json
            .get("level")
            .and_then(|v| v.as_str())
            .and_then(|s| SkillLevel::parse(s).ok())
            .unwrap_or(SkillLevel::Unknown);
        let assessed_at = skill
            .properties_json
            .get("assessed_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let evidence: Vec<Entity> = ev_stmt
            .query_map([&skill.id], row_to_entity)?
            .collect::<Result<Vec<_>, _>>()?;

        out.push(SkillOverviewItem {
            skill,
            level,
            assessed_at,
            evidence,
        });
    }
    Ok(out)
}

pub fn update_skill_assessment(
    vault: &Vault,
    skill_id: &str,
    level: SkillLevel,
    assessed_at: Option<&str>,
    expected_revision: i64,
    actor: &Actor,
) -> DomainResult<SkillOverviewItem> {
    let existing = crate::service::entity::get_entity(vault, skill_id)?;
    if existing.entity.entity_type != EntityType::Skill {
        return Err(DomainError::Validation(format!(
            "entity '{skill_id}' is '{}', expected 'skill'",
            existing.entity.entity_type.as_str()
        )));
    }

    let valid_assessed = match assessed_at {
        Some(ts) => validate_utc_timestamp(ts)?,
        None => now_utc_rfc3339(),
    };

    let mut props = existing.entity.properties_json.clone();
    if let Some(obj) = props.as_object_mut() {
        obj.insert(
            "level".to_string(),
            serde_json::Value::String(level.as_str().to_string()),
        );
        obj.insert(
            "assessed_at".to_string(),
            serde_json::Value::String(valid_assessed.clone()),
        );
    }

    update_entity(
        vault,
        skill_id,
        UpdateEntityInput {
            properties_json: Some(props),
            ..Default::default()
        },
        expected_revision,
        actor,
    )?;

    let list = list_skills_overview(vault)?;
    list.into_iter()
        .find(|s| s.skill.id == skill_id)
        .ok_or_else(|| DomainError::NotFound(format!("skill '{skill_id}' not found")))
}

pub fn record_habit_occurrence(
    vault: &Vault,
    habit_id: &str,
    occurred_date: &str,
    status: &str,
    note: Option<&str>,
    actor: &Actor,
) -> DomainResult<HabitOccurrence> {
    let date_norm = validate_date_only(occurred_date)?;
    if !matches!(status, "done" | "skipped") {
        return Err(DomainError::Validation(format!(
            "invalid habit occurrence status '{status}'; expected 'done' or 'skipped'"
        )));
    }

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;
    let habit = fetch_entity_conn(&tx, habit_id)?.entity;
    if habit.entity_type != EntityType::Habit {
        return Err(DomainError::Validation(format!(
            "entity '{habit_id}' is '{}', expected 'habit'",
            habit.entity_type.as_str()
        )));
    }

    let id = Uuid::new_v4().to_string();
    let now = now_utc_rfc3339();

    tx.execute(
        "INSERT INTO habit_occurrences (id, habit_id, occurred_date, status, note, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(habit_id, occurred_date) DO UPDATE SET
            status = excluded.status,
            note = excluded.note",
        params![id, habit_id, date_norm, status, note, now],
    )?;

    let saved = tx.query_row(
        "SELECT id, habit_id, occurred_date, status, note, created_at
         FROM habit_occurrences WHERE habit_id = ?1 AND occurred_date = ?2",
        params![habit_id, date_norm],
        |row| {
            Ok(HabitOccurrence {
                id: row.get(0)?,
                habit_id: row.get(1)?,
                occurred_date: row.get(2)?,
                status: row.get(3)?,
                note: row.get(4)?,
                created_at: row.get(5)?,
            })
        },
    )?;

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Logged habit '{}' ({status} on {date_norm})", habit.title),
        &[ChangeEntry {
            entity_or_relation_id: saved.id.clone(),
            operation: "habit.occurrence".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&saved)?),
        }],
    )?;

    tx.commit()?;
    Ok(saved)
}

pub fn list_habit_occurrences(
    vault: &Vault,
    habit_id: &str,
    limit: Option<u32>,
) -> DomainResult<Vec<HabitOccurrence>> {
    let conn = vault.connect()?;
    fetch_entity_conn(&conn, habit_id)?;
    let lim = limit.unwrap_or(60).clamp(1, 500) as i64;
    let mut stmt = conn.prepare(
        "SELECT id, habit_id, occurred_date, status, note, created_at
         FROM habit_occurrences
         WHERE habit_id = ?1
         ORDER BY occurred_date DESC, rowid DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![habit_id, lim], |row| {
        Ok(HabitOccurrence {
            id: row.get(0)?,
            habit_id: row.get(1)?,
            occurred_date: row.get(2)?,
            status: row.get(3)?,
            note: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn record_metric_value(
    vault: &Vault,
    metric_id: &str,
    value: f64,
    recorded_at: Option<&str>,
    source: Option<&str>,
    note: Option<&str>,
    actor: &Actor,
) -> DomainResult<MetricValueRecord> {
    if !value.is_finite() {
        return Err(DomainError::Validation(
            "metric value must be finite".to_string(),
        ));
    }
    let ts = match recorded_at {
        Some(r) => validate_utc_timestamp(r)?,
        None => now_utc_rfc3339(),
    };
    let src = source.unwrap_or("manual").trim();
    let src = if src.is_empty() { "manual" } else { src };

    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;
    let metric = fetch_entity_conn(&tx, metric_id)?.entity;
    if metric.entity_type != EntityType::Metric {
        return Err(DomainError::Validation(format!(
            "entity '{metric_id}' is '{}', expected 'metric'",
            metric.entity_type.as_str()
        )));
    }

    let id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO metric_values (id, metric_id, value, recorded_at, source, note)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, metric_id, value, ts, src, note],
    )?;

    let record = MetricValueRecord {
        id: id.clone(),
        metric_id: metric_id.to_string(),
        value,
        recorded_at: ts,
        source: src.to_string(),
        note: note.map(|s| s.to_string()),
    };

    record_change_set(
        &tx,
        actor,
        None,
        &format!("Recorded metric '{}' = {}", metric.title, value),
        &[ChangeEntry {
            entity_or_relation_id: id,
            operation: "metric.record".to_string(),
            before_json: None,
            after_json: Some(serde_json::to_value(&record)?),
        }],
    )?;

    tx.commit()?;
    Ok(record)
}

pub fn list_metric_values(
    vault: &Vault,
    metric_id: &str,
    limit: Option<u32>,
) -> DomainResult<Vec<MetricValueRecord>> {
    let conn = vault.connect()?;
    fetch_entity_conn(&conn, metric_id)?;
    let lim = limit.unwrap_or(100).clamp(1, 1000) as i64;
    let mut stmt = conn.prepare(
        "SELECT id, metric_id, value, recorded_at, source, note
         FROM metric_values
         WHERE metric_id = ?1
         ORDER BY recorded_at ASC, rowid ASC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![metric_id, lim], |row| {
        Ok(MetricValueRecord {
            id: row.get(0)?,
            metric_id: row.get(1)?,
            value: row.get(2)?,
            recorded_at: row.get(3)?,
            source: row.get(4)?,
            note: row.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn list_reviews_due(vault: &Vault, now: DateTime<Utc>) -> DomainResult<Vec<ReviewDueItem>> {
    let items = list_entities(
        vault,
        EntityFilter {
            types: Some(vec![EntityType::Decision, EntityType::Constraint]),
            include_archived: false,
            limit: Some(500),
            ..Default::default()
        },
    )?;

    let mut due = Vec::new();
    for ent in items {
        let review_at = ent
            .properties_json
            .get("review_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let valid_until = ent
            .properties_json
            .get("valid_until")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let source = ent
            .properties_json
            .get("source")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let is_due = [review_at.as_deref(), valid_until.as_deref()]
            .into_iter()
            .flatten()
            .any(|ts| {
                DateTime::parse_from_rfc3339(ts)
                    .map(|dt| dt.with_timezone(&Utc) <= now)
                    .unwrap_or(false)
            });

        if is_due {
            due.push(ReviewDueItem {
                entity: ent,
                review_at,
                valid_until,
                source,
            });
        }
    }
    Ok(due)
}
