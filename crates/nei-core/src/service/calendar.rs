use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::Vault;
use crate::error::DomainResult;
use crate::model::{
    now_utc_rfc3339, Actor, CreateEntityInput, EntityFilter, EntityType, UpdateEntityInput,
};
use crate::service::entity::{create_entity, list_entities, update_entity};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CalendarEventDto {
    pub uid: String,
    pub summary: String,
    pub description: String,
    pub location: String,
    pub start_at: String,
    pub end_at: Option<String>,
    pub all_day: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CalendarSyncReport {
    pub parsed: usize,
    pub created: usize,
    pub updated: usize,
    pub skipped: usize,
}

fn unfold_ics_lines(raw: &str) -> Vec<String> {
    let mut unfolded: Vec<String> = Vec::new();
    for line in raw.replace("\r\n", "\n").replace('\r', "\n").lines() {
        if (line.starts_with(' ') || line.starts_with('\t')) && !unfolded.is_empty() {
            if let Some(last) = unfolded.last_mut() {
                last.push_str(line.trim_start_matches([' ', '\t']));
            }
        } else {
            unfolded.push(line.to_string());
        }
    }
    unfolded
}

fn unescape_ics_text(input: &str) -> String {
    input
        .replace("\\n", "\n")
        .replace("\\N", "\n")
        .replace("\\,", ",")
        .replace("\\;", ";")
        .replace("\\\\", "\\")
}

fn escape_ics_text(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace("\r\n", "\\n")
        .replace('\n', "\\n")
}

fn normalize_ics_datetime(raw: &str) -> (String, bool) {
    let val = raw.trim();
    if val.len() == 8 && val.chars().all(|c| c.is_ascii_digit()) {
        let iso = format!("{}-{}-{}", &val[0..4], &val[4..6], &val[6..8]);
        return (iso, true);
    }
    if val.len() >= 15 && val.as_bytes()[8] == b'T' {
        let date = format!("{}-{}-{}", &val[0..4], &val[4..6], &val[6..8]);
        let time = format!("{}:{}:{}", &val[9..11], &val[11..13], &val[13..15]);
        let suffix = if val.ends_with('Z') { "Z" } else { "Z" };
        return (format!("{date}T{time}{suffix}"), false);
    }
    (val.to_string(), false)
}

pub fn parse_ics_events(ics_text: &str) -> Vec<CalendarEventDto> {
    let mut events = Vec::new();
    let mut in_event = false;
    let mut uid = String::new();
    let mut summary = String::new();
    let mut description = String::new();
    let mut location = String::new();
    let mut start_at = String::new();
    let mut end_at: Option<String> = None;
    let mut all_day = false;

    for line in unfold_ics_lines(ics_text) {
        let trimmed = line.trim();
        if trimmed.eq_ignore_ascii_case("BEGIN:VEVENT") {
            in_event = true;
            uid.clear();
            summary.clear();
            description.clear();
            location.clear();
            start_at.clear();
            end_at = None;
            all_day = false;
            continue;
        }
        if trimmed.eq_ignore_ascii_case("END:VEVENT") {
            if in_event && !uid.is_empty() && !summary.is_empty() && !start_at.is_empty() {
                events.push(CalendarEventDto {
                    uid: uid.clone(),
                    summary: summary.clone(),
                    description: description.clone(),
                    location: location.clone(),
                    start_at: start_at.clone(),
                    end_at: end_at.clone(),
                    all_day,
                });
            }
            in_event = false;
            continue;
        }
        if !in_event {
            continue;
        }
        let Some((key_part, value_part)) = line.split_once(':') else {
            continue;
        };
        let key_upper = key_part
            .split(';')
            .next()
            .unwrap_or("")
            .to_ascii_uppercase();
        let val = value_part.trim();
        match key_upper.as_str() {
            "UID" => uid = val.to_string(),
            "SUMMARY" => summary = unescape_ics_text(val),
            "DESCRIPTION" => description = unescape_ics_text(val),
            "LOCATION" => location = unescape_ics_text(val),
            "DTSTART" => {
                let (norm, is_all_day) = normalize_ics_datetime(val);
                start_at = norm;
                all_day = is_all_day || key_part.to_ascii_uppercase().contains("VALUE=DATE");
            }
            "DTEND" => {
                let (norm, _) = normalize_ics_datetime(val);
                if !norm.is_empty() {
                    end_at = Some(norm);
                }
            }
            _ => {}
        }
    }

    events
}

pub fn import_ics_events(
    vault: &Vault,
    ics_text: &str,
    calendar_name: Option<&str>,
    actor: &Actor,
) -> DomainResult<CalendarSyncReport> {
    let parsed_events = parse_ics_events(ics_text);
    let existing_events = list_entities(
        vault,
        EntityFilter {
            types: Some(vec![EntityType::Event]),
            statuses: None,
            include_archived: true,
            parent_id: None,
            limit: Some(2000),
            offset: Some(0),
        },
    )?;

    let mut by_uid: HashMap<String, _> = HashMap::new();
    for ent in existing_events {
        if let Some(gcal_uid) = ent.properties_json.get("gcal_uid").and_then(|v| v.as_str()) {
            by_uid.insert(gcal_uid.to_string(), ent);
        }
    }

    let cal_label = calendar_name.unwrap_or("Google Calendar").trim();
    let mut created = 0usize;
    let mut updated = 0usize;
    let mut skipped = 0usize;

    for ev in &parsed_events {
        let mut props = serde_json::Map::new();
        props.insert("gcal_uid".to_string(), json!(ev.uid));
        props.insert("calendar_source".to_string(), json!(cal_label));
        props.insert("start_at".to_string(), json!(ev.start_at));
        props.insert("scheduled_at".to_string(), json!(ev.start_at));
        props.insert("all_day".to_string(), json!(ev.all_day));
        if let Some(ref end) = ev.end_at {
            props.insert("end_at".to_string(), json!(end));
        }
        if !ev.location.is_empty() {
            props.insert("location".to_string(), json!(ev.location));
        }

        if let Some(existing) = by_uid.get(&ev.uid) {
            let prev_start = existing
                .properties_json
                .get("start_at")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let prev_loc = existing
                .properties_json
                .get("location")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let changed = existing.title != ev.summary
                || existing.description != ev.description
                || prev_start != ev.start_at
                || prev_loc != ev.location;
            if !changed {
                skipped += 1;
                continue;
            }
            let mut merged_props = match existing.properties_json.clone() {
                Value::Object(m) => m,
                _ => serde_json::Map::new(),
            };
            for (k, v) in props {
                merged_props.insert(k, v);
            }
            update_entity(
                vault,
                &existing.id,
                UpdateEntityInput {
                    entity_type: None,
                    title: Some(ev.summary.clone()),
                    description: Some(ev.description.clone()),
                    status: None,
                    priority: None,
                    properties_json: Some(Value::Object(merged_props)),
                    task_details: None,
                },
                existing.revision,
                actor,
            )?;
            updated += 1;
        } else {
            create_entity(
                vault,
                CreateEntityInput {
                    entity_type: EntityType::Event,
                    title: ev.summary.clone(),
                    description: if ev.description.is_empty() {
                        None
                    } else {
                        Some(ev.description.clone())
                    },
                    status: Some("active".to_string()),
                    priority: None,
                    properties_json: Some(Value::Object(props)),
                    task_details: None,
                    markdown: None,
                },
                actor,
            )?;
            created += 1;
        }
    }

    Ok(CalendarSyncReport {
        parsed: parsed_events.len(),
        created,
        updated,
        skipped,
    })
}

fn to_ics_stamp(iso: &str) -> String {
    let digits: String = iso.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() == 8 {
        digits
    } else if digits.len() >= 14 {
        format!("{}T{}Z", &digits[0..8], &digits[8..14])
    } else {
        let now: String = now_utc_rfc3339()
            .chars()
            .filter(|c| c.is_ascii_digit())
            .collect();
        format!("{}T{}Z", &now[0..8], &now[8..14])
    }
}

pub fn export_ics_calendar(vault: &Vault) -> DomainResult<String> {
    let events = list_entities(
        vault,
        EntityFilter {
            types: Some(vec![EntityType::Event, EntityType::Task]),
            statuses: None,
            include_archived: false,
            parent_id: None,
            limit: Some(1000),
            offset: Some(0),
        },
    )?;

    let mut out = String::new();
    out.push_str("BEGIN:VCALENDAR\r\n");
    out.push_str("VERSION:2.0\r\n");
    out.push_str("PRODID:-//NEI v4//Personal Knowledge Graph//EN\r\n");
    out.push_str("CALSCALE:GREGORIAN\r\n");
    let dtstamp = to_ics_stamp(&now_utc_rfc3339());

    for ent in events {
        let start_opt = ent
            .properties_json
            .get("start_at")
            .or_else(|| ent.properties_json.get("scheduled_at"))
            .and_then(|v| v.as_str());
        if ent.entity_type == EntityType::Task && start_opt.is_none() {
            continue;
        }
        let start_raw = start_opt.unwrap_or(&ent.created_at);
        let stamp = to_ics_stamp(start_raw);
        let is_date_only = stamp.len() == 8;

        out.push_str("BEGIN:VEVENT\r\n");
        out.push_str(&format!("UID:{}@nei.local\r\n", ent.id));
        out.push_str(&format!("DTSTAMP:{dtstamp}\r\n"));
        if is_date_only {
            out.push_str(&format!("DTSTART;VALUE=DATE:{stamp}\r\n"));
        } else {
            out.push_str(&format!("DTSTART:{stamp}\r\n"));
        }
        if let Some(end_raw) = ent.properties_json.get("end_at").and_then(|v| v.as_str()) {
            let end_stamp = to_ics_stamp(end_raw);
            if end_stamp.len() == 8 {
                out.push_str(&format!("DTEND;VALUE=DATE:{end_stamp}\r\n"));
            } else {
                out.push_str(&format!("DTEND:{end_stamp}\r\n"));
            }
        }
        out.push_str(&format!("SUMMARY:{}\r\n", escape_ics_text(&ent.title)));
        if !ent.description.is_empty() {
            out.push_str(&format!(
                "DESCRIPTION:{}\r\n",
                escape_ics_text(&ent.description)
            ));
        }
        if let Some(loc) = ent.properties_json.get("location").and_then(|v| v.as_str()) {
            if !loc.is_empty() {
                out.push_str(&format!("LOCATION:{}\r\n", escape_ics_text(loc)));
            }
        }
        out.push_str("END:VEVENT\r\n");
    }

    out.push_str("END:VCALENDAR\r\n");
    Ok(out)
}
