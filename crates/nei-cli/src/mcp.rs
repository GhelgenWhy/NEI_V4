use std::io::{BufRead, Write};

use chrono::Utc;
use nei_core::service::{entity, graph, proposal, search, task_engine, today};
use nei_core::{
    EntityFilter, EntityType, GraphQueryInput, ProposalOperation, SearchInput, Vault,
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
        }
    ])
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
                }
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
