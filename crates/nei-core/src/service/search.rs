use rusqlite::params_from_iter;

use crate::db::Vault;
use crate::error::DomainResult;
use crate::model::{SearchHit, SearchInput, SearchResult};
use crate::service::entity::row_to_entity;

pub fn build_safe_fts_query(raw: &str) -> Option<String> {
    let mut terms = Vec::new();
    for token in raw.split_whitespace() {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Keep Unicode alphanumeric characters; if a token has punctuation (e.g., C++, foo-bar),
        // quote it safely so FTS5 treats it as a literal phrase/prefix instead of syntax error.
        let escaped = trimmed.replace('"', "\"\"");
        let has_only_word_chars = trimmed.chars().all(|c| c.is_alphanumeric() || c == '_');
        if has_only_word_chars {
            terms.push(format!("\"{escaped}\"*"));
        } else {
            terms.push(format!("\"{escaped}\""));
        }
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" AND "))
    }
}

pub fn search_vault(vault: &Vault, input: SearchInput) -> DomainResult<SearchResult> {
    let conn = vault.connect()?;
    let limit = input.limit.unwrap_or(50).clamp(1, 200);
    let offset = input.offset.unwrap_or(0);

    let fts_expr = build_safe_fts_query(&input.query);
    let mut conditions: Vec<String> = Vec::new();
    let mut bind_values: Vec<rusqlite::types::Value> = Vec::new();

    let from_clause = if let Some(ref expr) = fts_expr {
        conditions.push("fts_entities MATCH ?".to_string());
        bind_values.push(expr.clone().into());
        "FROM fts_entities INNER JOIN entities e ON e.id = fts_entities.entity_id"
    } else {
        "FROM entities e"
    };

    if !input.include_archived {
        conditions.push("e.archived_at IS NULL".to_string());
    }

    if let Some(ref types) = input.entity_types {
        if types.is_empty() {
            return Ok(SearchResult {
                items: Vec::new(),
                total: 0,
                next_offset: None,
            });
        }
        let ph = vec!["?"; types.len()].join(", ");
        conditions.push(format!("e.type IN ({ph})"));
        for t in types {
            bind_values.push(t.as_str().to_string().into());
        }
    }

    if let Some(ref statuses) = input.statuses {
        if statuses.is_empty() {
            return Ok(SearchResult {
                items: Vec::new(),
                total: 0,
                next_offset: None,
            });
        }
        let ph = vec!["?"; statuses.len()].join(", ");
        conditions.push(format!("e.status IN ({ph})"));
        for s in statuses {
            bind_values.push(s.clone().into());
        }
    }

    let where_clause = if conditions.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", conditions.join(" AND "))
    };

    let count_sql = format!("SELECT COUNT(*) {from_clause}{where_clause}");
    let total_i64: i64 =
        conn.query_row(&count_sql, params_from_iter(bind_values.clone()), |r| {
            r.get(0)
        })?;
    let total = total_i64.max(0) as usize;

    let select_sql = if fts_expr.is_some() {
        format!(
            "SELECT e.id, e.type, e.title, e.description, e.status, e.priority,
                    e.properties_json, e.created_at, e.updated_at, e.archived_at, e.revision,
                    snippet(fts_entities, -1, '[', ']', '...', 16) AS snip,
                    bm25(fts_entities) AS rank
             {from_clause}{where_clause}
             ORDER BY rank ASC, e.updated_at DESC, e.id ASC
             LIMIT ? OFFSET ?"
        )
    } else {
        format!(
            "SELECT e.id, e.type, e.title, e.description, e.status, e.priority,
                    e.properties_json, e.created_at, e.updated_at, e.archived_at, e.revision,
                    substr(e.description, 1, 140) AS snip,
                    0.0 AS rank
             {from_clause}{where_clause}
             ORDER BY e.updated_at DESC, e.id ASC
             LIMIT ? OFFSET ?"
        )
    };

    let mut page_binds = bind_values;
    page_binds.push((limit as i64).into());
    page_binds.push((offset as i64).into());

    let mut stmt = conn.prepare(&select_sql)?;
    let rows = stmt.query_map(params_from_iter(page_binds), |row| {
        let entity = row_to_entity(row)?;
        let snippet: String = row.get(11)?;
        let rank: f64 = row.get(12)?;
        Ok(SearchHit {
            entity,
            snippet,
            rank,
        })
    })?;

    let items = rows.collect::<Result<Vec<_>, _>>()?;
    let next_offset = if (offset as usize) + items.len() < total {
        Some(offset + items.len() as u32)
    } else {
        None
    };

    Ok(SearchResult {
        items,
        total,
        next_offset,
    })
}
