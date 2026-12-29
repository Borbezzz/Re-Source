import { Component, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import "@fontsource-variable/geist-mono";
import "./studio.css";
import { Logo } from "./brand/Logo.tsx";
import { EngineCanvas, type ReassemblyPhase } from "./scene/EngineCanvas.tsx";
import { useGLTF } from "@react-three/drei";
import { readDesignPackage, type DesignPackage, type StepId } from "./data/package.ts";
import { confirmAssembly } from "./api.ts";
import { productApi } from "../product-flow/client.ts";
import type { ProductProject } from "../product-flow/types.ts";
import { Intake } from "./screens/Intake.tsx";
import { Processing, type StepState } from "./screens/Processing.tsx";
import { ContextCard, SceneControls, initialNeed } from "./screens/Explore.tsx";
import { AssemblyBrowser, InspectionCard } from "./screens/AssemblyBrowser.tsx";
import { indexAssembly, type AssemblyItem } from "./data/assembly.ts";
import { Shortlist } from "./screens/Shortlist.tsx";
import { Fulfilment } from "./screens/Fulfilment.tsx";
import { ReturnPanel } from "./screens/Return.tsx";
import { AgentFlow } from "./flow/AgentFlow.tsx";
import { QuoteDialog } from "./quotes/SupplierQuotes.tsx";

export type Stage = "intake" | "processing" | "explore" | "need" | "discovery" | "shortlist" | "fulfil" | "return";

const STEP_IDS: StepId[] = ["read", "verify", "identify", "map", "link", "scene"];

const reduceMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise((r) => setTimeout(r, reduceMotion() ? 0 : ms));

class SceneBoundary extends Component<{ children: ReactNode; onFailure: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFailure(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export function Studio() {
  const [stage, setStage] = useState<Stage>("intake");
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<Record<StepId, StepState>>(() => Object.fromEntries(STEP_IDS.map((s) => [s, { status: "pending" }])) as Record<StepId, StepState>);

  const [pkg, setPkg] = useState<DesignPackage | null>(null);
  const [project, setProject] = useState<ProductProject | null>(null);
  const glbUrl = pkg?.glbUrl;
  const [solid, setSolid] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [hovered, setHovered] = useState<AssemblyItem | null>(null);
  const [exploded, setExploded] = useState(false);
  const [cutaway, setCutaway] = useState(false);
  const [spin, setSpin] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [need, setNeed] = useState(initialNeed);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [phase, setPhase] = useState<ReassemblyPhase>("idle");
  const [busy, setBusy] = useState<string | null>(null);
  const [quotesOpen, setQuotesOpen] = useState(false);
  const quotesTrigger = useRef<HTMLButtonElement>(null);
  const runRef = useRef(0);

  useEffect(() => () => {
    runRef.current++;
    if (glbUrl) {
      useGLTF.clear(glbUrl);
      URL.revokeObjectURL(glbUrl);
    }
  }, [glbUrl]);

  const assemblyIndex = useMemo(() => indexAssembly(pkg?.assemblyTree ?? []), [pkg]);
  const inspection = inspectedId ? assemblyIndex.get(inspectedId) ?? null : null;
  const sourceComponent = pkg?.components.find((c) => c.componentId === selected) ?? null;
  const component = useMemo(() => sourceComponent && inspection ? { ...sourceComponent, name: inspection.children.length ? sourceComponent.name : inspection.name, nodeIds: inspection.nodeIds } : sourceComponent, [sourceComponent, inspection]);
  const clearSelection = () => { setSelected(null); setInspectedId(null); setHovered(null); };
  const inspectPart = (item: AssemblyItem) => {
    if (item.componentId !== selected) setNeed(current => ({ ...current, quantity: 1 }));
    setInspectedId(item.id); setSelected(item.componentId); setHovered(null);
    if (stage === "need") setStage("explore");
  };
  const selectComponent = (id: string | null) => {
    const item = [...assemblyIndex.values()].find(item => item.componentId === id);
    if (id && item) inspectPart(item); else clearSelection();
  };
  const partId = component?.componentId ?? null;
  const requirement = pkg?.requirements.find((r) => r.componentId === selected) ?? null;

  const job = project?.research.find(r => r.part_id === partId);
  const searching = job?.status === "queued" || job?.status === "running";

  const startPackage = async (input: File[]) => {
    const run = ++runRef.current;
    setError(null);
    setStage("processing");
    setSteps(Object.fromEntries(STEP_IDS.map(s => [s, { status: "pending" }])) as Record<StepId, StepState>);
    try {
      const parsed = await readDesignPackage(input, e => {
        if (run === runRef.current) setSteps(s => ({ ...s, [e.step]: { status: e.status, detail: e.detail, at: new Date() } }));
      });
      if (run !== runRef.current) {
        URL.revokeObjectURL(parsed.glbUrl);
        return;
      }
      setSteps(s => ({ ...s, scene: { status: "running" } }));
      setPkg(parsed);
    } catch (e) {
      if (run === runRef.current) setError(e instanceof Error ? e.message : "The package could not be read.");
    }
  };

  useEffect(() => {
    const clear = () => setHovered(null);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => { window.removeEventListener("blur", clear); document.removeEventListener("visibilitychange", clear); };
  }, []);

  const onSceneReady = useCallback(() => {
    setSteps(s => s.scene.status === "done" ? s : ({ ...s, scene: { status: "done", at: new Date() } }));
  }, []);

  const confirmIdentity = async () => {
    if (!pkg || busy) return;
    const run = runRef.current;
    setError(null);
    setBusy("confirm");
    try {
      const saved = await confirmAssembly(pkg);
      if (run !== runRef.current) return;
      setProject(saved);
      setSolid(1);
      await wait(750);
      if (run === runRef.current) setStage("explore");
    } catch (e) {
      if (run === runRef.current) setError(e instanceof Error ? e.message : "Confirmation failed.");
    } finally {
      if (run === runRef.current) setBusy(null);
    }
  };

  const findSuppliers = async () => {
    if (!project || !partId || busy) return;
    const run = runRef.current;
    setFocusId(null);
    setError(null);
    if (project.capabilities.supplier_discovery !== "linkup_configured" || searching) {
      setStage(searching ? "discovery" : "shortlist");
      return;
    }
    setBusy("research");
    setStage("discovery");
    try {
      const next = await productApi.investigate(project.project_id, [partId], "live");
      if (run === runRef.current) setProject(next);
    } catch (e) {
      if (run !== runRef.current) return;
      setError(e instanceof Error ? e.message : "Could not start supplier research.");
      setStage("shortlist");
    } finally {
      if (run === runRef.current) setBusy(null);
    }
  };

  // Poll the project's actual job. Navigating away stops polling, not the durable work.
  useEffect(() => {
    if (!project || stage !== "discovery" || busy) return;
    if (!searching) {
      setStage("shortlist");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const updated = await productApi.project(project.project_id, controller.signal);
        if (!controller.signal.aborted) setProject(updated);
      } catch {
        if (controller.signal.aborted) return;
        setError("Could not retrieve progress. Reopen this case from Saved work to resume.");
        setStage("shortlist");
      }
    }, 1400);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [project, stage, busy, searching]);

  const selectSupplier = async (candidateId: string) => {
    if (!project || !partId || !component || busy) return;
    const run = runRef.current;
    setBusy("select");
    setError(null);
    try {
      const selectedProject = await productApi.select(project.project_id, partId, candidateId);
      if (run !== runRef.current) return;
      setProject(selectedProject);
      const next = await productApi.package(project.project_id, {
        part_id: partId, selected_item: component.name, quantity: need.quantity,
        required_by: need.requiredBy, delivery_destination: need.destination,
        buyer_company: need.company, buyer_contact: need.contact,
      });
      if (run !== runRef.current) return;
      setProject(next);
      setStage("fulfil");
    } catch (e) {
      if (run === runRef.current) setError(e instanceof Error ? e.message : "Could not prepare the enquiry.");
    } finally {
      if (run === runRef.current) setBusy(null);
    }
  };

  const approve = async () => {
    if (!project?.package || busy) return;
    const run = runRef.current;
    setBusy("approve");
    setError(null);
    try {
      const next = await productApi.approve(project.project_id, project.package.package_id);
      if (run === runRef.current) setProject(next);
    } catch (e) {
      if (run === runRef.current) setError(e instanceof Error ? e.message : "Approval failed.");
    } finally {
      if (run === runRef.current) setBusy(null);
    }
  };

  const toReturn = async () => {
    const run = ++runRef.current;
    setStage("return");
    setExploded(false);
    setPhase("idle");
    if (reduceMotion()) { setPhase("done"); return; }
    await wait(700);
    if (run !== runRef.current) return;
    setPhase("remove");
    await wait(1500);
    if (run !== runRef.current) return;
    setPhase("insert");
    await wait(1800);
    if (run !== runRef.current) return;
    setPhase("done");
  };

  const resetAll = () => {
    runRef.current++;
    setStage("intake");
    setPkg(null);
    setBusy(null);
    setQuotesOpen(false);
    setSpin(false);
    setProject(null);
    setSelected(null);
    setInspectedId(null);
    setHovered(null);
    setFocusId(null);
    setError(null);
    setSolid(0);
    setPhase("idle");
    setExploded(false);
    setCutaway(false);
    setNeed(initialNeed());
  };

  const sceneMode = stage === "processing" ? "scan" : stage === "explore" || stage === "need" || stage === "return" ? "explore" : "hidden";
  const scanProgress = STEP_IDS.reduce((n, s) => n + (steps[s].status === "done" ? 1 : steps[s].status === "running" ? 0.5 : 0), 0) / STEP_IDS.length;
  return (
    <div className="rs-studio" data-stage={stage}>
      <div className="rs-aurora" />
      <div className="rs-grain" />
      <header className={`rs-header${sceneMode !== "hidden" ? " is-floating" : ""}`}>
        <button type="button" className="rs-logo" onClick={resetAll} aria-label="Re::Source — start a new assembly" style={{ background: "none", border: 0, cursor: "pointer", padding: 0 }}>
          <Logo size={30} />
        </button>
        <div className="rs-header-right">
          {project && ["explore", "need", "shortlist", "fulfil", "return"].includes(stage) ? (
            <button ref={quotesTrigger} type="button" className="rs-btn rs-btn-ghost rs-btn-sm" onClick={() => setQuotesOpen(true)}>
              Supplier quotes
            </button>
          ) : null}
          {project && <a className="rs-tiny rs-provenance" href={`#project/${project.project_id}`}>Case {project.project_id.slice(-6)}</a>}
          <a className="rs-header-link" href="#investigations">Saved work</a>
        </div>
      </header>

      {/* Persistent model layer: one asset identity across processing, explore, need and return. */}
      {glbUrl && pkg ? (
        <div className="rs-scene-layer" style={{ opacity: sceneMode === "hidden" ? 0 : 1, transition: "opacity .7s var(--rs-ease)", top: "var(--rs-header)" }} aria-hidden={sceneMode === "hidden"}>
          <SceneBoundary key={glbUrl} onFailure={() => setError("The model could not be displayed. Check the GLB and WebGL support, or use the specification workflow.")}>
          <EngineCanvas
            url={glbUrl}
            mode={quotesOpen ? "hidden" : sceneMode}
            scan={stage === "processing" ? scanProgress : 1}
            solid={stage === "processing" ? solid : 1}
            components={pkg.components}
            selected={selected}
            inspection={inspection}
            hovered={stage === "explore" ? hovered : null}
            onInspect={(id) => { const item = assemblyIndex.get(id); if (stage !== "explore") return; if (item) inspectPart(item); else selectComponent(pkg.components.find(c => c.nodeIds.includes(id))?.componentId ?? null); }}
            exploded={exploded}
            cutaway={cutaway}
            isolate={stage !== "return" || phase !== "done"}
            spin={spin}
            // The install preview only applies on the return screen; its timers can finish after the user has left it.
            phase={stage === "return" ? phase : "idle"}
            showHotspots={stage === "explore" && !!inspection}
            resetKey={resetKey}
            onSelect={(id) => {
              if (stage !== "explore") return;
              selectComponent(id);
            }}
            rightInset={stage === "explore" || stage === "need" ? 360 : stage === "return" ? 420 : 0}
            wide={stage === "return"}
            leftInset={(stage === "explore" || stage === "need") && inspection ? 440 : 0}
            onReady={onSceneReady}
          />
          </SceneBoundary>
        </div>
      ) : null}

      <LayoutGroup>
        <AnimatePresence mode="wait">
          {stage === "intake" ? (
            <Intake key="intake" onFiles={(f) => void startPackage(f)} error={error} />
          ) : null}
        </AnimatePresence>

        {stage === "processing" ? (
          <Processing steps={steps} pkg={pkg} error={error} busy={busy === "confirm"} onConfirm={confirmIdentity} onRetry={resetAll} solid={solid} />
        ) : null}

        {(stage === "explore" || stage === "need") && pkg && glbUrl ? (
          <div className="rs-ui-layer">
            <div className="rs-crumb rs-eyebrow">{project?.name ?? pkg.displayName} / Assembly</div>
            <AssemblyBrowser items={pkg.assemblyTree} selected={inspectedId} onSelect={inspectPart} onHover={setHovered} />
            {stage === "explore" && !inspection ? <SceneControls spin={spin} exploded={exploded} cutaway={cutaway} onCutaway={() => setCutaway(v => !v)} onSpin={() => setSpin((v) => !v)} onExplode={() => setExploded((v) => !v)} onReset={() => { setExploded(false); setCutaway(false); clearSelection(); setResetKey((k) => k + 1); }} /> : null}
            {inspection && !component ? <InspectionCard item={inspection} onClose={clearSelection} /> : null}
            <AnimatePresence mode="wait">
              {component && requirement ? (
                <ContextCard
                  key={component.componentId}
                  glbUrl={glbUrl}
                  component={component}
                  requirement={requirement}
                  mode={stage === "need" ? "need" : "context"}
                  need={need}
                  onNeed={setNeed}
                  onStart={(reason) => { setNeed((n) => ({ ...n, reason })); setStage("need"); }}
                  onBack={() => setStage("explore")}
                  onClose={() => { clearSelection(); setStage("explore"); }}
                  onSubmit={() => {
                    if (job?.status === "complete") { setError(null); setStage("shortlist"); }
                    else void findSuppliers();
                  }}
                  canSearch={project?.capabilities.supplier_discovery === "linkup_configured"}
                  hasResults={job?.status === "complete"}
                  busy={busy === "research"}
                />
              ) : null}
            </AnimatePresence>
          </div>
        ) : null}

        {(stage === "discovery" || stage === "shortlist") && project && component && partId && (
          <Shortlist project={project} partId={partId} component={component} need={need} busy={!!busy || searching}
            onBack={() => { runRef.current++; setBusy(null); setError(null); setStage("need"); }}
            onRefresh={findSuppliers}
            onSelect={selectSupplier}
            focusId={focusId} onFocus={setFocusId}
            onAdd={async lead => {
              const run = runRef.current;
              setError(null);
              setBusy("add");
              try {
                const next = await productApi.addLead(project, partId, lead);
                if (run === runRef.current) setProject(next);
              } finally {
                if (run === runRef.current) setBusy(null);
              }
            }}
          />
        )}
      </LayoutGroup>

      {stage === "fulfil" && project?.package && (
        <Fulfilment project={project} busy={!!busy} onApprove={approve}
          onBack={() => setStage("shortlist")} onFinish={() => void toReturn()} />
      )}

      {stage === "return" && component && project ? (
        <ReturnPanel
          component={component}
          project={project}
          phase={phase}
          onReplay={() => void toReturn()}
          onAssembly={() => { runRef.current++; setPhase("idle"); setStage("explore"); }}
          onNew={resetAll}
        />
      ) : null}

      {error && stage !== "intake" && stage !== "processing" && stage !== "discovery" ? (
        <div className="rs-alert" role="alert" style={{ top: "auto", bottom: 24 }}>
          <span className="rs-alert-ico">!</span>
          <div className="rs-small" style={{ color: "var(--rs-text)" }}>{error}</div>
          <button type="button" className="rs-btn rs-btn-sm" onClick={() => setError(null)}>Dismiss</button>
        </div>
      ) : null}

      <AgentFlow
        project={project}
        partId={partId}
        stage={stage}
        part={component ? { name: component.name, partNumber: component.partNumber, revision: component.revision } : null}
        need={need}
        phase={phase}
        busy={busy}
        error={error}
        caseId={project?.project_id ?? null}
        focusId={focusId}
        onFocusCandidate={setFocusId}
      />
      {quotesOpen && project ? <QuoteDialog projectId={project.project_id} partId={partId ?? undefined} onClose={() => {
        setQuotesOpen(false);
        quotesTrigger.current?.focus();
      }} /> : null}
    </div>
  );
}
