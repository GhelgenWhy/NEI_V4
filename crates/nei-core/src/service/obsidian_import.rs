use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::db::Vault;
use crate::error::{DomainError, DomainResult};
use crate::model::{
    Actor, CreateEntityInput, CreateRelationInput, EntityFilter, EntityType, ImportPreview,
    ImportPreviewItem, ImportReport, RelationType,
};
use crate::service::attachment::add_attachment;
use crate::service::entity::{create_entity, list_entities};
use crate::service::relation::create_relation;

struct ParsedNote {
    relative_path: String,
    stem: String,
    title: String,
    entity_type: EntityType,
    status: Option<String>,
    tags: Vec<String>,
    body: String,
    sha256: String,
    wikilinks: Vec<String>,
    attachments: Vec<String>,
    parent_dir: PathBuf,
}

fn normalize_rel(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn parse_frontmatter(raw: &str) -> (HashMap<String, String>, Vec<String>, String) {
    let trimmed = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let mut meta = HashMap::new();
    let mut tags = Vec::new();

    if !trimmed.starts_with("---\n") && !trimmed.starts_with("---\r\n") {
        return (meta, tags, trimmed.to_string());
    }

    let rest = trimmed
        .strip_prefix("---\r\n")
        .or_else(|| trimmed.strip_prefix("---\n"))
        .unwrap_or(trimmed);

    let mut end_idx = None;
    let mut offset = 0usize;
    for line in rest.split_inclusive('\n') {
        let clean = line.trim_end_matches(&['\r', '\n'][..]);
        if clean == "---" {
            end_idx = Some(offset + line.len());
            break;
        }
        if let Some((k, v)) = clean.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
            if key == "tags" {
                let inner = val.trim_start_matches('[').trim_end_matches(']');
                for t in inner.split(',') {
                    let clean_tag = t.trim().trim_matches('"').trim_matches('\'').to_string();
                    if !clean_tag.is_empty() {
                        tags.push(clean_tag);
                    }
                }
            } else if !key.is_empty() && !val.is_empty() {
                meta.insert(key, val);
            }
        }
        offset += line.len();
    }

    if let Some(end) = end_idx {
        (meta, tags, rest[end..].to_string())
    } else {
        (HashMap::new(), Vec::new(), trimmed.to_string())
    }
}

fn extract_links_and_attachments(markdown: &str) -> (Vec<String>, Vec<String>) {
    let mut wikilinks = Vec::new();
    let mut attachments = Vec::new();
    let bytes = markdown.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        // ![[attachment]]
        if i + 2 < bytes.len() && &bytes[i..i + 3] == b"![[" {
            if let Some(end_rel) = markdown[i + 3..].find("]]") {
                let inner = &markdown[i + 3..i + 3 + end_rel];
                let target = inner.split('|').next().unwrap_or("").trim();
                if !target.is_empty() {
                    attachments.push(target.to_string());
                }
                i += 3 + end_rel + 2;
                continue;
            }
        }
        // [[wikilink]]
        if i + 1 < bytes.len() && &bytes[i..i + 2] == b"[[" {
            if let Some(end_rel) = markdown[i + 2..].find("]]") {
                let inner = &markdown[i + 2..i + 2 + end_rel];
                let without_alias = inner.split('|').next().unwrap_or("");
                let target = without_alias.split('#').next().unwrap_or("").trim();
                if !target.is_empty() {
                    wikilinks.push(target.to_string());
                }
                i += 2 + end_rel + 2;
                continue;
            }
        }
        // ![alt](path)
        if i + 1 < bytes.len() && &bytes[i..i + 2] == b"![" {
            if let Some(close_bracket) = markdown[i + 2..].find("](") {
                let path_start = i + 2 + close_bracket + 2;
                if let Some(close_paren) = markdown[path_start..].find(')') {
                    let raw_target = markdown[path_start..path_start + close_paren].trim();
                    if !raw_target.is_empty()
                        && !raw_target.starts_with("http://")
                        && !raw_target.starts_with("https://")
                    {
                        attachments.push(raw_target.to_string());
                    }
                    i = path_start + close_paren + 1;
                    continue;
                }
            }
        }
        i += 1;
    }

    (wikilinks, attachments)
}

fn scan_obsidian_vault(source_dir: &Path) -> DomainResult<Vec<ParsedNote>> {
    if !source_dir.is_dir() {
        return Err(DomainError::NotFound(format!(
            "source directory not found: {}",
            source_dir.display()
        )));
    }

    let mut md_paths = Vec::new();
    for entry in WalkDir::new(source_dir)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let p = entry.path();
        if p.is_file() {
            if let Some(ext) = p.extension().and_then(|s| s.to_str()) {
                if ext.eq_ignore_ascii_case("md") {
                    md_paths.push(p.to_path_buf());
                }
            }
        }
    }
    md_paths.sort();

    let mut parsed = Vec::with_capacity(md_paths.len());
    for full_path in md_paths {
        let rel = full_path.strip_prefix(source_dir).unwrap_or(&full_path);
        let rel_norm = normalize_rel(rel);
        let stem = full_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();

        let bytes = fs::read(&full_path)?;
        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        let sha256 = format!("{:x}", hasher.finalize());

        let text = String::from_utf8_lossy(&bytes).to_string();
        let (meta, tags, body) = parse_frontmatter(&text);

        let title = meta
            .get("title")
            .cloned()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| stem.clone());

        let entity_type = meta
            .get("type")
            .and_then(|t| EntityType::parse(&t.to_ascii_lowercase()).ok())
            .unwrap_or(EntityType::Note);

        let status = meta.get("status").cloned().filter(|s| {
            entity_type.validate_status(s).is_ok()
        });

        let (wikilinks, attachments) = extract_links_and_attachments(&body);
        let parent_dir = full_path.parent().unwrap_or(source_dir).to_path_buf();

        parsed.push(ParsedNote {
            relative_path: rel_norm,
            stem,
            title,
            entity_type,
            status,
            tags,
            body,
            sha256,
            wikilinks,
            attachments,
            parent_dir,
        });
    }

    Ok(parsed)
}

fn find_source_attachment(
    source_root: &Path,
    note_dir: &Path,
    rel_target: &str,
) -> Option<PathBuf> {
    let canonical_root = fs::canonicalize(source_root).ok()?;
    let rel_clean = rel_target.trim().trim_start_matches("./");
    let candidates = [note_dir.join(rel_clean), source_root.join(rel_clean)];

    for cand in candidates {
        if cand.is_file() {
            if let Ok(canon) = fs::canonicalize(&cand) {
                if canon.starts_with(&canonical_root) {
                    return Some(canon);
                }
            }
        }
    }
    None
}

pub fn import_obsidian_preview(vault: &Vault, source_dir: &Path) -> DomainResult<ImportPreview> {
    let parsed = scan_obsidian_vault(source_dir)?;
    let existing = list_entities(
        vault,
        EntityFilter {
            include_archived: true,
            limit: Some(1000),
            ..Default::default()
        },
    )?;

    let mut existing_by_identity: HashMap<String, (String, String)> = HashMap::new();
    let mut known_titles: HashSet<String> = HashSet::new();

    for e in &existing {
        known_titles.insert(e.title.to_ascii_lowercase());
        if let Some(id) = e.properties_json.get("source_identity").and_then(|v| v.as_str()) {
            let hash = e
                .properties_json
                .get("source_hash")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            existing_by_identity.insert(id.to_string(), (e.id.clone(), hash));
        }
    }

    for note in &parsed {
        known_titles.insert(note.title.to_ascii_lowercase());
        known_titles.insert(note.stem.to_ascii_lowercase());
    }

    let mut items = Vec::with_capacity(parsed.len());
    let mut unresolved_links = Vec::new();
    let mut attachment_count = 0usize;
    let mut conflict_count = 0usize;

    for note in &parsed {
        let (action, reason) = if let Some((_eid, prev_hash)) =
            existing_by_identity.get(&note.relative_path)
        {
            if prev_hash == &note.sha256 {
                ("unchanged".to_string(), None)
            } else {
                conflict_count += 1;
                (
                    "conflict".to_string(),
                    Some("Source file hash changed since previous import".to_string()),
                )
            }
        } else {
            ("create".to_string(), None)
        };

        for link in &note.wikilinks {
            let key = link
                .rsplit('/')
                .next()
                .unwrap_or(link)
                .trim_end_matches(".md")
                .to_ascii_lowercase();
            if !known_titles.contains(&key) {
                unresolved_links.push(format!("{} -> [[{}]]", note.relative_path, link));
            }
        }

        attachment_count += note.attachments.len();
        items.push(ImportPreviewItem {
            relative_path: note.relative_path.clone(),
            title: note.title.clone(),
            action,
            reason,
            wikilinks: note.wikilinks.clone(),
            attachments: note.attachments.clone(),
        });
    }

    Ok(ImportPreview {
        source_dir: source_dir.to_string_lossy().to_string(),
        items,
        unresolved_links,
        attachment_count,
        conflict_count,
    })
}

pub fn import_obsidian_commit(
    vault: &Vault,
    source_dir: &Path,
    actor: &Actor,
) -> DomainResult<ImportReport> {
    let parsed = scan_obsidian_vault(source_dir)?;
    let existing = list_entities(
        vault,
        EntityFilter {
            include_archived: true,
            limit: Some(1000),
            ..Default::default()
        },
    )?;

    let mut existing_by_identity: HashMap<String, (String, String)> = HashMap::new();
    let mut entity_by_title: HashMap<String, String> = HashMap::new();

    for e in &existing {
        entity_by_title
            .entry(e.title.to_ascii_lowercase())
            .or_insert_with(|| e.id.clone());
        if let Some(id) = e.properties_json.get("source_identity").and_then(|v| v.as_str()) {
            let hash = e
                .properties_json
                .get("source_hash")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            existing_by_identity.insert(id.to_string(), (e.id.clone(), hash));
        }
    }

    let mut created_notes: Vec<(String, &ParsedNote)> = Vec::new();
    let mut created_count = 0usize;
    let mut unchanged_count = 0usize;
    let mut conflict_count = 0usize;
    let mut attachments_imported = 0usize;
    let mut unresolved_links = Vec::new();

    for note in &parsed {
        if let Some((_eid, prev_hash)) = existing_by_identity.get(&note.relative_path) {
            if prev_hash == &note.sha256 {
                unchanged_count += 1;
            } else {
                conflict_count += 1;
            }
            continue;
        }

        let props = json!({
            "source_identity": note.relative_path,
            "source_hash": note.sha256,
            "tags": note.tags,
        });

        let created = create_entity(
            vault,
            CreateEntityInput {
                entity_type: note.entity_type,
                title: note.title.clone(),
                description: None,
                status: note
                    .status
                    .clone()
                    .or_else(|| Some("active".to_string())),
                priority: None,
                properties_json: Some(props),
                task_details: None,
                markdown: Some(note.body.clone()),
            },
            actor,
        )?;

        created_count += 1;
        entity_by_title
            .entry(note.title.to_ascii_lowercase())
            .or_insert_with(|| created.entity.id.clone());
        entity_by_title
            .entry(note.stem.to_ascii_lowercase())
            .or_insert_with(|| created.entity.id.clone());
        created_notes.push((created.entity.id.clone(), note));
    }

    // Resolve attachments & wikilinks for newly imported entities
    let mut relations_created = 0usize;
    for (src_id, note) in created_notes {
        for att_ref in &note.attachments {
            if let Some(file_path) = find_source_attachment(source_dir, &note.parent_dir, att_ref)
            {
                if add_attachment(vault, &src_id, &file_path, actor).is_ok() {
                    attachments_imported += 1;
                }
            } else {
                unresolved_links.push(format!(
                    "{} -> attachment:{}",
                    note.relative_path, att_ref
                ));
            }
        }

        for link in &note.wikilinks {
            let key = link
                .rsplit('/')
                .next()
                .unwrap_or(link)
                .trim_end_matches(".md")
                .to_ascii_lowercase();
            if let Some(target_id) = entity_by_title.get(&key) {
                if target_id != &src_id {
                    if create_relation(
                        vault,
                        CreateRelationInput {
                            source_id: src_id.clone(),
                            target_id: target_id.clone(),
                            rel_type: RelationType::RelatesTo,
                            properties_json: None,
                        },
                        actor,
                    )
                    .is_ok()
                    {
                        relations_created += 1;
                    }
                }
            } else {
                unresolved_links.push(format!("{} -> [[{}]]", note.relative_path, link));
            }
        }
    }

    Ok(ImportReport {
        created: created_count,
        unchanged: unchanged_count,
        conflicts: conflict_count,
        attachments_imported,
        relations_created,
        unresolved_links,
    })
}
