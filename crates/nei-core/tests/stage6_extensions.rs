use chrono::{Duration, Utc};
use nei_core::service::{entity, extensions, relation};
use nei_core::{
    Actor, CreateEntityInput, CreateRelationInput, EntityFilter, EntityType, RelationType,
    SkillLevel, Vault,
};
use serde_json::json;
use tempfile::TempDir;

#[test]
fn skills_habits_metrics_and_review_reminders_work_without_rpg_or_fake_backlog() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();
    let now = Utc::now();

    // 1. Skill + evidence_for link + assessment level
    let skill = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Skill,
            title: "Rust Ownership".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let evidence_log = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Log,
            title: "Built nei-core transactions".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    relation::create_relation(
        &vault,
        CreateRelationInput {
            source_id: evidence_log.entity.id.clone(),
            target_id: skill.entity.id.clone(),
            rel_type: RelationType::EvidenceFor,
            properties_json: None,
        },
        &actor,
    )
    .unwrap();

    let updated_skill = extensions::update_skill_assessment(
        &vault,
        &skill.entity.id,
        SkillLevel::Applied,
        None,
        skill.entity.revision,
        &actor,
    )
    .unwrap();
    assert_eq!(updated_skill.level, SkillLevel::Applied);
    assert!(updated_skill.assessed_at.is_some());
    assert_eq!(updated_skill.evidence.len(), 1);
    assert_eq!(updated_skill.evidence[0].id, evidence_log.entity.id);

    // 2. Habit occurrence log (missing days never generate backlog tasks)
    let habit = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Habit,
            title: "Daily review".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    extensions::record_habit_occurrence(
        &vault,
        &habit.entity.id,
        "2026-12-10",
        "done",
        Some("10m evening sweep"),
        &actor,
    )
    .unwrap();
    extensions::record_habit_occurrence(
        &vault,
        &habit.entity.id,
        "2026-12-12",
        "skipped",
        None,
        &actor,
    )
    .unwrap();

    let occs = extensions::list_habit_occurrences(&vault, &habit.entity.id, Some(20)).unwrap();
    assert_eq!(occs.len(), 2);

    let generated_tasks = entity::list_entities(
        &vault,
        EntityFilter {
            types: Some(vec![EntityType::Task]),
            ..Default::default()
        },
    )
    .unwrap();
    assert!(generated_tasks.is_empty());

    // 3. Metric values with unit, timestamp, and source
    let metric = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Metric,
            title: "Deep work hours".to_string(),
            description: None,
            status: None,
            priority: None,
            properties_json: Some(json!({ "unit": "hours" })),
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    extensions::record_metric_value(
        &vault,
        &metric.entity.id,
        3.5,
        Some(&(now - Duration::days(1)).to_rfc3339()),
        Some("manual"),
        None,
        &actor,
    )
    .unwrap();
    extensions::record_metric_value(
        &vault,
        &metric.entity.id,
        4.2,
        Some(&now.to_rfc3339()),
        Some("manual"),
        None,
        &actor,
    )
    .unwrap();

    let mvals = extensions::list_metric_values(&vault, &metric.entity.id, Some(20)).unwrap();
    assert_eq!(mvals.len(), 2);
    assert_eq!(mvals[0].value, 3.5);
    assert_eq!(mvals[1].value, 4.2);

    // 4. Decision / Constraint review reminder
    let dec = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Decision,
            title: "Use SQLite rusqlite".to_string(),
            description: Some("Local-first embedded storage".to_string()),
            status: None,
            priority: None,
            properties_json: Some(json!({
                "review_at": (now - Duration::hours(1)).to_rfc3339(),
                "source": "AGENTS.md"
            })),
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let due = extensions::list_reviews_due(&vault, now).unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].entity.id, dec.entity.id);
    assert_eq!(due[0].source.as_deref(), Some("AGENTS.md"));
}
