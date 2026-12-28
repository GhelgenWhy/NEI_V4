use std::io::{BufRead, Write};

use chrono::Utc;
use nei_core::service::{document, entity, graph, proposal, relation, search, task_engine, today, workspace};
use nei_core::{
    Actor, CanvasPositionInput, CreateEntityInput, CreateRelationInput, CreateWorkspaceInput,
    EntityFilter, EntityType, GraphQueryInput, ProposalOperation, RelationType, SearchInput,
    UpdateEntityInput, Vault,
};
use serde_json::{json, Value};

fn tool_definitions() -> Value {
    json!([
        {
            "name": "nei_entity_search",
            "description": "Search entities and markdown notes via SQLite FTS5.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer" }
                },
                "required": ["query"]
            }
        },
        {
            "name": "nei_entity_get",
            "description": "Fetch a single entity and task details by UUID.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" }
                },
                "required": ["id"]
            }
        },
        {
            "name": "nei_graph_query",
            "description": "Query global graph or focus subgraph from a root entity.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "root_id": { "type": "string" },
                    "depth": { "type": "integer" },
                    "limit": { "type": "integer" }
                }
            }
        },
        {
            "name": "nei_tasks_available",
            "description": "List non-archived tasks with computed Ready/Blocked/Waiting availability.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": { "type": "integer" }
                }
            }
        },
        {
            "name": "nei_today_summary",
            "description": "Get Today execution summary (focus, ready, overdue, waiting, blocked, inbox).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "local_date": { "type": "string" }
                }
            }
        },
        {
            "name": "nei_proposal_create",
            "description": "Create a pending change proposal for user review (does not apply mutations directly).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "actor_id": { "type": "string" },
                    "source_ref": { "type": "string" },
                    "operations": { "type": "array" }
                },
                "required": ["actor_id", "operations"]
            }
        },
        {
            "name": "nei_proposal_preview",
            "description": "Preview before/after diff and revision conflicts for a proposal.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "proposal_id": { "type": "string" }
                },
                "required": ["proposal_id"]
            }
        },
        {
            "name": "nei_proposal_list",
            "description": "List proposals optionally filtered by status.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string" }
                }
            }
        },
        {
            "name": "nei_workspace_list",
            "description": "List all graph/freeform boards (workspaces).",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "nei_workspace_create",
            "description": "Create a new manual or freeform planning board.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "freeform": { "type": "boolean" }
                },
                "required": ["name"]
            }
        },
        {
            "name": "nei_workspace_get",
            "description": "Fetch board metadata and all placed node positions/sizes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "workspace_id": { "type": "string" }
                },
                "required": ["workspace_id"]
            }
        },
        {
            "name": "nei_canvas_create_item",
            "description": "Create a visual canvas item (sticky, shape, text, or frame) on the dedicated AI board ('ai-workspace' by default; user/global boards are forbidden).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "workspace_id": { "type": "string", "description": "Defaults to 'ai-workspace'. Only AI-scoped boards (ai_only: true) are permitted." },
                    "kind": { "type": "string", "enum": ["sticky", "shape", "text", "frame"] },
                    "title": { "type": "string" },
                    "markdown": { "type": "string" },
                    "shape": { "type": "string", "enum": ["rect", "rounded", "ellipse", "diamond"] },
                    "color": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "width": { "type": "number" },
                    "height": { "type": "number" },
                    "pinned": { "type": "boolean" }
                },
                "required": ["kind", "title", "x", "y"]
            }
        },
        {
            "name": "nei_canvas_update_item",
            "description": "Update an existing canvas item's text, color, shape, and/or position and size.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "entity_id": { "type": "string" },
                    "workspace_id": { "type": "string" },
                    "title": { "type": "string" },
                    "markdown": { "type": "string" },
                    "shape": { "type": "string" },
                    "color": { "type": "string" },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "width": { "type": "number" },
                    "height": { "type": "number" },
                    "pinned": { "type": "boolean" }
                },
                "required": ["entity_id"]
            }
        },
        {
            "name": "nei_canvas_arrange",
            "description": "Batch place/move/resize items on the dedicated AI board ('ai-workspace' by default; user/global boards are forbidden) and optionally create connecting relations.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "workspace_id": { "type": "string", "description": "Defaults to 'ai-workspace'. Only AI-scoped boards (ai_only: true) are permitted." },
                    "items": { "type": "array" },
                    "relations": { "type": "array" }
                },
                "required": ["items"]
            }
        }
    ])
}

fn validate_ai_workspace(vault: &Vault, requested_id: Option<&str>) -> Result<String, String> {
    workspace::ensure_ai_workspace(vault).map_err(|e| e.to_string())?;
    let target = requested_id.map(str::trim).filter(|s| !s.is_empty());
    match target {
        None | Some(workspace::AI_WORKSPACE_ID) => Ok(workspace::AI_WORKSPACE_ID.to_string()),
        Some(ws_id) => {
            let ws = workspace::get_workspace(vault, ws_id).map_err(|e| e.to_string())?;
            if ws.workspace.query_json.get("ai_only") == Some(&Value::Bool(true)) {
                Ok(ws_id.to_string())
            } else {
                Err(format!(
                    "Forbidden: AI agents may only create or arrange cards on the dedicated AI board ('{}') or AI-scoped boards (ai_only: true). Board '{ws_id}' is not an AI board.",
                    workspace::AI_WORKSPACE_ID
                ))
            }
        }
    }
}

fn call_tool(vault: &Vault, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "nei_entity_search" => {
            let query = args
                .get("query")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .map(|n| n as u32);
            let res = search::search_vault(
                vault,
                SearchInput {
                    query,
                    limit,
                    ..Default::default()
                },
            )
            .map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_entity_get" => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'id'".to_string())?;
            let ent = entity::get_entity(vault, id).map_err(|e| e.to_string())?;
            serde_json::to_value(ent).map_err(|e| e.to_string())
        }
        "nei_graph_query" => {
            let root_id = args
                .get("root_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let depth = args.get("depth").and_then(|v| v.as_u64()).map(|n| n as u32);
            let limit = args.get("limit").and_then(|v| v.as_u64()).map(|n| n as u32);
            let entity_types = args
                .get("entity_types")
                .and_then(|v| serde_json::from_value::<Vec<EntityType>>(v.clone()).ok());
            let res = graph::query_graph(
                vault,
                GraphQueryInput {
                    root_id,
                    depth,
                    limit,
                    entity_types,
                    ..Default::default()
                },
                Utc::now(),
            )
            .map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_tasks_available" => {
            let limit = args.get("limit").and_then(|v| v.as_u64()).map(|n| n as u32);
            let res = task_engine::list_available_tasks(
                vault,
                EntityFilter {
                    limit,
                    ..Default::default()
                },
                Utc::now(),
            )
            .map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_today_summary" => {
            let local_date = args.get("local_date").and_then(|v| v.as_str());
            let res = today::get_today_summary(vault, Utc::now(), local_date)
                .map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_proposal_create" => {
            let actor_id = args
                .get("actor_id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'actor_id'".to_string())?;
            let source_ref = args.get("source_ref").and_then(|v| v.as_str());
            let ops_val = args
                .get("operations")
                .cloned()
                .ok_or_else(|| "missing 'operations'".to_string())?;
            let ops: Vec<ProposalOperation> =
                serde_json::from_value(ops_val).map_err(|e| e.to_string())?;
            let res = proposal::create_proposal(vault, actor_id, source_ref, ops)
                .map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_proposal_preview" => {
            let pid = args
                .get("proposal_id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'proposal_id'".to_string())?;
            let res = proposal::preview_proposal(vault, pid).map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_proposal_list" => {
            let st = args.get("status").and_then(|v| v.as_str());
            let res = proposal::list_proposals(vault, st).map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_workspace_list" => {
            let res = workspace::list_workspaces(vault).map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_workspace_create" => {
            let name = args
                .get("name")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'name'".to_string())?
                .to_string();
            let res = workspace::create_workspace(
                vault,
                CreateWorkspaceInput {
                    name,
                    mode: "manual".to_string(),
                    root_entity_id: None,
                    query_json: Some(json!({ "freeform": true, "ai_only": true })),
                    viewport_json: None,
                },
                &Actor { actor_type: "agent".to_string(), actor_id: "nei-mcp".to_string() },
            )
            .map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_workspace_get" => {
            let ws_id = args
                .get("workspace_id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'workspace_id'".to_string())?;
            let res = workspace::get_workspace(vault, ws_id).map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "nei_canvas_create_item" => {
            let ws_id = validate_ai_workspace(
                vault,
                args.get("workspace_id").and_then(|v| v.as_str()),
            )?;
            let kind = args
                .get("kind")
                .and_then(|v| v.as_str())
                .unwrap_or("sticky");
            if !matches!(kind, "sticky" | "shape" | "text" | "frame") {
                return Err(format!("invalid canvas kind '{kind}'"));
            }
            let title = args
                .get("title")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'title'".to_string())?
                .to_string();
            let markdown = args.get("markdown").and_then(|v| v.as_str()).map(|s| s.to_string());
            let x = args.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let y = args.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
            let default_w = match kind {
                "frame" => 420.0,
                "sticky" => 250.0,
                "shape" => 180.0,
                _ => 200.0,
            };
            let default_h = match kind {
                "frame" => 280.0,
                "sticky" => 170.0,
                "shape" => 110.0,
                _ => 56.0,
            };
            let width = args.get("width").and_then(|v| v.as_f64()).or(Some(default_w));
            let height = args.get("height").and_then(|v| v.as_f64()).or(Some(default_h));
            let pinned = args.get("pinned").and_then(|v| v.as_bool()).unwrap_or(false);

            let mut props = serde_json::Map::new();
            props.insert("canvas_kind".to_string(), json!(kind));
            if kind == "sticky" {
                props.insert("quick_note".to_string(), json!(true));
            }
            if let Some(shape) = args.get("shape").and_then(|v| v.as_str()) {
                props.insert("canvas_shape".to_string(), json!(shape));
            } else if kind == "shape" {
                props.insert("canvas_shape".to_string(), json!("rounded"));
            }
            if let Some(color) = args.get("color").and_then(|v| v.as_str()) {
                props.insert("canvas_color".to_string(), json!(color));
            } else {
                let default_color = match kind {
                    "sticky" => "#F5C451",
                    "shape" => "#6AA6E8",
                    "frame" => "#6E7681",
                    _ => "#E5E7EB",
                };
                props.insert("canvas_color".to_string(), json!(default_color));
            }

            let actor = Actor { actor_type: "agent".to_string(), actor_id: "nei-mcp".to_string() };
            let created = entity::create_entity(
                vault,
                CreateEntityInput {
                    entity_type: EntityType::Note,
                    title,
                    description: None,
                    status: Some("active".to_string()),
                    priority: None,
                    properties_json: Some(Value::Object(props)),
                    task_details: None,
                    markdown,
                },
                &actor,
            )
            .map_err(|e| e.to_string())?;

            let positions = workspace::save_canvas_positions(
                vault,
                &ws_id,
                vec![CanvasPositionInput {
                    entity_id: created.entity.id.clone(),
                    x,
                    y,
                    width,
                    height,
                    pinned,
                }],
                &actor,
            )
            .map_err(|e| e.to_string())?;

            Ok(json!({ "entity": created.entity, "position": positions.first() }))
        }
        "nei_canvas_update_item" => {
            let entity_id = args
                .get("entity_id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "missing 'entity_id'".to_string())?;
            let actor = Actor { actor_type: "agent".to_string(), actor_id: "nei-mcp".to_string() };
            let current = entity::get_entity(vault, entity_id).map_err(|e| e.to_string())?;
            let mut props = match current.entity.properties_json.clone() {
                Value::Object(m) => m,
                _ => serde_json::Map::new(),
            };
            let mut props_changed = false;
            if let Some(color) = args.get("color").and_then(|v| v.as_str()) {
                props.insert("canvas_color".to_string(), json!(color));
                props_changed = true;
            }
            if let Some(shape) = args.get("shape").and_then(|v| v.as_str()) {
                props.insert("canvas_shape".to_string(), json!(shape));
                props_changed = true;
            }
            let title = args.get("title").and_then(|v| v.as_str()).map(|s| s.to_string());
            let updated_entity = if title.is_some() || props_changed {
                entity::update_entity(
                    vault,
                    entity_id,
                    UpdateEntityInput {
                        entity_type: None,
                        title,
                        description: None,
                        status: None,
                        priority: None,
                        properties_json: if props_changed { Some(Value::Object(props)) } else { None },
                        task_details: None,
                    },
                    current.entity.revision,
                    &actor,
                )
                .map_err(|e| e.to_string())?
            } else {
                current
            };
            if let Some(md) = args.get("markdown").and_then(|v| v.as_str()) {
                let doc = document::get_document(vault, entity_id).map_err(|e| e.to_string())?;
                document::save_document(vault, entity_id, md.to_string(), doc.revision, &actor)
                    .map_err(|e| e.to_string())?;
            }
            let mut saved_pos = Value::Null;
            if let Some(raw_ws_id) = args.get("workspace_id").and_then(|v| v.as_str()) {
                let ws_id = validate_ai_workspace(vault, Some(raw_ws_id))?;
                let ws = workspace::get_workspace(vault, &ws_id).map_err(|e| e.to_string())?;
                let existing = ws.positions.iter().find(|p| p.entity_id == entity_id);
                let pos = CanvasPositionInput {
                    entity_id: entity_id.to_string(),
                    x: args.get("x").and_then(|v| v.as_f64()).unwrap_or_else(|| existing.map(|p| p.x).unwrap_or(0.0)),
                    y: args.get("y").and_then(|v| v.as_f64()).unwrap_or_else(|| existing.map(|p| p.y).unwrap_or(0.0)),
                    width: args.get("width").and_then(|v| v.as_f64()).or_else(|| existing.and_then(|p| p.width)),
                    height: args.get("height").and_then(|v| v.as_f64()).or_else(|| existing.and_then(|p| p.height)),
                    pinned: args.get("pinned").and_then(|v| v.as_bool()).unwrap_or_else(|| existing.map(|p| p.pinned).unwrap_or(false)),
                };
                let res = workspace::save_canvas_positions(vault, &ws_id, vec![pos], &actor)
                    .map_err(|e| e.to_string())?;
                saved_pos = serde_json::to_value(res.first()).unwrap_or(Value::Null);
            }
            Ok(json!({ "entity": updated_entity.entity, "position": saved_pos }))
        }
        "nei_canvas_arrange" => {
            let ws_id = validate_ai_workspace(
                vault,
                args.get("workspace_id").and_then(|v| v.as_str()),
            )?;
            let raw_items = args
                .get("items")
                .cloned()
                .ok_or_else(|| "missing 'items'".to_string())?;
            let items: Vec<CanvasPositionInput> =
                serde_json::from_value(raw_items).map_err(|e| format!("invalid items: {e}"))?;
            let actor = Actor { actor_type: "agent".to_string(), actor_id: "nei-mcp".to_string() };
            let saved = workspace::save_canvas_positions(vault, &ws_id, items, &actor)
                .map_err(|e| e.to_string())?;
            let mut created_rels = Vec::new();
            if let Some(arr) = args.get("relations").and_then(|v| v.as_array()) {
                for r in arr {
                    let src = r.get("source_id").and_then(|v| v.as_str()).unwrap_or("");
                    let dst = r.get("target_id").and_then(|v| v.as_str()).unwrap_or("");
                    let rt_str = r.get("type").and_then(|v| v.as_str()).unwrap_or("relates_to");
                    if !src.is_empty() && !dst.is_empty() {
                        if let Ok(rt) = RelationType::parse(rt_str) {
                            if let Ok(rel) = relation::create_relation(
                                vault,
                                CreateRelationInput {
                                    source_id: src.to_string(),
                                    target_id: dst.to_string(),
                                    rel_type: rt,
                                    properties_json: None,
                                },
                                &actor,
                            ) {
                                created_rels.push(rel);
                            }
                        }
                    }
                }
            }
            Ok(json!({ "positions": saved, "relations_created": created_rels.len() }))
        }
        other => Err(format!("unknown or forbidden MCP tool '{other}'")),
    }
}

pub fn handle_mcp_line(vault: &Vault, line: &str) -> Option<Value> {
    let req: Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(e) => {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": format!("parse error: {e}") }
            }));
        }
    };

    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");

    // JSON-RPC notifications have no id and expect no response.
    let Some(req_id) = id else {
        return None;
    };

    let response = match method {
        "initialize" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": {
                    "name": "nei-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                },
                "instructions": "All AI-created cards, logs, diagrams, and canvas items MUST be placed exclusively on the dedicated AI board (workspace_id: 'ai-workspace', 'AI Workspace') or AI-scoped boards created via nei_workspace_create (ai_only: true). Never place or clutter cards on 'default-global' (Global Graph) or user-owned boards."
            }
        }),
        "ping" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {}
        }),
        "tools/list" => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": tool_definitions()
            }
        }),
        "tools/call" => {
            let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            match call_tool(vault, tool_name, &args) {
                Ok(val) => json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [
                            { "type": "text", "text": serde_json::to_string_pretty(&val).unwrap_or_default() }
                        ]
                    }
                }),
                Err(msg) => json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": true,
                        "content": [
                            { "type": "text", "text": msg }
                        ]
                    }
                }),
            }
        }
        other => json!({
            "jsonrpc": "2.0",
            "id": req_id,
            "error": { "code": -32601, "message": format!("method not found: {other}") }
        }),
    };

    Some(response)
}

pub fn run_mcp_stdio<R: BufRead, W: Write>(
    vault: &Vault,
    reader: R,
    mut writer: W,
) -> std::io::Result<()> {
    for line_res in reader.lines() {
        let line = line_res?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(resp) = handle_mcp_line(vault, trimmed) {
            let out = serde_json::to_string(&resp).unwrap_or_else(|_| "{}".to_string());
            writeln!(writer, "{out}")?;
            writer.flush()?;
        }
    }
    Ok(())
}
