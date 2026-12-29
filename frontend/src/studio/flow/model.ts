/** Render only recorded jobs, buyer actions and the optional model preview. */
import type { ProductProject } from "../../product-flow/types.ts";
import type { SourcingNeed } from "../screens/Explore.tsx";
import type { ReassemblyPhase } from "../scene/EngineCanvas.tsx";
import type { Stage } from "../Studio.tsx";
import { workflowProviders } from "./providers.ts";

export const FLOW_STAGES: Stage[] = ["discovery", "shortlist", "fulfil", "return"];

export interface FlowSnapshot {
  stage: Stage;
  part: { name: string; partNumber: string; revision: string } | null;
  need: SourcingNeed;
  phase: ReassemblyPhase;
  busy: string | null;
  error: string | null;
  project: ProductProject | null;
  partId: string | null;
}

export type NodeStatus = "idle" | "running" | "waiting" | "done" | "alert" | "skipped" | "error";
export type NodeKind = "trigger" | "action" | "router" | "human" | "monitor" | "end" | "candidate";
export type IconName =
  | "zap" | "radar" | "split" | "trophy" | "evidence" | "ban" | "activity" | "recheck"
  | "user" | "doc" | "stamp" | "send" | "mail" | "box";

export interface FlowNode {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  title: string;
  railLabel?: string;
  icon: IconName;
  status: NodeStatus;
  /** One-line live status under the title. */
  sub: string;
  /** Short, human-readable lines for the inspector ("output" pane). */
  detail: { k: string; v: string; tone?: "ok" | "wait" | "bad" }[];
  /** Log line written when the node reaches its current status. */
  log?: string;
  stub?: boolean; // draws an n8n-style "+" after a terminal node
  candidate?: {
    id: string;
    name: string;
    city: string;
    countryCode: string;
    rank: number | null;
    state: "awaiting";
    pips: ("unknown" | "pass" | "fail")[];
  };
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  /** Output handle label (router branches). */
  label?: string;
  /** Item count shown on the edge once data has passed. */
  items?: number;
  fromOffset?: number; // vertical handle offset on the source
  loop?: boolean; // drawn top→top as a feedback arc
  state: "idle" | "active" | "done";
}

export const NODE = 84; // square node size
export const PILL_W = 216;
export const PILL_H = 38;
const COL = 210;
const PILL_GAP = 42;

export function buildGraph(s: FlowSnapshot): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const { project, partId, part } = s;
  if (!project || !partId || !part || !FLOW_STAGES.includes(s.stage)) return { nodes, edges };
  const provider = workflowProviders(project, partId);
  const job = provider.research;
  const leads = job?.candidates ?? [];
  const searching = s.stage === "discovery";
  const choosing = s.stage === "shortlist";
  const chosen = leads.find(c => project.selections[partId] === c.candidate_id);
  const packet = project.package?.enquiry?.part_id === partId && !searching && !choosing ? project.package : null;
  const linkup = project.capabilities.supplier_discovery === "linkup_configured";
  const searchStatus = searching ? "running" : job?.error || (choosing && s.error && !job) ? "error"
    : !job ? "skipped" : provider.searchStatus;
  const add = (node: Omit<FlowNode, "x" | "y">, column: number, row = 0) => {
    nodes.push({ ...node, x: column * COL, y: row * PILL_GAP });
  };
  const connect = (from: string, to: string, items?: number) => {
    const status = nodes.find(n => n.id === to)?.status;
    const state = status === "running" ? "active" : status === "idle" || status === "error" ? "idle" : "done";
    edges.push({ id: `${from}-${to}`, from, to, items, state });
  };
  add({
    id: "trigger", title: "Save case", kind: "trigger", icon: "zap", status: "done",
    sub: part.name, log: "Confirmed specification loaded",
    detail: [
      { k: "Part", v: `${part.partNumber} · Rev ${part.revision}` },
      { k: "Quantity", v: String(s.need.quantity) },
      { k: "Delivery", v: `${s.need.destination} · ${s.need.requiredBy}` },
      { k: "Storage", v: provider.storage },
      { k: "Source files", v: project.documents.map(doc => doc.name).join(", ") },
    ],
  }, 0);
  const summary = searching ? job?.summary || "Starting search…" : job?.error ||
    (choosing && !job && s.error ? "Search did not start" : !linkup && !provider.linkupUsed ? "Manual entry" : provider.searchSummary);
  add({
    id: "discover", title: "Supplier search", kind: "action", icon: "radar", status: searchStatus, sub: summary,
    detail: [
      { k: "Linkup", v: provider.linkupUsed ? "Returned public sources" : linkup ? "No successful call recorded" : "Not configured" },
      { k: "Result", v: summary },
      { k: "Buyer sources", v: String(leads.filter(c => c.data_origin === "buyer_provided").length) },
    ], log: summary,
  }, 1);
  connect("trigger", "discover");
  add({
    id: "extract", title: "Source evidence", kind: "action", icon: "evidence",
    status: !job || !provider.linkupUsed && !searching ? "skipped" : provider.extractStatus,
    sub: provider.linkupUsed ? provider.extractSummary : "No extracted claims",
    detail: [
      { k: "Recorded providers", v: job?.providers_used.join(", ") || "None" },
      { k: "Evidence", v: "Public claims and buyer notes need supplier confirmation." },
    ],
  }, 2);
  connect("discover", "extract");
  leads.forEach((c, i) => {
    const unresolved = c.evidence.filter(e => e.status !== "supported").length;
    const origin = c.data_origin === "buyer_provided" ? "Added by buyer" : "Public search";
    add({
      id: `cand:${c.candidate_id}`, kind: "candidate", title: c.supplier_name, icon: "evidence", status: "done",
      sub: `${unresolved} unresolved`,
      candidate: { id: c.candidate_id, name: c.supplier_name, city: c.country || origin, countryCode: String(i + 1),
        rank: null, state: "awaiting", pips: c.evidence.slice(0, 6).map(e => e.status === "supported" ? "pass" : e.status === "conflict" ? "fail" : "unknown") },
      detail: [{ k: "Origin", v: origin }, { k: "Source", v: c.source_url || "None" },
        ...c.evidence.map(e => ({ k: e.requirement_key, v: e.note }))],
    }, 3.25, i - (leads.length - 1) / 2);
    connect("extract", `cand:${c.candidate_id}`);
  });
  add({
    id: "choose", title: "Choose supplier", kind: "human", icon: "user",
    status: searching ? "idle" : s.busy === "select" ? "running" : packet ? "done" : "waiting",
    sub: chosen?.supplier_name || (leads.length ? "Review sources" : "Add a supplier"),
    detail: [{ k: "Selected", v: chosen?.supplier_name || "None" }, { k: "Source", v: chosen?.source_url || "None" }],
  }, 4.5);
  if (!leads.length) connect("extract", "choose");
  for (const lead of leads) connect(`cand:${lead.candidate_id}`, "choose");
  add({
    id: "rfq", title: "Draft RFQ", kind: "action", icon: "doc",
    status: packet ? "done" : s.busy === "select" ? "running" : "idle",
    sub: packet ? "Saved draft" : "Awaiting selection",
    detail: packet ? [{ k: "Draft", v: packet.package_id }, { k: "Subject", v: packet.items[0].rfq_subject || part.name }] : [],
    log: packet ? "RFQ draft prepared" : undefined,
  }, 5.5);
  connect("choose", "rfq");
  const reviewed = packet?.status === "approved";
  add({
    id: "approve", title: "Buyer review", kind: "human", icon: "stamp",
    status: reviewed ? "done" : s.busy === "approve" ? "running" : packet ? "waiting" : "idle",
    sub: reviewed ? "Review saved" : "Check the draft",
    detail: [{ k: "Review", v: packet?.approved_at || "Pending" }, { k: "Delivery", v: "Use your own email app. No message sent by Re::Source." }],
    log: reviewed ? "Buyer review recorded" : undefined,
  }, 6.5);
  connect("rfq", "approve");
  return { nodes, edges };
}

export const STEPS = [
  { id: "trigger", label: "Save case" },
  { id: "discover", label: "Search" },
  { id: "extract", label: "Sources" },
  { id: "qualify", label: "Evidence" },
  { id: "choose", label: "Choose" },
  { id: "rfq", label: "RFQ" },
  { id: "approve", label: "Review" },
];

export function qualifyStatus(nodes: FlowNode[]): NodeStatus {
  const c = nodes.filter((n) => n.kind === "candidate");
  if (!c.length) return "idle";
  if (c.some((n) => n.status === "running")) return "running";
  if (c.every((n) => n.status === "done" || n.status === "alert")) return "done";
  return c.some((n) => n.status === "done") ? "running" : "idle";
}

export function stepStatus(id: string, nodes: FlowNode[]): NodeStatus {
  if (id === "qualify") return qualifyStatus(nodes);
  return nodes.find((n) => n.id === id)?.status ?? "idle";
}

/** The step the run is on right now: alert > running > waiting for a human > last finished. */
export function liveStep(nodes: FlowNode[]): string {
  const st = (id: string) => stepStatus(id, nodes);
  const bad = nodes.find((n) => n.kind !== "candidate" && (n.status === "error" || n.status === "alert"));
  if (bad) return bad.id;
  if (st("qualify") === "running") return "qualify";
  const trunk = STEPS.map((s) => s.id);
  const running = trunk.find((id) => st(id) === "running");
  if (running) return running;
  const waiting = trunk.find((id) => st(id) === "waiting");
  if (waiting) return waiting;
  const done = [...STEPS].reverse().find((s) => st(s.id) === "done");
  return done?.id ?? "trigger";
}

/** Node ids the camera frames for a step: the step plus one hop either side. */
export function stepGroup(id: string, nodes: FlowNode[]): string[] {
  const cands = nodes.filter((n) => n.kind === "candidate");
  const mid = [...cands].sort((a, b) => Math.abs(a.y) - Math.abs(b.y)).slice(0, 2).map((n) => n.id);
  const has = new Set(nodes.map((n) => n.id));
  const keep = (ids: string[]) => ids.filter((x) => has.has(x));
  if (id === "qualify") return keep(["extract", ...cands.map((n) => n.id), "choose"]);
  if (id.startsWith("cand:")) return keep([id, "extract", "choose"]);
  const i = STEPS.findIndex((s) => s.id === id);
  if (i < 0) return keep([id]);
  const around = [STEPS[i - 1]?.id, id, STEPS[i + 1]?.id].filter(Boolean) as string[];
  return keep(around.flatMap((x) => (x === "qualify" ? mid : [x])));
}

/** Overall run status for the header pill. */
export function runStatus(nodes: FlowNode[]): { label: string; tone: "run" | "wait" | "ok" | "bad" } {
  if (nodes.some((n) => n.status === "error")) return { label: "Error", tone: "bad" };
  if (nodes.some((n) => n.status === "alert")) return { label: "Disruption", tone: "bad" };
  if (nodes.some((n) => n.status === "running" && n.id !== "monitor")) return { label: "Running", tone: "run" };
  if (nodes.some((n) => n.status === "waiting")) return { label: "Waiting for you", tone: "wait" };
  if (nodes.find((n) => n.id === "approve")?.status === "done") return { label: "Reviewed", tone: "ok" };
  return { label: "Ready", tone: "run" };
}

/** Thermal brand gradient sampled along the run (cyan → violet → magenta → amber). */
const STOPS: [number, [number, number, number]][] = [
  [0, [56, 189, 248]],
  [0.38, [139, 92, 246]],
  [0.7, [236, 72, 153]],
  [1, [251, 146, 60]],
];
export function thermalAt(t: number): string {
  const u = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    const [t0, c0] = STOPS[i - 1];
    if (u <= t1) {
      const k = (u - t0) / (t1 - t0);
      const c = c0.map((v, j) => Math.round(v + (c1[j] - v) * k));
      return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    }
  }
  return "rgb(251, 146, 60)";
}
