import { useState } from "react";
import type { SupplierLead } from "./types.ts";

/** This form records a source the buyer found. It never fetches the submitted URL. */
export function SupplierSource({ busy, onAdd }: {
  busy: boolean;
  onAdd: (lead: SupplierLead) => Promise<void | boolean>;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <form className="supplier-source" onSubmit={async event => {
      event.preventDefault();
      if (busy || saving) return;
      const form = event.currentTarget;
      const fields = new FormData(form);
      const value = (name: string) => String(fields.get(name) || "").trim();
      setError("");
      setSaving(true);
      try {
        const saved = await onAdd({ supplier_name: value("name"), source_url: value("url"), notes: value("notes") });
        if (saved !== false) form.reset();
      } catch (e) {
        setError(e instanceof Error ? e.message : "The source could not be saved.");
      } finally {
        setSaving(false);
      }
    }}>
      <label>Supplier name<input name="name" required pattern=".*\S.*" maxLength={160} /></label>
      <label>Source URL<input name="url" required type="url" pattern="https?://.+" maxLength={2048} placeholder="https://" /></label>
      <label>Notes (optional)<textarea name="notes" rows={2} maxLength={1600} placeholder="What should the supplier confirm?" /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="rs-btn primary" disabled={saving || busy}>{saving ? "Saving…" : "Add supplier"}</button>
    </form>
  );
}
