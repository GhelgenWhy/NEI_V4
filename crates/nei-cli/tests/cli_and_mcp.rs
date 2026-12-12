use std::fs;
use std::io::Write;
use std::process::{Command, Stdio};

use nei_core::service::entity;
use nei_core::{Actor, CreateEntityInput, EntityType, Vault};
use serde_json::{json, Value};
use tempfile::TempDir;

#[test]
fn cli_and_mcp_stdio_work_over_shared_core() {
    let dir = TempDir::new().unwrap();
    let vault = Vault::open_or_create(dir.path()).unwrap();
    let actor = Actor::user();

    let proj = entity::create_entity(
        &vault,
        CreateEntityInput {
            entity_type: EntityType::Project,
            title: "CLI Integration Project".to_string(),
            description: Some("Testing CLI and MCP".to_string()),
            status: None,
            priority: Some(1),
            properties_json: None,
            task_details: None,
            markdown: None,
        },
        &actor,
    )
    .unwrap();

    let bin = env!("CARGO_BIN_EXE_nei-cli");

    // 1. CLI entity search
    let search_out = Command::new(bin)
        .args([
            "--vault",
            dir.path().to_str().unwrap(),
            "entity",
            "search",
            "--query",
            "Integration",
        ])
        .output()
        .unwrap();
    assert!(
        search_out.status.success(),
        "stdout: {}, stderr: {}",
        String::from_utf8_lossy(&search_out.stdout),
        String::from_utf8_lossy(&search_out.stderr)
    );
    let search_json: Value = serde_json::from_slice(&search_out.stdout).unwrap();
    assert_eq!(search_json["total"], 1);

    // 2. CLI graph query
    let graph_out = Command::new(bin)
        .args([
            "--vault",
            dir.path().to_str().unwrap(),
            "graph",
            "query",
            "--root",
            &proj.entity.id,
        ])
        .output()
        .unwrap();
    assert!(graph_out.status.success());
    let graph_json: Value = serde_json::from_slice(&graph_out.stdout).unwrap();
    assert_eq!(graph_json["nodes"][0]["entity"]["id"], proj.entity.id);

    // 3. CLI proposal create + preview + apply guard without --approve
    let ops_file = dir.path().join("ops.json");
    fs::write(
        &ops_file,
        serde_json::to_string(&json!([
            {
                "operation_id": "cli-op-1",
                "kind": "entity.update",
                "reason": "Rename via CLI",
                "payload": {
                    "id": proj.entity.id,
                    "expected_revision": proj.entity.revision,
                    "title": "CLI Updated Project"
                }
            }
        ]))
        .unwrap(),
    )
    .unwrap();

    let create_out = Command::new(bin)
        .args([
            "--vault",
            dir.path().to_str().unwrap(),
            "proposal",
            "create",
            "--file",
            ops_file.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(create_out.status.success());
    let prop_json: Value = serde_json::from_slice(&create_out.stdout).unwrap();
    let prop_id = prop_json["id"].as_str().unwrap();

    let unapproved = Command::new(bin)
        .args([
            "--vault",
            dir.path().to_str().unwrap(),
            "proposal",
            "apply",
            prop_id,
        ])
        .output()
        .unwrap();
    assert!(!unapproved.status.success());
    let err_stderr = String::from_utf8_lossy(&unapproved.stderr);
    assert!(err_stderr.contains("FORBIDDEN"));

    // 4. MCP stdio handshake + tools/list + nei_entity_search
    let mut child = Command::new(bin)
        .args(["--vault", dir.path().to_str().unwrap(), "mcp-stdio"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();

    {
        let stdin = child.stdin.as_mut().unwrap();
        writeln!(
            stdin,
            "{}",
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {} })
        )
        .unwrap();
        writeln!(
            stdin,
            "{}",
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
        )
        .unwrap();
        writeln!(
            stdin,
            "{}",
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })
        )
        .unwrap();
        writeln!(
            stdin,
            "{}",
            json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "nei_entity_search",
                    "arguments": { "query": "Integration" }
                }
            })
        )
        .unwrap();
    }

    let mcp_out = child.wait_with_output().unwrap();
    assert!(mcp_out.status.success());
    let stdout_str = String::from_utf8_lossy(&mcp_out.stdout);
    let lines: Vec<&str> = stdout_str.lines().collect();
    assert_eq!(lines.len(), 3); // notification emits no response

    let r1: Value = serde_json::from_str(lines[0]).unwrap();
    assert_eq!(r1["result"]["serverInfo"]["name"], "nei-mcp");

    let r2: Value = serde_json::from_str(lines[1]).unwrap();
    let tools = r2["result"]["tools"].as_array().unwrap();
    assert!(tools.iter().any(|t| t["name"] == "nei_proposal_create"));
    assert!(!tools.iter().any(|t| t["name"] == "nei_proposal_apply"));

    let r3: Value = serde_json::from_str(lines[2]).unwrap();
    let text = r3["result"]["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("CLI Integration Project"));
}
