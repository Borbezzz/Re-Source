import { unzipSync, strFromU8 } from "fflate";
import { buildAssemblyTree, type AssemblyItem, type AssemblyNode } from "./assembly.ts";

/** Parsed Mechanica-style design package (see blueprint input/PACKAGE-CONTRACT.md). */
export interface PackageComponent {
  componentId: string;
  role: "primary" | "secondary";
  name: string;
  partNumber: string;
  revision: string;
  parentAssemblyId: string;
  nodeIds: string[];
  assemblyQuantity: number;
  condition: string;
  requirementSet: string;
}
export interface RequirementCheck {
  id: string;
  kind: string;
  requiredEvidence?: string;
  fields?: string[];
  against?: string;
}
export interface RequirementSet {
  id: string;
  componentId: string;
  partNumber: string;
  revision: string;
  condition: string;
  mandatoryChecks: RequirementCheck[];
  materialGrade?: string | null;
  manufacturingTolerances?: string | null;
  notes?: string;
}
export interface DesignPackage {
  packageId: string;
  displayName: string;
  packageVersion: string;
  dataMode: string;
  source?: { repository: string; commit: string; license: string };
  geometry: { file: string; meshOccurrences: number; independentPieces: number; kind: string };
  components: PackageComponent[];
  requirements: RequirementSet[];
  documents: { manifest: File; requirements: File };
  glbUrl: string;
  /** GLB node stable IDs, read from the binary's JSON chunk. */
  nodeIds: Set<string>;
  assemblyTree: AssemblyItem[];
  files: { path: string; bytes: number; verified: boolean }[];
}

export type StepId = "read" | "verify" | "identify" | "map" | "link" | "scene";
export type StepEvent = { step: StepId; status: "running" | "done" | "error"; detail?: string };

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function textField(value: unknown, limit = 2000): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= limit;
}

function validCheck(check: RequirementCheck) {
  return textField(check?.id, 160) && textField(check.kind, 160)
    && (check.requiredEvidence == null || textField(check.requiredEvidence))
    && (check.against == null || textField(check.against))
    && (check.fields == null || (Array.isArray(check.fields) && check.fields.every(field => textField(field, 160))))
    && (check.requiredEvidence || [check.kind, check.fields?.join(", "), check.against].join(" · ").length <= 2000);
}

function glbNodes(glb: Uint8Array): AssemblyNode[] {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("assembly.glb is not a binary glTF file.");
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (resource.uri && !resource.uri.startsWith("data:")) throw new Error("Supply a self-contained GLB without external files.");
  }
  return json.nodes ?? [];
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  for (const line of text.trim().split(/\r?\n/)) {
    const cells: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = !quoted;
      } else if (c === "," && !quoted) {
        cells.push(cur);
        cur = "";
      } else cur += c;
    }
    cells.push(cur);
    rows.push(cells);
  }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}


/**
 * Read a design package from a ZIP or a set of loose files. Every step is real:
 * unzip, SHA-256 verification against the manifest, GLB node lookup for each
 * component, and requirement-set linkage. `onStep` reports actual progress.
 */
export async function readDesignPackage(
  input: File[] | Uint8Array,
  onStep: (e: StepEvent) => void,
): Promise<DesignPackage> {
  const step = async <T,>(id: StepId, fn: () => Promise<T> | T, detail?: (v: T) => string): Promise<T> => {
    onStep({ step: id, status: "running" });
    try {
      const value = await fn();
      onStep({ step: id, status: "done", detail: detail?.(value) });
      return value;
    } catch (err) {
      onStep({ step: id, status: "error", detail: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  };

  const files = await step(
    "read",
    async () => {
      const out: Record<string, Uint8Array> = Object.create(null);
      const add = (name: string, data: Uint8Array) => {
        const base = name.split("/").pop()!;
        if (!base || base.startsWith(".") || name.startsWith("__MACOSX")) return;
        if (out[base]) throw new Error(`The package contains more than one ${base}.`);
        out[base] = data;
      };
      if (input instanceof Uint8Array) {
        for (const [name, data] of Object.entries(unzipSync(input))) add(name, data);
      } else {
        for (const file of input) {
          const data = new Uint8Array(await file.arrayBuffer());
          if (file.name.toLowerCase().endsWith(".zip")) {
            for (const [name, inner] of Object.entries(unzipSync(data))) add(name, inner);
          } else add(file.name, data);
        }
      }
      if (!out["manifest.json"]) throw new Error("No manifest.json found. Add the package manifest so parts can be mapped.");
      return out;
    },
    (f) => `${Object.keys(f).length} files read`,
  );

  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  const glbName = manifest.geometry?.file ?? "assembly.glb";
  const verified = await step(
    "verify",
    async () => {
      const results: DesignPackage["files"] = [];
      for (const entry of manifest.files ?? []) {
        const data = files[entry.path];
        if (!data) throw new Error(`${entry.path} is listed in the manifest but missing from the package.`);
        const hash = await sha256(data);
        if (hash !== entry.sha256) throw new Error(`${entry.path} does not match its manifest checksum.`);
        results.push({ path: entry.path, bytes: data.byteLength, verified: true });
      }
      for (const name of [glbName, "requirements.json", ...(files["components.csv"] ? ["components.csv"] : [])]) {
        if (!results.some(entry => entry.path === name)) throw new Error(`Missing checksum for ${name} in manifest.json.`);
      }
      return results;
    },
    (r) => `${r.length} checksums match the manifest`,
  );

  const identity = await step(
    "identify",
    () => {
      if (!files[glbName]) throw new Error(`The assembly model ${glbName} is missing.`);
      if (!textField(manifest.packageId) || !manifest.geometry || !textField(manifest.displayName ?? manifest.packageId, 160)) throw new Error("Provide a package ID and geometry in manifest.json.");
      const nodes = glbNodes(files[glbName]);
      const ids = nodes.flatMap(n => n.extras?.stableId ? [n.extras.stableId] : []);
      if (new Set(ids).size !== ids.length) throw new Error("Model node IDs must be unique.");
      return {
        packageId: String(manifest.packageId),
        displayName: String(manifest.displayName ?? manifest.packageId),
        nodes,
        nodeIds: new Set(ids),
      };
    },
    (v) => `${v.displayName} · ${manifest.geometry?.independentPieces ?? v.nodeIds.size} pieces`,
  );


  const components = await step(
    "map",
    () => {
      const csv = files["components.csv"] ? parseCsv(strFromU8(files["components.csv"])) : [];
      const list: PackageComponent[] = (manifest.components ?? []).map((c: PackageComponent) => ({ ...c }));
      if (list.length > 200 || new Set(list.map(c => c.componentId)).size !== list.length)
        throw new Error("Use up to 200 components with unique IDs.");
      const owners = new Set<string>();
      for (const row of csv) {
        const match = list.find((c) => c.componentId === row.component_id);
        if (match && (match.partNumber !== row.part_number || match.revision !== row.revision))
          throw new Error(`${row.component_id}: parts list and manifest disagree on part number or revision.`);
      }
      for (const c of list) {
        if (!textField(c.componentId, 100) || !/^[a-zA-Z0-9_-]+$/.test(c.componentId)
            || !textField(c.name, 160) || !textField(c.partNumber, 150) || !textField(c.revision)
            || !textField(c.requirementSet) || c.assemblyQuantity > 1_000_000
            || !Number.isInteger(c.assemblyQuantity) || c.assemblyQuantity < 1 || !Array.isArray(c.nodeIds) || !c.nodeIds.length)
          throw new Error(`Check the ID, name, part number, revision, quantity and geometry of ${c.name || "each component"}.`);
        for (const nodeId of c.nodeIds) {
          if (owners.has(nodeId)) throw new Error(`More than one mapping for ${nodeId}.`);
          owners.add(nodeId);
        }
        const missing = c.nodeIds.filter((id) => !identity.nodeIds.has(id));
        if (missing.length) throw new Error(`${c.name} maps to geometry that is not in the model (${missing[0]}).`);
      }
      if (!list.length) throw new Error("The manifest lists no components.");
      return list;
    },
    (l) => `${l.length} components mapped to model geometry`,
  );

  const requirements = await step(
    "link",
    () => {
      if (!files["requirements.json"]) throw new Error("requirements.json is missing.");
      const sets: RequirementSet[] = JSON.parse(strFromU8(files["requirements.json"])).sets ?? [];
      if (new Set(sets.map(s => s.id)).size !== sets.length) throw new Error("Requirement set IDs must be unique.");
      for (const c of components) {
        const set = sets.find((s) => s.id === c.requirementSet);
        if (!set) throw new Error(`${c.name} has no requirement set ${c.requirementSet}.`);
        if (!Array.isArray(set.mandatoryChecks) || !textField(set.condition) ||
            [set.materialGrade, set.manufacturingTolerances, set.notes].some(v => v != null && typeof v !== "string") ||
            (set.materialGrade?.length ?? 0) > 2000 || (set.manufacturingTolerances?.length ?? 0) > 2000 ||
            set.mandatoryChecks.length + 2 + Number(!!set.materialGrade) + Number(!!set.manufacturingTolerances) > 40 ||
            !set.mandatoryChecks.every(validCheck))
          throw new Error(`Check the condition and mandatory checks for ${c.name}.`);
        if (set.componentId !== c.componentId || set.partNumber !== c.partNumber || set.revision !== c.revision || (c.condition && set.condition !== c.condition))
          throw new Error(`${c.name}: requirement set identity differs from the parts list.`);
      }
      return components.map(c => sets.find(s => s.id === c.requirementSet)!);
    },
    (s) => `${s.reduce((n, x) => n + x.mandatoryChecks.length, 0)} mandatory checks linked`,
  );

  const assemblyTree = buildAssemblyTree(identity.nodes, components);
  const glbUrl = URL.createObjectURL(new Blob([files[glbName] as BlobPart], { type: "model/gltf-binary" }));
  const document = (name: string) => new File([files[name] as BlobPart], name, { type: "application/json" });
  return {
    packageId: identity.packageId,
    displayName: identity.displayName,
    packageVersion: String(manifest.packageVersion ?? ""),
    dataMode: String(manifest.dataMode ?? "unknown"),
    source: manifest.source,
    geometry: { ...manifest.geometry, meshOccurrences: identity.nodes.filter(n => n.mesh != null).length },
    components,
    requirements,
    documents: { manifest: document("manifest.json"), requirements: document("requirements.json") },
    glbUrl,
    nodeIds: identity.nodeIds,
    assemblyTree,
    files: verified,
  };
}
