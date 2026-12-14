use rusqlite::{params, OptionalExtension};
use serde_json::Value;

use crate::db::Vault;
use crate::error::DomainResult;
use crate::model::{validate_title, Actor};
use crate::service::audit::{record_change_set, ChangeEntry};

pub fn get_setting(vault: &Vault, key: &str) -> DomainResult<Option<Value>> {
    let conn = vault.connect()?;
    let raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()?;
    match raw {
        Some(s) => Ok(Some(serde_json::from_str(&s)?)),
        None => Ok(None),
    }
}

pub fn set_setting(
    vault: &Vault,
    key: &str,
    value_json: Value,
    actor: &Actor,
) -> DomainResult<Value> {
    let key = validate_title(key)?;
    let mut conn = vault.connect()?;
    let tx = conn.transaction()?;

    let before: Option<Value> = tx
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            [&key],
            |row| row.get::<_, String>(0),
        )
        .optional()?
        .and_then(|s| serde_json::from_str(&s).ok());

    let serialized = serde_json::to_string(&value_json)?;
    tx.execute(
        "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        params![key, serialized],
    )?;

    if !matches!(key.as_str(), "view_filters" | "appearance_config") {
        record_change_set(
            &tx,
            actor,
            None,
            &format!("Updated setting '{key}'"),
            &[ChangeEntry {
                entity_or_relation_id: key,
                operation: "setting.set".to_string(),
                before_json: before,
                after_json: Some(value_json.clone()),
            }],
        )?;
    }

    tx.commit()?;
    Ok(value_json)
}
