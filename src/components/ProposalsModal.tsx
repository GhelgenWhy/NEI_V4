import { useCallback, useEffect, useState } from "react";
import {
  formatApiError,
  proposalApply,
  proposalList,
  proposalPreview,
  proposalReject,
  type ProposalPreview,
  type ProposalRecord,
} from "../api/tauri";
import { useUiStore } from "../state/uiStore";

export function ProposalsModal() {
  const open = useUiStore((s) => s.proposalsModalOpen);
  const vaultInfo = useUiStore((s) => s.vaultInfo);
  const dataVersion = useUiStore((s) => s.dataVersion);
  const setOpen = useUiStore((s) => s.setProposalsModalOpen);
  const setPendingProposalsCount = useUiStore((s) => s.setPendingProposalsCount);
  const bumpDataVersion = useUiStore((s) => s.bumpDataVersion);

  const [proposals, setProposals] = useState<ProposalRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ProposalPreview | null>(null);
  const [checkedOps, setCheckedOps] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    if (!vaultInfo || !open) return;
    setErrorMsg(null);
    try {
      const list = await proposalList();
      setProposals(list);
      setPendingProposalsCount(list.filter((p) => p.status === "pending").length);
      const nextSelected =
        list.find((p) => p.id === selectedId)?.id ??
        list.find((p) => p.status === "pending")?.id ??
        list[0]?.id ??
        null;
      setSelectedId(nextSelected);
    } catch (err) {
      setErrorMsg(formatApiError(err));
    }
  }, [vaultInfo, open, selectedId, setPendingProposalsCount]);

  useEffect(() => {
    void loadList();
  }, [loadList, dataVersion]);

  useEffect(() => {
    if (!open || !selectedId || !vaultInfo) {
      setPreview(null);
      return;
    }
    void proposalPreview(selectedId)
      .then((res) => {
        setPreview(res);
        const defaults: Record<string, boolean> = {};
        for (const item of res.items) {
          defaults[item.operation_id] = item.status === "valid";
        }
        setCheckedOps(defaults);
      })
      .catch((err) => setErrorMsg(formatApiError(err)));
  }, [open, selectedId, vaultInfo, dataVersion]);

  if (!open) {
    return null;
  }

  const selectedOpIds = preview
    ? preview.items
        .filter((i) => checkedOps[i.operation_id])
        .map((i) => i.operation_id)
    : [];

  const handleApply = async () => {
    if (!preview) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await proposalApply(preview.proposal_id, selectedOpIds);
      bumpDataVersion();
      await loadList();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!preview) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await proposalReject(preview.proposal_id);
      bumpDataVersion();
      await loadList();
    } catch (err) {
      setErrorMsg(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => setOpen(false)}
    >
      <div
        className="modal-card"
        style={{ width: "min(760px, calc(100vw - 32px))" }}
        role="dialog"
        aria-modal="true"
        aria-label="Agent proposals review"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">Agent Proposals</h2>
          <button
            type="button"
            className="icon-button"
            onClick={() => setOpen(false)}
            aria-label="Close proposals dialog"
          >
            Esc
          </button>
        </div>

        {errorMsg && (
          <p className="error-text" role="alert">
            {errorMsg}
          </p>
        )}

        {proposals.length === 0 ? (
          <p className="workspace-meta">
            No proposals queued. External agents create proposals via CLI or MCP stdio without
            modifying your data directly.
          </p>
        ) : (
          <div className="modal-body">
            <div className="field-row">
              <label className="field-label" htmlFor="proposal-select">
                Proposal:
              </label>
              <select
                id="proposal-select"
                className="inspector-select"
                value={selectedId ?? ""}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {proposals.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.status}] {p.actor_id} · {p.operations.length} op(s)
                    {p.source_ref ? ` · ${p.source_ref}` : ""}
                  </option>
                ))}
              </select>
            </div>

            {preview && (
              <ul className="inspector-list" style={{ maxHeight: "320px", overflowY: "auto" }}>
                {preview.items.map((item) => (
                  <li
                    key={item.operation_id}
                    className="entity-row"
                    style={{ flexDirection: "column", gap: "6px" }}
                  >
                    <div className="view-toolbar" style={{ width: "100%" }}>
                      <label className="graph-filter-chip">
                        <input
                          type="checkbox"
                          disabled={preview.status !== "pending" || item.status !== "valid"}
                          checked={!!checkedOps[item.operation_id]}
                          onChange={(e) =>
                            setCheckedOps((prev) => ({
                              ...prev,
                              [item.operation_id]: e.target.checked,
                            }))
                          }
                        />
                        <strong>{item.kind}</strong>
                        {item.target_id && <span>({item.target_id.slice(0, 8)})</span>}
                      </label>
                      <span
                        className={`status-badge ${
                          item.status === "valid"
                            ? "state-ready"
                            : item.status === "conflict" || item.status === "invalid"
                              ? "state-blocked"
                              : "state-waiting"
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>

                    {item.reason && (
                      <div className="entity-reasons">Reason: {item.reason}</div>
                    )}
                    {item.message && (
                      <div className="error-text">{item.message}</div>
                    )}

                    <div className="knowledge-meta-grid" style={{ width: "100%" }}>
                      <div>
                        <span className="inspector-label">Before</span>
                        <pre style={{ margin: 0, fontSize: "11px", whiteSpace: "pre-wrap" }}>
                          {item.before ? JSON.stringify(item.before, null, 2) : "—"}
                        </pre>
                      </div>
                      <div>
                        <span className="inspector-label">After</span>
                        <pre style={{ margin: 0, fontSize: "11px", whiteSpace: "pre-wrap" }}>
                          {item.after ? JSON.stringify(item.after, null, 2) : "—"}
                        </pre>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {preview?.status === "pending" && (
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleReject}
                  disabled={busy}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleApply}
                  disabled={busy || selectedOpIds.length === 0 || !preview.can_apply}
                >
                  Apply Selected ({selectedOpIds.length})
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
