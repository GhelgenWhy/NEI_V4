# NEI v4 — Agent Protocol, CLI & MCP Stdio Guide

NEI v4 exposes a single Rust domain core (`crates/nei-core`) to both the desktop Tauri app and external AI agents via CLI and an MCP stdio server. External agents never receive raw SQL access or arbitrary filesystem write access.

---

## 1. CLI Usage (`nei-cli`)

All CLI commands require `--vault <path>` pointing to an existing NEI vault directory containing `nei.db`.

```sh
# Search entities and markdown notes
nei --vault "D:\NEI_Vault" entity search --query React --json

# Query global graph or focus subgraph
nei --vault "D:\NEI_Vault" graph query --root <uuid> --depth 2 --json

# List task availability (Ready / Blocked / Waiting / etc.)
nei --vault "D:\NEI_Vault" tasks available --json

# Get Today summary
nei --vault "D:\NEI_Vault" today --json

# Create a proposal from JSON operations file
nei --vault "D:\NEI_Vault" proposal create --file changes.json --actor "claude-agent" --source "audit-2026-12-12"

# Preview before/after diff and conflict checks
nei --vault "D:\NEI_Vault" proposal preview <proposal_id>

# Apply requires explicit --approve (or review & apply in the NEI desktop Proposals UI)
nei --vault "D:\NEI_Vault" proposal apply <proposal_id> --approve
```

### Proposal Operations File Format (`changes.json`)

```json
[
  {
    "operation_id": "audit-2026-12-12-op-1",
    "kind": "entity.update",
    "reason": "Update task title after daily review",
    "payload": {
      "id": "<entity-uuid>",
      "expected_revision": 2,
      "title": "Updated task title"
    }
  },
  {
    "operation_id": "audit-2026-12-12-op-2",
    "kind": "task.transition",
    "reason": "User confirmed completion in audit",
    "payload": {
      "id": "<task-uuid>",
      "expected_revision": 1,
      "status": "done"
    }
  }
]
```

Supported `kind` values: `entity.create`, `entity.update`, `entity.archive`, `task.transition`, `relation.create`, `relation.delete`.

Inside a single proposal, `relation.create` may reference an entity created earlier in the same proposal using `"$ref:<operation_id>"` in `source_id` or `target_id` (for example `"source_id": "$ref:create-proj", "target_id": "$ref:create-task-1"`), enabling atomic parent/child hierarchy creation.

---

## 2. MCP Stdio Server

NEI runs MCP over newline-delimited JSON-RPC 2.0 on `stdin`/`stdout` with zero open network ports:

```json
{
  "mcpServers": {
    "nei": {
      "command": "nei-cli",
      "args": ["--vault", "D:\\NEI_Vault", "mcp-stdio"]
    }
  }
}
```

### Exposed MCP Tools (Scoped)

- `nei_entity_search` — FTS5 search across titles, descriptions, and documents
- `nei_entity_get` — fetch single entity and task details by UUID
- `nei_graph_query` — global graph or bounded focus subgraph query
- `nei_tasks_available` — task availability (`ready`, `blocked`, `waiting`, etc.)
- `nei_today_summary` — Today execution view
- `nei_proposal_create` — stage a proposal (`pending`) for human review
- `nei_proposal_preview` — inspect before/after diff and revision conflicts
- `nei_proposal_list` — list proposals

Destructive apply/delete/SQL operations are intentionally **not** exposed over MCP.

---

## 3. Daily Audit Ingest Prompt Template

Use the following instruction template when handing an unstructured daily log or audit to an external agent:

```text
You are assisting with a local NEI v4 vault via MCP tools.
Follow these rules strictly:
1. Never assume the entire vault. Start with `nei_today_summary` and targeted `nei_entity_search` / `nei_graph_query` calls for entities mentioned in the audit.
2. Match existing objects by stable UUID. If multiple candidates match, list candidates and ask instead of merging automatically.
3. Preserve uncertainty: a planned task is NOT done; missing evidence is NOT failure; keep unknown statuses as unknown or `inbox`. Do not turn psychological interpretations into facts.
4. For every update, archive, or task transition, include the exact current `revision` as `expected_revision` and a unique deterministic `operation_id`.
5. Stage changes exclusively via `nei_proposal_create` with a `source_ref` identifying this audit and concise `reason` fields. Then call `nei_proposal_preview` and summarize the diff for user approval.
```
