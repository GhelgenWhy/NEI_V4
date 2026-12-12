import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../App";
import { sanitizeMarkdownHtml } from "../MarkdownEditor";
import { useUiStore } from "../../state/uiStore";
import * as tauriApi from "../../api/tauri";

vi.mock("../../api/tauri", async () => {
  const actual = await vi.importActual<typeof import("../../api/tauri")>("../../api/tauri");
  return {
    ...actual,
    getVaultStatus: vi.fn(),
    searchVault: vi.fn(),
    documentGet: vi.fn(),
    documentSave: vi.fn(),
    backlinksList: vi.fn(),
    attachmentList: vi.fn(),
    timelineQuery: vi.fn(),
    obsidianImportPreview: vi.fn(),
    entityGet: vi.fn(),
    entityList: vi.fn(),
    relationList: vi.fn(),
    historyList: vi.fn(),
  };
});

const mocked = vi.mocked(tauriApi);

const noteEntity: tauriApi.Entity = {
  id: "k-1",
  type: "knowledge",
  title: "SQLite Architecture",
  description: "WAL and FTS5",
  status: "active",
  priority: null,
  properties_json: {},
  created_at: "2026-12-12T00:00:00Z",
  updated_at: "2026-12-12T00:00:00Z",
  archived_at: null,
  revision: 1,
};

describe("Stage 4 Knowledge, Search, Timeline, and Sanitization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useUiStore.setState({
      activeSection: "knowledge",
      theme: "dark",
      leftOpen: true,
      leftWidth: 220,
      rightOpen: true,
      rightWidth: 320,
      commandPaletteOpen: false,
      quickCaptureOpen: false,
      proposalsModalOpen: false,
      pendingProposalsCount: 0,
      vaultModalOpen: false,
      vaultInfo: {
        path: "D:\\TestVault",
        db_path: "D:\\TestVault\\nei.db",
        schema_version: 1,
        db_revision: 8,
      },
      vaultError: null,
      selectedEntityId: null,
      activeWorkspaceId: "default-global",
      focusRootId: null,
      focusLabel: null,
      graphNavStack: [],
      pendingRestoreViewport: null,
      dataVersion: 0,
    });

    mocked.getVaultStatus.mockResolvedValue({
      path: "D:\\TestVault",
      db_path: "D:\\TestVault\\nei.db",
      schema_version: 1,
      db_revision: 8,
    });
    mocked.searchVault.mockResolvedValue({
      items: [
        {
          entity: noteEntity,
          snippet: "[SQLite] WAL and FTS5",
          rank: -1.2,
        },
      ],
      total: 1,
      next_offset: null,
    });
    mocked.documentGet.mockResolvedValue({
      entity_id: "k-1",
      markdown: "# Heading\n\nSafe text <script>alert('xss')</script>",
      revision: 1,
    });
    mocked.backlinksList.mockResolvedValue([]);
    mocked.attachmentList.mockResolvedValue([]);
    mocked.entityGet.mockResolvedValue({ ...noteEntity, task_details: null });
    mocked.entityList.mockResolvedValue([noteEntity]);
    mocked.relationList.mockResolvedValue([]);
    mocked.historyList.mockResolvedValue([]);
    mocked.timelineQuery.mockResolvedValue([
      {
        id: "log:1",
        entity_id: "l-1",
        entity_type: "log",
        title: "Audit Log Entry",
        status: "active",
        timestamp: "2026-12-10T10:00:00Z",
        kind: "historical_log",
        detail: "Observed state",
      },
      {
        id: "event:2",
        entity_id: "e-2",
        entity_type: "event",
        title: "Planning Review",
        status: "active",
        timestamp: "2026-12-20T10:00:00Z",
        kind: "scheduled_event",
        detail: "Scheduled session",
      },
    ]);
    mocked.obsidianImportPreview.mockResolvedValue({
      source_dir: "D:\\Obsidian",
      items: [
        {
          relative_path: "note.md",
          title: "Imported Note",
          action: "create",
          reason: null,
          wikilinks: [],
          attachments: [],
        },
      ],
      unresolved_links: ["note.md -> [[Unknown]]"],
      attachment_count: 0,
      conflict_count: 0,
    });
  });

  it("sanitizes dangerous HTML/script tags in Markdown preview", () => {
    const clean = sanitizeMarkdownHtml("# Title\n\n<script>alert(1)</script><img src=x onerror=alert(2)>");
    expect(clean).toContain("<h1>Title</h1>");
    expect(clean).not.toContain("<script>");
    expect(clean).not.toContain("onerror");
  });

  it("searches knowledge, opens sanitized editor/preview, and previews Obsidian import", async () => {
    const user = userEvent.setup();
    render(<App />);

    const hitBtn = await screen.findByRole("button", { name: /SQLite Architecture/i });
    await user.click(hitBtn);

    const preview = await screen.findByLabelText("Markdown preview");
    expect(preview).toHaveTextContent("Heading");
    expect(preview.innerHTML).not.toContain("<script>");

    await user.click(screen.getByRole("button", { name: "Import Obsidian Vault" }));
    const dirInput = await screen.findByLabelText("Source Obsidian folder");
    await user.type(dirInput, "D:\\Obsidian");
    await user.click(screen.getByRole("button", { name: "Preview" }));

    await waitFor(() => {
      expect(mocked.obsidianImportPreview).toHaveBeenCalledWith("D:\\Obsidian");
    });
    expect(await screen.findByText(/note.md/)).toBeInTheDocument();
  });

  it("distinguishes historical logs and scheduled events in Timeline", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /Timeline/i }));

    expect(await screen.findByText(/Audit Log Entry/)).toBeInTheDocument();
    expect(screen.getByText(/Planning Review/)).toBeInTheDocument();
    expect(screen.getByText("Historical Log")).toBeInTheDocument();
    expect(screen.getByText("Scheduled / Deadline")).toBeInTheDocument();
  });
});
