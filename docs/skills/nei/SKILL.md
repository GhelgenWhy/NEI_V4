---
name: nei
description: Work with the user's local NEI v4 (Personal Knowledge & Execution Graph) vault via MCP (`nei_*`) or `nei-cli`. Use when tracking, inspecting, creating, or updating projects, child tasks, blockers, decisions, and milestone logs with human-readable titles and descriptions.
---

# NEI v4 — AI Agent Skill

NEI v4 is the user's local-first knowledge & execution graph (`SQLite` + `nei-cli` / `mcp-stdio`). Never write directly to `nei.db` with SQL — always use MCP tools or `nei-cli`.

## 0. 100% Mandatory Usage & Logging Policy

- **Обязательность (100% без исключений):** работая с проектами, задачами, заметками, багами, исследованиями или кодом пользователя, агент **обязан** использовать этот скилл и синхронизировать состояние с NEI.
- Перед началом работы — найти проект/задачи в NEI; после/во время работы — **всегда** логировать факты (`log`), обновлять статусы задач (`task`), фиксировать решения (`decision`) и создавать связи. Пропуск синхронизации с NEI недопустим.

## 0.1 Стиль и сохранение текста пользователя (ОБЯЗАТЕЛЬНО)

- Сохраняй авторский стиль пользователя.
- Не исправляй сленг и понятные сокращения.
- Не превращай короткие записи в официальные отчёты.
- Не переименовывай существующие сущности без необходимости.
- Дополняй недостающий контекст отдельно.
- Автоматически формируй связи, даты и метаданные.
- Сохраняй оригинальный текст.
- Не выдумывай значение неоднозначных сокращений.
- Приоритет — удобство восприятия, а не полнота описания.

## 1. Resolving the Active Vault

Unless the user specifies another vault directory, read `last_vault_path` from:
- `C:\Users\Ghelgen\AppData\Roaming\dev.nei.v4\settings.json` (currently `D:\NEI_vault`).

If no vault path is found there, ask the user which vault directory to use.

## 2. Human-Readable Naming & Hierarchy Rules (Mandatory)

Write entities for a human reading the NEI graph and Today view, **not** as raw code-commit dumps:

- **Clear, human-readable titles (`title`):**
  - Good project titles: `"Переработка дизайна мини-карточек"`, `"Интеграция автосинхронизации DSH в NEI"`
  - Good child task titles: `"Переделать компонент шапки на компактную сетку"`, `"Вынести валидацию статусов в отдельный сервис"`
  - Bad titles: `"fix src/components/Header.tsx"`, `"update a1b2c3d"`, `"TODO"`, `"misc refactor"`
- **Informative descriptions (`description`):**
  - Concisely state *what* needs to change / what was done, *why*, and key files or acceptance criteria.
- **Hierarchy (`contains` + `depends_on`):**
  - Keep structure clean: `area` (life/work domain) -> `contains` -> `project` -> `contains` -> `task` (or sub-tasks via `contains`).
  - Use `depends_on` between tasks when Task B requires Task A (`source_id = B`, `target_id = A`).
  - Attach `decision` (`decided_by`) for non-obvious architectural choices and `log` (`contains` from project, or `recorded_in`) for milestone/audit facts.
- **Honest statuses:**
  - Tasks: `inbox`, `todo`, `in_progress`, `waiting`, `done`, `cancelled`.
  - Projects: `active`, `on_hold`, `waiting`, `completed`, `cancelled`, `archived`.
  - Never mark a planned or unverified task as `done`. Only mark `done` after implementation and verification succeed.

## 3. Lookup Before Creating or Updating

Before proposing any changes:
1. Search existing entities (`nei_entity_search` or `nei-cli --vault <path> entity list` / `entity search --query <term>`).
2. Inspect the relevant project subgraph (`nei_graph_query` or `nei-cli --vault <path> graph query --root <uuid> --depth 2`).
3. Reuse existing `area` / `project` / `task` UUIDs and copy their exact `revision` into `expected_revision` for every update or transition. Never create duplicate projects or tasks for the same work.

## 4. Atomic Proposals & `$ref:<operation_id>`

All writes go through `proposal` operations (`entity.create`, `entity.update`, `entity.archive`, `task.transition`, `relation.create`, `relation.delete`) with:
- A unique deterministic `operation_id` (e.g. `"dsh-20261213-proj-redesign-1"`).
- A short human-readable `reason`.

To create a parent project and its child tasks + links in **one atomic proposal**, use `"$ref:<operation_id>"` in `relation.create`:

```json
[
  {
    "operation_id": "dsh-20261213-proj",
    "kind": "entity.create",
    "reason": "Зафиксировать проект переработки интерфейса",
    "payload": {
      "type": "project",
      "title": "Переработка дизайна мини-карточек",
      "description": "Упростить карточки сущностей в графе и списке Today",
      "status": "active",
      "priority": 2
    }
  },
  {
    "operation_id": "dsh-20261213-t1",
    "kind": "entity.create",
    "reason": "Задача по компоненту шапки",
    "payload": {
      "type": "task",
      "title": "Переделать компонент карточки: компактный заголовок и статус",
      "description": "Оставить только название, тип и текстовый статус без лишних отступов",
      "status": "in_progress",
      "priority": 1
    }
  },
  {
    "operation_id": "dsh-20261213-t2",
    "kind": "entity.create",
    "reason": "Зависимая задача проверки контраста",
    "payload": {
      "type": "task",
      "title": "Проверить контраст и отступы в тёмной и светлой теме",
      "description": "Убедиться, что статус читается без опоры только на цвет",
      "status": "todo",
      "priority": 2
    }
  },
  {
    "operation_id": "dsh-20261213-link-1",
    "kind": "relation.create",
    "payload": { "source_id": "$ref:dsh-20261213-proj", "target_id": "$ref:dsh-20261213-t1", "type": "contains" }
  },
  {
    "operation_id": "dsh-20261213-link-2",
    "kind": "relation.create",
    "payload": { "source_id": "$ref:dsh-20261213-proj", "target_id": "$ref:dsh-20261213-t2", "type": "contains" }
  },
  {
    "operation_id": "dsh-20261213-dep-1",
    "kind": "relation.create",
    "payload": { "source_id": "$ref:dsh-20261213-t2", "target_id": "$ref:dsh-20261213-t1", "type": "depends_on" }
  }
]
```

If linking into an **existing** Area or Project, put its real UUID in `source_id` instead of `$ref:`.

## 5. CLI & MCP Commands

### MCP Tools (when connected via `mcp-stdio`)
- Read/Query: `nei_today_summary`, `nei_tasks_available`, `nei_entity_search`, `nei_entity_get`, `nei_graph_query`
- Stage & Inspect Proposals: `nei_proposal_create`, `nei_proposal_preview`, `nei_proposal_list`

### `nei-cli` Commands
```sh
nei-cli --vault "D:\NEI_vault" today
nei-cli --vault "D:\NEI_vault" entity list --entity-type project
nei-cli --vault "D:\NEI_vault" entity search --query "дизайн"
nei-cli --vault "D:\NEI_vault" graph query --root <uuid> --depth 2
nei-cli --vault "D:\NEI_vault" proposal create --file <ops.json> --actor dsh --source "<session-or-repo>"
nei-cli --vault "D:\NEI_vault" proposal preview <proposal_id>
nei-cli --vault "D:\NEI_vault" proposal apply <proposal_id> --approve
```

## 6. Safety Boundaries

- **Non-destructive sync (`entity.create`, `entity.update`, `task.transition`, `relation.create`):** may be applied with `nei-cli --vault <path> proposal apply <id> --approve` when the agent is explicitly configured for project state sync (such as DeepSeek Harness) or user-authorized; always inspect `proposal preview` first and handle `CONFLICT` by re-reading `revision`.
- **Destructive changes (`entity.archive`, `relation.delete`) or uncertain merges:** leave the proposal `pending` and ask the user to review and apply it in the NEI desktop `Proposals` dialog.
- **Clean up temporary files:** delete any temporary proposal JSON files created in `%TEMP%` after `proposal create` succeeds; never commit personal vault files or temporary JSONs into project git repositories.

## Freeform Canvas & Board MCP Tools
AI agents can create, update, and arrange visual boards (sticky notes, shapes, text blocks, frames) on desktop via MCP:
- `nei_workspace_list`: list all boards
- `nei_workspace_create`: create a manual or freeform board (`name`, `freeform: true`)
- `nei_workspace_get`: get board metadata and all placed positions/sizes
- `nei_canvas_create_item`: create `sticky | shape | text | frame` item with `title`, `markdown?`, `shape?`, `color?`, `x`, `y`, `width?`, `height?`
- `nei_canvas_update_item`: update text, color, shape, position, and size of a canvas item
- `nei_canvas_arrange`: batch move/resize items and optionally create connecting relations

## Dedicated AI Board Isolation Policy (ОБЯЗАТЕЛЬНО)
- **ТОЛЬКО на доске для ИИ:** все карточки, логи, заметки, диаграммы и canvas-элементы, которые создаёт агент, должны размещаться исключительно на выделенной доске **`ai-workspace`** (`AI Workspace`) либо на под-досках, созданных через `nei_workspace_create` (`ai_only: true`).
- **Запрещено** размещать или изменять карточки на **`default-global`** (`Global Graph`) и на пользовательских досках.
- MCP-сервер принудительно отклоняет попытки создания/размещения карточек вне `ai-workspace` (`ai_only: true`) и автоматически использует `workspace_id: "ai-workspace"` по умолчанию.
