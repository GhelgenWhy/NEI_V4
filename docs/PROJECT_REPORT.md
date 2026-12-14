# NEI v4 — Итоговый отчёт по проекту и пользовательским доработкам

> **NEI v4 (Personal Knowledge & Execution Graph)** — local-first десктопная и агентная система управления знаниями, проектами, задачами, решениями, навыками и событиями с графовым рабочим пространством на базе Tauri 2 + Rust + SQLite + React/TypeScript.

---

## 1. Архитектура и технологический стек

- **Desktop-оболочка:** Tauri 2 (`src-tauri`), первая целевая платформа — Windows 11, системный WebView2, без Electron.
- **Backend / Ядро (`crates/nei-core`):** Rust, `rusqlite` с SQLite (включаются foreign keys на каждом соединении, WAL, busy timeout, FTS5, версионированные миграции).
- **CLI и MCP (`crates/nei-cli`):** локальный CLI (`nei-cli`) и MCP-сервер через stdio (`nei-cli mcp-stdio`), работающие через общие доменные сервисы `nei-core` (внешние агенты не имеют прямого SQL-доступа).
- **Frontend (`src/`):** React 18, TypeScript strict, Vite, `@xyflow/react` (React Flow), Zustand для UI-состояния и персистентных клиентских настроек/фильтров, ELK.js (`elkjs`) для команды Auto Layout, CodeMirror 6 + DOMPurify (`ADD_ATTR: ["data-wikilink"]`) для безопасного редактирования и предпросмотра Markdown.
- **Хранение данных:** Единый источник истины — SQLite (`entities`, `relations`, `task_details`, `documents`, `attachments`, `workspaces`, `canvas_positions`, `change_sets`, `change_log`, `proposals`, `settings`, `metric_values`, `recurrences`, `habit_occurrences`). Все мутации проходят транзакционно через доменные сервисы с аудитом (`change_sets` / `change_log`).

---

## 2. Базовая модель данных

- **15 типов сущностей:** `area`, `goal`, `project`, `task`, `skill`, `knowledge`, `note`, `resource`, `event`, `log`, `decision`, `person`, `habit`, `metric`, `constraint`.
- **10 типов связей:** `contains`, `contributes_to`, `depends_on`, `relates_to`, `requires`, `uses`, `evidence_for`, `recorded_in`, `decided_by`, `constrained_by`.
- **Инварианты связей и доступности:** транзакционная проверка отсутствия циклов для `contains` и `depends_on`; расчёт готовности задач (`ready` / `blocked`) и детерминированного следующего действия проекта без фальшивых RPG-механик, XP или уровней персонажа.

---

## 3. Базовые этапы реализации (Stages 0–7)

| Этап | Коммиты | Реализованный функционал |
|---|---|---|
| **Stage 0** | `3715094` | Инициализация репозитория (`https://github.com/GhelgenWhy/NEI_V4.git`), базовая документация (`ARCHITECTURE.md`, `DOMAIN_MODEL.md`, `UI_SPEC.md`, `IMPLEMENTATION_STATUS.md`), каркас Tauri 2 + React + Rust workspace. |
| **Stage 1** | `0308daf` | Ядро SQLite-данных (`nei-core`), версионированные миграции, FTS5, транзакционная проверка циклов, машина состояний и доступности задач, оптимистическая блокировка по `revision`, резервные копии. |
| **Stage 2** | `5d98dc2` | Графовое рабочее пространство (`GraphWorkspace`) на React Flow, несколько досок с независимыми координатами (`canvas_positions`), ELK Auto Layout с сохранением `pinned` позиций и Live Inspector. |
| **Stage 3** | `24670ae` | Командный центр (`Today` → переименован в `Tasks`), обзор проектов (`Projects`), `Inbox`, `Archive`, быстрый захват объектов (`Ctrl+N`). |
| **Stage 4** | `2b59faf` | Редактор заметок на CodeMirror 6 + санитизация DOMPurify (`Knowledge`), полнотекстовый поиск FTS5, `Timeline` (разделение `event` и `log`), read-only превью/импорт из Obsidian, вложения с проверкой SHA-256 и безопасный `Undo`. |
| **Stage 5** | `55fd510` | `nei-cli`, MCP-сервер `nei-cli mcp-stdio`, workflow предложений от агентов (`proposals` с preview/apply/idempotency и атомарными `ref`-операциями) и опрос внешнего `db_revision` (~1.5 с) для синхронизации UI при работе CLI/MCP. |
| **Stage 6** | `5903d22` | Расширения персональной базы знаний: `Skills` (доказательства и оценка), `Habits`, `Metrics`, `Decisions & Constraints`, `People & Resources`. |
| **Stage 7** | `1e1c942`, `ac6fa29` | Проверка целостности бэкапов и обнаружение повреждений, устойчивость импорта к битым данным, синтетический бенчмарк на 10 000 сущностей и 30 000 связей, релизная сборка и аудит чек-листов. |

---

## 4. Выполненные запросы и доработки пользователя

### 4.1. Локальная установка в Windows, сборка без localhost и интеграция с ИИ-агентами
- **Установка CLI и desktop-лаунчера (`a523941`, `767198d`):**
  - Добавлен локальный скрипт установки `nei-cli` в `PATH` и команды запуска `nei` для desktop-клиента.
  - Исправлен экран ошибки `localhost refused to connect` (при запуске бинарника, ожидавшего dev-сервер): добавлен скрипт `pnpm build:local`, собирающий release-бинарник `nei-desktop.exe` со встроенным custom-protocol фронтендом.
- **Скилл для ИИ и интеграция DSH (`c3b8eca`):**
  - Создан переносимый AI-скилл для работы с NEI через MCP (`nei_*`) / `nei-cli` с человекочитаемыми названиями, описаниями и иерархиями проектов/задач; обновлена конфигурация DSH (DeepSeek Harness) для фиксации состояния проектов в NEI.

### 4.2. Appearance & Graph Customization Engine + перенос тем VS Code и DSH
- **Движок тем и оформления (`16fd2b9`):**
  - Централизованные Design Tokens и CSS Variables (`src/styles/tokens.css`, `src/theme/applyAppearance.ts`), нормализация и постоянное сохранение настроек, Live Preview, сброс к исходным значениям, импорт и экспорт тем в JSON.
  - Встроенные темы: `Midnight`, `Graphite`, `Light`.
  - Семантические цвета для всех 15 типов сущностей и 10 типов связей; настройка размера, плотности, формы узлов, иконок, а также прозрачности, толщины, подписей и подсветки связей выбранной сущности.
  - Самостоятельная страница `Appearance` (`src/components/views/AppearanceView.tsx`), сворачиваемые боковые панели.
- **Улучшения графового движка (`16fd2b9`, `44cace1`):**
  - 4-сторонние handles на узлах с автоматическим выбором подходящих портов подключения.
  - Стили рёбер: `Bezier`, `Straight` и `Orthogonal`.
  - Вертикальный и горизонтальный ELK Auto Layout с минимизацией пересечений связей, сворачиваемыми группами узлов и фильтрацией рёбер по типам.
  - Исправлена оценка габаритов узлов при Auto Layout (`44cace1`): алгоритм учитывает размеры развёрнутого (`near`) состояния карточки, предотвращая наложение узлов при запуске авто-раскладки на отдалённом масштабе.
- **Перенос тем из VS Code и DSH (`cbff2d3`) + импорт `D:\projects`:**
  - Портированы 9 дополнительных пресетов в `src/theme/presets.ts`: из VS Code (`Andromeda`, `Kawaii`, `GitHub Dark`, `GitHub Light`, `Monokai`) и из DSH / Codex UI (`DSH Default`, `Codex Dark`, `Claude Dark`, `Claude Light`).
  - Проиндексированы и внесены в хранилище (`D:\NEI_vault`) 33 папки проектов из `D:\projects`.

### 4.3. Пятисостоятельный жизненный цикл, оптимизация масштабирования, проекты и Knowledge UI
- **5 состояний управления видимостью и жизненным циклом (`c7b2ccc`):**
  - `Hide` — скрытие на конкретной доске;
  - `Deactivate` / `Activate` — исключение из активной работы и возврат;
  - `Archive` / `Restore` — архивирование с сохранением истории;
  - `Trash` — перемещение в корзину с отдельной вкладкой управления;
  - `Delete permanently` — безвозвратное удаление сущности.
- **Устранение лагов и скачков при зуме и панорамировании (`c7b2ccc`):**
  - Убрана подписка каждого узла на `useViewport()`: уровень детализации (`far` / `medium` / `near`) теперь переключается централизованно через компонент `CanvasZoomTierSync` и CSS-атрибут `data-zoom-tier` на контейнере доски без перерисовки узлов React.
  - Сохранение viewport на досках переведено на debounce и больше не инкрементирует `db_revision`, что исключило лишние полные перезагрузки графа при перемещении по доске.
- **Навигация в Projects (`c7b2ccc`):**
  - Клик по названию проекта в списке проектов сразу открывает его Focus Graph.
- **Переработка `Knowledge` по аналогии с Obsidian (`c7b2ccc`):**
  - Вложенное дерево папок, кнопка `+ Folder`, множественное выделение и пакетные операции (перемещение в корзину), навигация по `[[wikilink]]`, выдвижные панели свойств и обратных ссылок (backlinks).

### 4.4. Сохранение фильтров, рефакторинг UX, Quick Note, Undo/Redo и переименование Today → Tasks
- **Персистентность фильтров (`47fa4bf`):**
  - Хранилище `src/state/viewFiltersStore.ts` сохраняет фильтры таблиц/списков (`Tasks`, `Projects`, `Archive`) и фильтры досок графа (`localStorage` + таблица SQLite `settings` + `workspaces.query_json`), включая типы сущностей, типы связей, глубину фокуса, `includeArchived`, `showDeactivated` и `showClosed`.
- **Глубина фокуса и навигация (`d2383a2`):**
  - Исправлено наслоение глубины при переходах: введены Focus Breadcrumbs, выбор глубины `1–5` и автоматическая видимость вновь создаваемых сущностей.
- **Автосохранение, содержимое сущностей и быстрые заметки (`d2383a2`):**
  - Автосохранение изменений в Inspector (и при редактировании в `Knowledge` / `SkillsView`) при потере фокуса (`onBlur`), без обязательного ручного нажатия `Save Changes`.
  - Явная поддержка поля содержимого (`Content (Markdown)`) у сущностей в Inspector, при создании через Quick Capture и при inline-редактировании карточек на графе.
  - Добавлена кнопка `+ Quick Note` для создания и редактирования компактных текстовых карточек прямо на доске графа.
- **Фильтры на пользовательских досках и удаление досок (`d2383a2`):**
  - Фильтры сущностей доступны на всех типах досок (а не только на глобальной); добавлено удаление пользовательских досок (кроме глобальной).
- **Исправления в `Knowledge` и `Decisions & Constraints` (`d2383a2`):**
  - Исправлено самопроизвольное разворачивание свёрнутых вручную папок в `Knowledge`; исправлена защита черновиков и ввод/фокус в редакторе.
  - Добавлено полноценное inline-редактирование (`title`, `status`, `description`, `content`) решений (`decision`), ограничений (`constraint`) и связанных записей во вкладках `SkillsView`.
- **Переименование `Today` → `Tasks` и глобальный `Undo / Redo` (`d2383a2`):**
  - Раздел `Today` переименован в `Tasks` (добавлена вкладка `All` для просмотра всех задач).
  - Реализованы сквозные `Undo` и `Redo` (кнопки в `TopBar`, горячие клавиши `Ctrl+Z` / `Ctrl+Y`, серверные команды `history_undo_latest` и `history_redo_latest`, а также `Layout Redo` для раскладки графа).

### 4.5. Финальные исправления по последнему запросу (текущая сессия)
1. **Настройка порога масштабирования для детальных карточек:**
   - В `GraphBehaviorConfig` (`src/theme/appearanceTypes.ts`, `src/theme/presets.ts`, `src/theme/applyAppearance.ts`) добавлены настраиваемые и сохраняемые параметры `farZoomThreshold` (по умолчанию `0.52`, диапазон `0.25–0.85`) и `nearZoomThreshold` (по умолчанию `1.05`, диапазон `max(0.6, far + 0.1)–1.8`).
   - Слайдеры `Detailed card zoom threshold` и `Compact zoom threshold` вынесены на страницу `Appearance` (`src/components/views/AppearanceView.tsx`), а также добавлен быстрый регулятор `Graph detail zoom threshold` прямо в панель фильтров графа (`src/components/graph/GraphWorkspace.tsx`).
2. **Каскадное скрытие и удаление дочерних сущностей от родителя:**
   - В бэкенде (`crates/nei-core/src/service/entity.rs`) реализованы транзакционные функции сбора эксклюзивных потомков по рёбрам `contains` (`collect_exclusive_descendants_conn` / `collect_all_descendants_conn` с защитой от циклов). Методы `deactivate_entity`, `activate_entity`, `trash_entity`, `restore_entity`, `delete_entity_permanently` и `set_archived_state` каскадно обрабатывают дочерние сущности, **сохраняя общих (multi-parent) детей**, если у них есть другой активный родитель (`cascaded_from`).
   - На доске графа (`src/components/graph/GraphWorkspace.tsx`) скрытие родителя (`Hide`), деактивация или статус закрытого проекта также каскадно скрывают его эксклюзивных `contains`-потомков.
3. **Различение статусов цветом, изоляция закрытых проектов и событие закрытия:**
   - В `src/styles/tokens.css`, `src/styles/graph.css` и `src/styles/views.css` добавлены отдельные семантические токены и стили для статусов: `--status-progress`, `--status-hold`, `--status-done`, `--status-cancelled` (классы `.nei-node.state-*` и `.status-badge.state-*`).
   - В бэкенде `Tasks` (`crates/nei-core/src/service/today.rs`) задачи и входящие, чьи эксклюзивные родители находятся в закрытом или неактивном состоянии (`completed`, `cancelled`, `on_hold`, `archived`, `deactivated`), больше не попадают в активные списки (`focus_tasks`, `ready_tasks`, `overdue_tasks`, `upcoming_deadlines`, `waiting_tasks`, `blocked_tasks`, `scheduled_tasks`, `inbox_items`), при этом выполненные задачи остаются доступными в недавних завершениях.
   - На графе добавлен сохраняемый фильтр `Show closed / completed` (`showClosed: false` по умолчанию в `src/state/viewFiltersStore.ts` и `query_json.show_closed`), скрывающий закрытые проекты и их эксклюзивных потомков из обзора.
   - На странице `Projects` (`src/components/views/ProjectsView.tsx`) для открытых проектов добавлена кнопка **Close**: она переводит проект в `status: "completed"`, создаёт запись типа `event` (`"Closed project: <название>"`, `event_kind: "project_closed"`) и связывает её с проектом через `recorded_in`.

---

## 5. Результаты последних проверок (после всех правок)

Все проверки выполнены повторно после внесения последних изменений:

- **TypeScript (`pnpm typecheck` / `tsc --noEmit`):** 0 ошибок.
- **ESLint (`pnpm lint` / `eslint .`):** 0 ошибок, 0 предупреждений.
- **Frontend-тесты (`pnpm test` / `vitest run`):** **10 тестовых файлов пройдено, 42 теста пройдено, 0 упавших** (`viewFiltersStore.test.ts` — 4, `appearance.test.ts` — 7, `graphEngine.test.ts` — 3, `ProposalsModal.test.tsx` — 1, `App.test.tsx` — 6, `SkillsView.test.tsx` — 2, `ExecutionViews.test.tsx` — 5, `AppearanceView.test.tsx` — 1, `KnowledgeViews.test.tsx` — 5, `GraphWorkspace.test.tsx` — 8).
- **Production Frontend Build (`pnpm build` / `tsc -b && vite build`):** успешно собран за 17.55s.
- **Rust-тесты (`cargo test --workspace`):** **25 тестов пройдено, 0 упавших, 0 пропущенных** (`nei_cli` unit — 1, `cli_and_mcp` — 1, `nei_core` unit — 1, `stage1_core` — 9, `stage2_graph` — 2, `stage3_today` — 1, `stage4_knowledge` — 4, `stage5_agent` — 2, `stage6_extensions` — 1, `stage7_hardening` — 3).
