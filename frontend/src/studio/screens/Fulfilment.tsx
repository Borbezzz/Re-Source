import { useState } from "react";
import { ArrowLeft, Download, Mail } from "lucide-react";
import type { ProductProject } from "../../product-flow/types.ts";
import { sourceUrl } from "../../api/guards.ts";

export function Fulfilment({ project, busy, onApprove, onBack, onFinish }: {
  project: ProductProject;
  busy: boolean;
  onApprove: () => void;
  onBack: () => void;
  onFinish: () => void;
}) {
  const pkg = project.package!;
  const item = pkg.items[0];
  const enquiry = pkg.enquiry!;
  const candidate = project.research.find(job => job.part_id === item.part_id)?.candidates.find(c => c.candidate_id === item.candidate_id);
  const source = sourceUrl(candidate?.source_url);
  const reviewed = pkg.status === "approved";
  const [checked, setChecked] = useState(false);
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([`Subject: ${item.rfq_subject}\n\n${item.rfq_text}`], { type: "text/plain;charset=utf-8" }));
    link.download = `${pkg.package_id}.txt`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <main className="rs-fulfil" id="main-content">
      <div className="rs-fulfil-main">
        <button type="button" className="rs-btn rs-btn-ghost" onClick={onBack} disabled={busy}>
          <ArrowLeft size={15} /> Back to suppliers
        </button>
        <h1 className="rs-h2">Review the enquiry to <span className="rs-grad-text">{item.supplier_name}</span></h1>
        <article className="rs-doc" aria-label="Request for quotation">
          <div className="rs-doc-head">
            <span>{reviewed ? "Reviewed draft" : "Email draft"}</span>
            <span>{new Date(pkg.created_at).toLocaleDateString("en-GB")}</span>
          </div>
          <dl className="rs-email-envelope">
            <dt>To</dt><dd>{item.supplier_name}</dd>
            <dt>From</dt><dd>{enquiry.buyer_contact} · {enquiry.buyer_company}</dd>
            <dt>Subject</dt><dd>{item.rfq_subject}</dd>
          </dl>
          <div className="rs-email-body">{item.rfq_text}</div>
        </article>
      </div>
      <aside className="rs-fulfil-side" aria-label="Review and export">
        <h2 className="rs-h3">Review and export</h2>
        <p className="rs-small">Verify the recipient using the supplier’s own contact details. This draft has not been sent. No stock, price or delivery date is confirmed.</p>
        {source && <a className="rs-small" href={source} target="_blank" rel="noreferrer">Check supplier source ↗</a>}
        <details className="rs-small">
          <summary>Outstanding evidence</summary>
          {item.evidence_gaps.map((gap, i) => <p key={i}>{gap}</p>)}
        </details>
        {reviewed ? (
          <>
            <span className="rs-badge" role="status">Review recorded</span>
            <a className="rs-btn rs-btn-grad" href={`mailto:?subject=${encodeURIComponent(item.rfq_subject || "")}&body=${encodeURIComponent(item.rfq_text)}`}>
              <Mail size={16} /> Open in email app
            </a>
            <p className="rs-tiny">Add the verified address in your email app. For long drafts, download the text to preserve every requirement.</p>
          </>
        ) : (
          <>
            <label className="rs-small"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> I reviewed the request and understand the remaining evidence gaps.</label>
            <button type="button" className="rs-btn rs-btn-grad" disabled={!checked || busy} onClick={onApprove}>
              {busy ? "Saving…" : "Record review"}
            </button>
          </>
        )}
        <button type="button" className="rs-btn" onClick={download}><Download size={15} /> Download RFQ</button>
        <button type="button" className="rs-btn rs-btn-ghost" disabled={busy} onClick={onFinish}>Preview reassembly</button>
      </aside>
    </main>
  );
}
