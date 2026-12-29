import { lazy, Suspense, useEffect, useRef } from "react";
import { ArrowLeft, ExternalLink, RotateCw } from "lucide-react";
import { candidateFindings } from "../../product-flow/geography.ts";
import { SupplierSource } from "../../product-flow/SupplierSource.tsx";
import type { ProductProject, SupplierLead } from "../../product-flow/types.ts";
import { sourceUrl } from "../../api/guards.ts";
import type { PackageComponent } from "../data/package.ts";
import type { SourcingNeed } from "./Explore.tsx";

const ResearchGlobe = lazy(() => import("../../investigation/ResearchGlobe.tsx"));

export function Shortlist({ project, partId, component, need, busy, onBack, onRefresh, onSelect, onAdd, focusId, onFocus }: {
  project: ProductProject;
  partId: string;
  component: PackageComponent;
  need: SourcingNeed;
  busy: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onSelect: (candidateId: string) => void;
  onAdd: (lead: SupplierLead) => Promise<void>;
  focusId: string | null;
  onFocus: (candidateId: string) => void;
}) {
  const part = project.parts.find(p => p.part_id === partId)!;
  const job = project.research.find(r => r.part_id === partId);
  const leads = job?.candidates ?? [];
  const automatic = project.capabilities.supplier_discovery === "linkup_configured";
  const findings = candidateFindings(project).filter(f => f.component_id === partId);
  const cards = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    if (focusId) cards.current.get(focusId)?.scrollIntoView({ block: "nearest" });
  }, [focusId]);

  return (
    <main className="rs-results" id="main-content">
      <div className="rs-results-grid">
        <aside>
          <button type="button" className="rs-btn rs-btn-ghost" onClick={onBack}><ArrowLeft size={15} /> Edit request</button>
          <section className="rs-panel rs-source-card">
            <span className="rs-eyebrow">Request</span>
            <h2 className="rs-h2">{component.name}</h2>
            <span className="rs-anchor-sub rs-mono">{part.part_number} · Rev {component.revision}</span>
            <dl className="rs-kv">
              <dt>Quantity</dt><dd>{need.quantity}</dd>
              <dt>Required by</dt><dd>{need.requiredBy}</dd>
              <dt>Deliver to</dt><dd>{need.destination}</dd>
            </dl>
            <details className="rs-small">
              <summary>{part.requirements.length} requirements</summary>
              {part.requirements.map(req => <p key={req.key}>{req.label} · {req.value}</p>)}
            </details>
          </section>
          {!!findings.length && (
            <div className="rs-reported-map">
              <Suspense fallback={<p>Loading reported locations…</p>}>
                <ResearchGlobe variant="immersive" findings={findings} selected={focusId} onSelect={onFocus}
                  locationLabel="reported countries" locationNote="Markers indicate countries only. Verify supplying addresses separately." />
              </Suspense>
            </div>
          )}
        </aside>
        <section>
          <div className="rs-sources-heading">
            <h1 className="rs-h2">Supplier leads</h1>
            {automatic && job && <button className="rs-btn rs-btn-sm" type="button" disabled={busy} onClick={onRefresh}>
              <RotateCw size={14} /> Search again
            </button>}
          </div>
          {automatic && job && <p className="rs-tiny">A new search replaces public results and clears your current selection and RFQ. Buyer sources are kept.</p>}
          {job?.error && <p role="alert" className="rs-intake-error">{job.error}</p>}
          <p className="rs-small" role="status">
            {job?.status === "running" || job?.status === "queued" ? job.summary || "Starting public supplier research…"
              : !job && busy ? "Saving your request…"
              : leads.length ? "Check the source before choosing a supplier. Availability, price and conformance need a written reply."
              : !automatic ? "Automatic search is unavailable. Use a supplier’s own page to start a draft, or configure Linkup to search public sources."
              : job?.status === "complete" ? "No supplier pages found. Check the specification or add your own source."
              : "You can add a supplier page directly."}
          </p>
          {leads.map(lead => (
            <article key={lead.candidate_id} ref={el => { if (el) cards.current.set(lead.candidate_id, el); else cards.current.delete(lead.candidate_id); }}
              className="rs-panel rs-source-card" data-active={focusId === lead.candidate_id}
              onFocus={() => onFocus(lead.candidate_id)}>
              <div className="rs-sources-heading">
                <h3 className="rs-h3">{lead.supplier_name}</h3>
                <span className="rs-badge wait">Unverified</span>
              </div>
              <span className="rs-tiny">
                {lead.data_origin === "buyer_provided" ? "Added by buyer" : "Public search"}
                {lead.retrieved_at && ` · ${new Date(lead.retrieved_at).toLocaleString()}`}{lead.country && ` · ${lead.country}`}
              </span>
              <p className="rs-small">{lead.summary}</p>
              {sourceUrl(lead.source_url) && <a className="rs-small" href={sourceUrl(lead.source_url)} target="_blank" rel="noreferrer">View source <ExternalLink size={13} /></a>}
              <details className="rs-small">
                <summary>Evidence to request · {lead.evidence.length}</summary>
                {lead.evidence.map(e => <p key={e.requirement_key}>{e.note}</p>)}
              </details>
              <button type="button" className="rs-btn rs-btn-grad" disabled={busy} onClick={() => onSelect(lead.candidate_id)}>Select supplier</button>
            </article>
          ))}
          <details key={leads.length} className="rs-source-card rs-panel" open={!leads.length && !busy}>
            <summary>Add a supplier page</summary>
            <SupplierSource busy={busy} onAdd={onAdd} />
          </details>
        </section>
      </div>
    </main>
  );
}
