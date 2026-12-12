use rusqlite::Transaction;
use serde_json::Value;
use uuid::Uuid;

use crate::error::DomainResult;
use crate::model::{now_utc_rfc3339, Actor};

pub struct ChangeEntry {
    pub entity_or_relation_id: String,
    pub operation: String,
    pub before_json: Option<Value>,
    pub after_json: Option<Value>,
}

pub fn record_change_set(
    tx: &Transaction<'_>,
    actor: &Actor,
    source_ref: Option<&str>,
    summary: &str,
    entries: &[ChangeEntry],
) -> DomainResult<String> {
    let change_set_id = Uuid::new_v4().to_string();
    let timestamp = now_utc_rfc3339();

    tx.execute(
        "INSERT INTO change_sets (id, actor_type, actor_id, source_ref, timestamp, summary)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![
            change_set_id,
            actor.actor_type,
            actor.actor_id,
            source_ref,
            timestamp,
            summary
        ],
    )?;

    for entry in entries {
        let log_id = Uuid::new_v4().to_string();
        let before_str = entry
            .before_json
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let after_str = entry
            .after_json
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        tx.execute(
            "INSERT INTO change_log (id, change_set_id, entity_or_relation_id, operation, before_json, after_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            rusqlite::params![
                log_id,
                change_set_id,
                entry.entity_or_relation_id,
                entry.operation,
                before_str,
                after_str
            ],
        )?;
    }

    Ok(change_set_id)
}
