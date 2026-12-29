import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { CameraControls, Environment, Html, Lightformer, useGLTF } from "@react-three/drei";
import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { PackageComponent } from "../data/package.ts";
import type { AssemblyItem } from "../data/assembly.ts";
import { AssemblyInstances, sourceMesh } from "./instances.ts";
import { ScanLines } from "./scan-lines.ts";

/*
 * Art direction follows Astra's (gpt-6-astra) review in
 * frontend/design/astra-review/astra-3d-review.md: AgX tone mapping, four
 * neutral reflection cards, satin (not chrome) metals, intake-preserving
 * cutaway, bounds-fitted framing, opaque context isolation, a narrow thermal
 * Fresnel rim on the selection, and a thin scan band rather than additive fog.
 */

export type SceneMode = "scan" | "explore" | "hidden";
export type ReassemblyPhase = "idle" | "remove" | "insert" | "done";

export interface EngineCanvasProps {
  url: string;
  mode: SceneMode;
  /** 0..1 wireframe scan progress (processing stage) */
  scan: number;
  /** 0..1 solid metal sweep (reveal after confirmation) */
  solid: number;
  components: PackageComponent[];
  selected: string | null;
  inspection?: AssemblyItem | null;
  hovered?: AssemblyItem | null;
  onInspect?: (id: string) => void;
  exploded: boolean;
  cutaway: boolean;
  isolate: boolean;
  spin: boolean;
  phase: ReassemblyPhase;
  showHotspots: boolean;
  resetKey: number;
  onSelect?: (componentId: string | null) => void;
  /** pixels reserved on the right / left for overlay panels (camera framing) */
  rightInset?: number;
  leftInset?: number;
  onReady?: () => void;
  /** Keep the whole assembly in frame while a selected part animates. */
  wide?: boolean;
}

// Work in normalized display units so a CAD export in mm and a model in m both fit the viewport.
const WLEN = 9;
const WMIN = -WLEN / 2;
const VIEW_DIR = new THREE.Vector3(-0.55, 0.22, 1).normalize();
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const THERMAL_STOPS = ["#38BDF8", "#8B5CF6", "#EC4899", "#FB923C"].map((c) => new THREE.Color(c)); // linear RGB
const THERMAL_GLSL = /* glsl */ `
uniform vec3 uT0; uniform vec3 uT1; uniform vec3 uT2; uniform vec3 uT3;
vec3 thermalLinear(float t){
  t = clamp(t, 0.0, 1.0);
  if (t < 0.4) return mix(uT0, uT1, t / 0.4);
  if (t < 0.72) return mix(uT1, uT2, (t - 0.4) / 0.32);
  return mix(uT2, uT3, (t - 0.72) / 0.28);
}`;
const thermalUniforms = () => ({
  uT0: { value: THERMAL_STOPS[0] },
  uT1: { value: THERMAL_STOPS[1] },
  uT2: { value: THERMAL_STOPS[2] },
  uT3: { value: THERMAL_STOPS[3] },
});

function makeScanMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    uniforms: { uReveal: { value: WMIN }, uSolid: { value: WMIN - 1 }, ...thermalUniforms() },
    vertexShader: /* glsl */ `
      attribute mat4 scanMatrix;
      varying float vX;
      void main(){
        vec4 localPosition = scanMatrix * vec4(position, 1.0);
        vec4 wp = modelMatrix * localPosition;
        vX = wp.x;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uReveal; uniform float uSolid;
      varying float vX;
      ${THERMAL_GLSL}
      void main(){
        float behind = uReveal - vX;
        if (behind < 0.0 || vX < uSolid) discard;
        float t = (vX - (${WMIN.toFixed(3)})) / ${WLEN.toFixed(3)};
        float front = 1.0 - smoothstep(0.0, 0.22, behind);
        float trail = 1.0 - smoothstep(0.22, 1.1, behind);
        float alpha = 0.05 + 0.5 * front + 0.07 * trail;
        vec3 c = mix(thermalLinear(t), vec3(1.0), front * 0.35);
        gl_FragColor = vec4(c, alpha);
        #include <colorspace_fragment>
      }`,
  });
}

function metal(color: string, roughness: number, metalness = 1, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) {
  return new THREE.MeshPhysicalMaterial({ color, roughness, metalness, envMapIntensity: 1, clearcoat: 0, ...extra });
}

/** Satin metal with a narrow thermal Fresnel rim (gradient by view-space normal angle). */
function makeHighlight(clip: THREE.Plane) {
  const m = metal("#e2e5e8", 0.24, 1, { clippingPlanes: [clip], envMapIntensity: 1.25 });
  const uniforms = { uRim: { value: 0.9 }, ...thermalUniforms() };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float uRim;\n${THERMAL_GLSL}`)
      .replace(
        "#include <opaque_fragment>",
        `{
          vec3 nn = normalize(normal);
          float rim = pow(1.0 - clamp(dot(nn, normalize(vViewPosition)), 0.0, 1.0), 3.2);
          float t = atan(nn.y, nn.x) / 6.2831853 + 0.5;
          outgoingLight += thermalLinear(t) * rim * uRim;
        }
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => "rs-thermal-rim-v1";
  return m;
}

interface Prepared {
  root: THREE.Group;
  scanRoot: THREE.Group;
  instances: AssemblyInstances;
  scanInstances: ScanLines;
  transformVersion: number;
  meshes: THREE.Mesh[];
  groups: Map<string, { node: THREE.Object3D; home: THREE.Vector3; offset: THREE.Vector3 }>;
  compNodes: Map<string, THREE.Object3D[]>;
  compHome: Map<string, THREE.Vector3[]>;
  byStable: Map<string, THREE.Object3D>;
  nodeHome: Map<string, THREE.Vector3>;
  mats: Record<string, THREE.MeshPhysicalMaterial>;
  casingPlanes: { scan: THREE.Plane[]; cut: THREE.Plane[] };
  highlight: THREE.MeshPhysicalMaterial;
  hover: THREE.MeshPhysicalMaterial;
  context: THREE.MeshStandardMaterial;
  scanMat: THREE.ShaderMaterial;
  clip: THREE.Plane;
}

function groupOf(obj: THREE.Object3D): string {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.assemblyId) return cur.userData.assemblyId as string;
    cur = cur.parent;
  }
  return "casing";
}
function componentOf(obj: THREE.Object3D): string | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.componentId) return cur.userData.componentId as string;
    cur = cur.parent;
  }
  return null;
}

function boundsOf(nodes: THREE.Object3D[]) {
  const box = new THREE.Box3();
  nodes.forEach((n) => box.expandByObject(n));
  return box;
}

function usePrepared(url: string, components: PackageComponent[]): Prepared {
  const gltf = useGLTF(url);
  const prepared = useMemo(() => {
    const root = gltf.scene.clone(true) as THREE.Group;
    const bounds = boundsOf([root]);
    const size = bounds.getSize(new THREE.Vector3());
    const extent = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(extent) || extent <= 0) throw new Error("The assembly contains no visible geometry.");
    const scale = WLEN / extent;
    root.scale.multiplyScalar(scale);
    root.position.sub(bounds.getCenter(new THREE.Vector3())).multiplyScalar(scale);
    root.updateMatrixWorld(true);
    const clip = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 99);
    // Retain a small leading section to orient the viewer during cutaway.
    const cutZ = new THREE.Plane(new THREE.Vector3(0, 0, -1), -0.02);
    const cutX = new THREE.Plane(new THREE.Vector3(-1, 0, 0), -size.x * scale * 0.31);
    const casingPlanes = { scan: [clip], cut: [cutZ, cutX] };
    const common = { clippingPlanes: [clip] };
    const shell = { clippingPlanes: casingPlanes.cut, clipIntersection: true, side: THREE.DoubleSide };
    const mats = {
      fan: metal("#b9bec3", 0.34, 1, common),
      compressor: metal("#a7adb2", 0.39, 1, common),
      combustor: metal("#938a7e", 0.46, 1, common),
      turbine: metal("#a49787", 0.42, 1, common),
      nozzle: metal("#858a90", 0.47, 1, common),
      shaft: metal("#747a80", 0.38, 1, common),
      casing: metal("#aab0b5", 0.4, 0.95, shell),
      casingDetail: metal("#c2c5c8", 0.3, 1, { clippingPlanes: casingPlanes.cut, clipIntersection: true }),
      detail: metal("#c2c5c8", 0.3, 1, common),
    } as Record<string, THREE.MeshPhysicalMaterial>;
    const highlight = makeHighlight(clip);
    // An x-ray preview makes rear blades visible through the inlet without moving the camera.
    const hover = metal("#63d4ee", 0.32, 0.55, { emissive: "#14728a", emissiveIntensity: 0.45,
      transparent: true, opacity: 0.86, depthTest: false, depthWrite: false });
    const context = new THREE.MeshStandardMaterial({ color: "#33363a", metalness: 0.35, roughness: 0.78, envMapIntensity: 0.25 });
    const scanMat = makeScanMaterial();
    const meshes: THREE.Mesh[] = [];
    const groups = new Map<string, { node: THREE.Object3D; home: THREE.Vector3; offset: THREE.Vector3 }>();
    const compNodes = new Map<string, THREE.Object3D[]>();
    const byStable = new Map<string, THREE.Object3D>();
    const nodeHome = new Map<string, THREE.Vector3>();
    root.traverse((o) => {
      if (o.userData?.stableId) { byStable.set(o.userData.stableId, o); nodeHome.set(o.userData.stableId, o.position.clone()); }
      if (o.userData?.assemblyId && o.userData?.stableId) {
        const direction = boundsOf([o]).getCenter(new THREE.Vector3());
        if (direction.length() < 0.4 || o.userData.assemblyId === "casing") direction.set(0, 6, 0);
        else direction.multiplyScalar(0.65);
        const inverse = new THREE.Matrix3().setFromMatrix4(o.parent?.matrixWorld ?? new THREE.Matrix4()).invert();
        groups.set(o.userData.assemblyId, { node: o, home: o.position.clone(), offset: direction.applyMatrix3(inverse) });
      }
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const g = groupOf(mesh);
        const isDetail = /fastener|bolt|ring/i.test(String(mesh.userData?.displayName ?? ""));
        const base = g === "casing" ? (isDetail ? mats.casingDetail : mats.casing) : isDetail ? mats.detail : (mats[g] ?? mats.casing);
        mesh.userData.baseMat = base;
        mesh.material = base;
        mesh.userData.group = g;
        mesh.userData.comp = componentOf(mesh);
        meshes.push(mesh);
      }
    });
    if (!groups.size) {
      // Simpler GLBs may expose only stable mesh IDs rather than assembly groups.
      const pieces = meshes.filter(m => m.userData.stableId);
      pieces.forEach((node, i) => {
        const direction = boundsOf([node]).getCenter(new THREE.Vector3());
        if (direction.length() < 0.1) direction.set(Math.cos(i), Math.sin(i), 0);
        const offset = direction.normalize().multiplyScalar(2);
        if (node.parent) offset.applyMatrix3(new THREE.Matrix3().setFromMatrix4(node.parent.matrixWorld).invert());
        groups.set(node.userData.stableId, { node, home: node.position.clone(), offset });
      });
    }
    const compHome = new Map<string, THREE.Vector3[]>();
    root.updateMatrixWorld(true);
    const instances = new AssemblyInstances(meshes);
    const scanInstances = new ScanLines(meshes, scanMat, true);
    instances.sync();
    return { root, scanRoot: scanInstances.root, instances, scanInstances, transformVersion: 0, meshes, groups, compNodes, compHome, byStable, nodeHome, mats, casingPlanes, highlight, hover, context, scanMat, clip };
  }, [gltf]);
  useEffect(() => () => {
    prepared.instances.dispose();
    prepared.scanInstances.dispose();
    [...Object.values(prepared.mats), prepared.highlight, prepared.hover, prepared.context, prepared.scanMat].forEach(m => m.dispose());
  }, [prepared]);
  // Metadata arrives after the model URL. Bind it without rebuilding geometry, buffers or materials.
  return useMemo(() => {
    const compNodes = new Map<string, THREE.Object3D[]>();
    const compHome = new Map<string, THREE.Vector3[]>();
    for (const c of components) {
      const nodes = c.nodeIds.flatMap(id => { const node = prepared.byStable.get(id); return node ? [node] : []; });
      compNodes.set(c.componentId, nodes);
      compHome.set(c.componentId, nodes.map(n => n.position.clone()));
      nodes.forEach(n => n.traverse(m => { if ((m as THREE.Mesh).isMesh) m.userData.comp = c.componentId; }));
    }
    return { ...prepared, compNodes, compHome };
  }, [prepared, components]);
}

function inspectionNodes(p: Prepared, inspection: AssemblyItem | null | undefined, selected: string | null): THREE.Object3D[] {
  return inspection ? inspection.nodeIds.flatMap(id => { const node = p.byStable.get(id); return node ? [node] : []; }) : (p.compNodes.get(selected ?? "") ?? []);
}

function meshSet(nodes: THREE.Object3D[]): Set<THREE.Object3D> {
  const result = new Set<THREE.Object3D>();
  nodes.forEach(n => n.traverse(child => { if ((child as THREE.Mesh).isMesh) result.add(child); }));
  return result;
}

function Engine(props: EngineCanvasProps & { prepared: Prepared }) {
  const { prepared: p, mode, scan, solid, selected, inspection, hovered, exploded, cutaway, isolate, phase, onSelect, onInspect } = props;
  const { gl, invalidate } = useThree();
  useLayoutEffect(() => {
    gl.localClippingEnabled = true;
  }, [gl]);
  const explodeT = useRef(0);
  const phaseT = useRef(0);
  const scanVal = useRef(WMIN);
  const solidVal = useRef(WMIN - 1);
  const movingNodes = useMemo(() => inspectionNodes(p, inspection, selected), [p, inspection, selected]);
  const removalOffset = useMemo(() => {
    p.root.updateMatrixWorld(true);
    const c = boundsOf(movingNodes).getCenter(new THREE.Vector3());
    const radial = new THREE.Vector3(0, c.y, c.z);
    if (radial.lengthSq() < 0.01) radial.set(0, 1, 0);
    radial.normalize().multiplyScalar(2.6);
    radial.x += c.x > 0 ? 0.4 : -0.4;
    const parent = movingNodes[0]?.parent;
    if (parent) radial.applyMatrix3(new THREE.Matrix3().setFromMatrix4(parent.matrixWorld).invert());
    return radial;
  }, [p, movingNodes, selected]);
  useEffect(() => {
    invalidate();
    return () => {
      if (phaseT.current === 0) return;
      phaseT.current = 0;
      for (const node of movingNodes) {
        const home = p.nodeHome.get(node.userData.stableId);
        if (home) node.position.copy(home);
      }
      p.root.updateMatrixWorld(true);
      p.instances.sync();
      p.transformVersion++;
    };
  }, [p, movingNodes, invalidate]);

  // Only the explicit cut-through view clips the housing; scan/reveal still use their sweep plane.
  useEffect(() => {
    const scanning = mode === "scan";
    for (const m of [p.mats.casing, p.mats.casingDetail]) {
      m.clippingPlanes = scanning ? p.casingPlanes.scan : cutaway ? p.casingPlanes.cut : null;
      m.clipIntersection = !scanning && cutaway;
      m.needsUpdate = true;
    }
    invalidate();
  }, [p, mode, cutaway, invalidate]);

  // Selection: metal + thermal rim; isolate keeps nearby context opaque and hides the rest.
  useEffect(() => {
    const keep = inspection ? [inspection.assemblyId] : [];
    const chosen = meshSet(inspectionNodes(p, inspection, selected));
    const preview = hovered ? meshSet(inspectionNodes(p, hovered, null)) : new Set();
    for (const m of p.meshes) {
      const isSel = chosen.has(m);
      m.visible = true;
      m.renderOrder = preview.has(m) ? 10 : 0;
      if (preview.has(m)) m.material = p.hover;
      else if (isSel) m.material = p.highlight;
      else if (isolate && (inspection || selected)) {
        // Context keeps nearby internals but drops enclosing shells that would hide the part.
        if (keep.includes(m.userData.group) && !/housing/i.test(String(m.userData.displayName ?? ""))) m.material = p.context;
        else m.visible = false;
      } else m.material = m.userData.baseMat;
    }
    p.root.updateMatrixWorld(true);
    p.instances.sync();
    invalidate();
  }, [p, selected, inspection, hovered, isolate, invalidate]);

  useFrame((_, delta) => {
    // Keep motion tied to elapsed time on low frame-rate devices, while
    // bounding the first step after a long pause in demand rendering.
    const dt = Math.min(delta, 0.25);
    let moving = false;
    const skipMotion = reducedMotion();
    const damp = (value: number, target: number, speed: number) => {
      if (Math.abs(value - target) < 0.001 || skipMotion) return target;
      moving = true;
      return THREE.MathUtils.damp(value, target, speed, dt);
    };
    // Scan outlines and the full-detail solid sweep share the original world-space reveal.
    if (mode === "scan") {
      scanVal.current = damp(scanVal.current, WMIN + (WLEN + 0.6) * scan, 3.2);
      solidVal.current = damp(solidVal.current, solid <= 0 ? WMIN - 1 : WMIN + (WLEN + 0.8) * solid, 3.6);
      p.scanMat.uniforms.uReveal.value = scanVal.current;
      p.scanMat.uniforms.uSolid.value = solidVal.current;
    }
    p.clip.constant = mode === "scan" ? solidVal.current : 99;
    p.scanRoot.visible = mode === "scan" && solid < 0.999;
    p.instances.root.visible = mode !== "scan" || solidVal.current > WMIN;

    const previousExplode = explodeT.current;
    explodeT.current = damp(previousExplode, exploded ? 1 : 0, 4);
    const e = explodeT.current;
    let transformsChanged = e !== previousExplode;
    if (transformsChanged) for (const { node, home, offset } of p.groups.values()) {
      node.position.copy(home).addScaledVector(offset, e);
    }

    if (selected) {
      const previousPhase = phaseT.current;
      phaseT.current = phase === "done" ? 0 : damp(previousPhase, phase === "remove" ? 1 : 0, phase === "insert" ? 2.2 : 2.6);
      if (phaseT.current !== previousPhase) {
        transformsChanged = true;
        for (const n of movingNodes) {
          const h = p.nodeHome.get(n.userData.stableId);
          if (h) n.position.copy(h).addScaledVector(removalOffset, phaseT.current);
        }
      }
      const u = p.highlight.userData.uniforms as { uRim: { value: number } };
      u.uRim.value = damp(u.uRim.value, phase === "insert" ? 1.5 : 0.9, 3);
    }
    if (transformsChanged) {
      p.root.updateMatrixWorld(true);
      p.instances.sync();
      p.transformVersion++;
    }
    if (moving) invalidate();
  });

  return (
    <>
      <primitive object={p.scanRoot} />
      <primitive
        object={p.instances.root}
        onClick={(ev: { stopPropagation: () => void; object: THREE.Object3D; instanceId?: number; delta: number }) => {
          const source = sourceMesh(ev.object, ev.instanceId);
          // Select after release: reframing on pointer-down can turn the same click into a miss.
          if (mode !== "explore" || ev.delta > 2 || !source?.visible) return;
          ev.stopPropagation();
          const stable = source.userData.attachedToStableId ?? source.userData.stableId;
          if (stable && onInspect) { onInspect(stable); return; }
          const comp = componentOf(source) ?? (source.userData?.comp as string | null);
          if (comp) onSelect?.(comp);
        }}
        onPointerOver={(ev: { object: THREE.Object3D; instanceId?: number }) => {
          const source = sourceMesh(ev.object, ev.instanceId);
          if (mode === "explore" && source?.visible && source.userData?.stableId) document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => (document.body.style.cursor = "")}
      />
    </>
  );
}

/** drei's default ignores camera.view offsets; project through the real projection matrix. */
const _v = new THREE.Vector3();
function projectWithViewOffset(el: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }): number[] {
  el.getWorldPosition(_v).project(camera);
  return [(_v.x * 0.5 + 0.5) * size.width, (-_v.y * 0.5 + 0.5) * size.height];
}

function SelectedCallout({ prepared, nodes, name, id, rightInset = 0, leftInset = 0 }: { prepared: Prepared; nodes: THREE.Object3D[]; name: string; id: string; rightInset?: number; leftInset?: number }) {
  const anchor = useRef<THREE.Group>(null);
  const callout = useRef<HTMLDivElement>(null);
  const version = useRef(-1);
  const bounds = useMemo(() => new THREE.Box3(), []);
  const layout = useRef("");
  const updateAnchor = () => {
    if (!anchor.current) return;
    prepared.root.updateMatrixWorld(true);
    bounds.makeEmpty();
    nodes.forEach(node => bounds.expandByObject(node));
    if (!bounds.isEmpty()) bounds.getCenter(anchor.current.position);
    version.current = prepared.transformVersion;
  };
  useLayoutEffect(updateAnchor, [prepared, nodes]);
  useFrame(() => {
    if (version.current !== prepared.transformVersion) updateAnchor();
  });
  const position = (el: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }) => {
    const point = projectWithViewOffset(el, camera, size);
    const narrow = size.width < 700;
    const left = point[0] - (narrow ? 0 : leftInset) - 16;
    const right = size.width - (narrow ? 0 : rightInset) - point[0] - 16;
    const side = left > right ? "left" : "right";
    const width = Math.round(Math.max(80, Math.min(230, Math.max(left, right) - 64)));
    const key = `${side}:${width}`;
    if (callout.current && key !== layout.current) {
      callout.current.dataset.side = side;
      callout.current.style.setProperty("--rs-callout-width", `${width}px`);
      layout.current = key;
    }
    return point;
  };
  return (
    <group ref={anchor}>
      <Html zIndexRange={[20, 10]} style={{ pointerEvents: "none" }} calculatePosition={position}>
        <div ref={callout} className="rs-part-callout" role="note" aria-label={`Selected part: ${name}`} data-part-id={id}>
          <span className="rs-part-callout-dot" aria-hidden="true" />
          <svg className="rs-part-callout-leader" width="64" height="40" viewBox="0 0 64 40" aria-hidden="true">
            <path d="M0 40 L28 4 H64" />
          </svg>
          <span className="rs-part-callout-label">{name}</span>
        </div>
      </Html>
    </group>
  );
}

function Rig({ prepared, selected, inspection, mode, resetKey, rightInset = 0, leftInset = 0, turntable, wide, exploded }: { prepared: Prepared; selected: string | null; inspection?: AssemblyItem | null; mode: SceneMode; resetKey: number; rightInset?: number; leftInset?: number; turntable: boolean; wide: boolean; exploded: boolean }) {
  const ref = useRef<CameraControls>(null);
  const lastMode = useRef<SceneMode | null>(null);
  const { size, camera, gl, invalidate } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __rsScene: unknown }).__rsScene = { camera, controls: ref.current, prepared, gl };
  }, [camera, prepared, gl]);
  // Offset the projection so the subject centres in the space left of side panels.
  const narrow = size.width < 700;
  const inset = narrow ? 0 : rightInset + leftInset;
  const offsetX = narrow ? 0 : (rightInset - leftInset) / 2;
  useEffect(() => {
    if (offsetX !== 0) cam.setViewOffset(size.width, size.height, offsetX, 0, size.width, size.height);
    else cam.clearViewOffset();
    cam.updateProjectionMatrix();
    invalidate();
  }, [cam, offsetX, size.width, size.height, invalidate]);

  useEffect(() => {
    const cc = ref.current;
    if (!cc) return;
    // Establish the new framing immediately when opening or restoring a
    // scene. Animate user-driven changes within an already visible scene.
    const animate = mode === "explore" && lastMode.current === mode && !reducedMotion();
    lastMode.current = mode;
    const v = THREE.MathUtils.degToRad(cam.fov / 2);
    const usableAspect = Math.max(size.width - inset, size.width * 0.25) / size.height;
    const h = Math.atan(Math.tan(v) * usableAspect);
    const fit = (center: THREE.Vector3, radius: number, k: number, dir = VIEW_DIR) => {
      const dist = (radius / Math.sin(Math.min(v, h))) * k;
      const eye = center.clone().addScaledVector(dir, dist);
      void cc.setLookAt(eye.x, eye.y, eye.z, center.x, center.y, center.z, animate);
    };
    if ((selected || inspection) && mode === "explore" && !wide) {
      prepared.root.updateMatrixWorld(true);
      const sphere = boundsOf(inspectionNodes(prepared, inspection, selected)).getBoundingSphere(new THREE.Sphere());
      const direction = sphere.center.clone().normalize().lerp(VIEW_DIR, 0.65).normalize();
      fit(sphere.center, Math.max(sphere.radius, 0.5), 1.65, direction);
    } else if (exploded) {
      // Frame the destination bounds before the animation, including the lifted housing.
      prepared.root.updateMatrixWorld(true);
      const box = boundsOf([prepared.root]);
      for (const { node, home, offset } of prepared.groups.values()) {
        const target = home.clone().add(offset);
        const delta = target.sub(node.position).applyMatrix3(new THREE.Matrix3().setFromMatrix4(node.parent!.matrixWorld));
        box.union(boundsOf([node]).translate(delta));
      }
      const center = box.getCenter(new THREE.Vector3());
      const right = new THREE.Vector3(0, 1, 0).cross(VIEW_DIR).normalize();
      const up = VIEW_DIR.clone().cross(right).normalize();
      let distance = 0;
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const corner = new THREE.Vector3(x, y, z).sub(center);
        distance = Math.max(distance, corner.dot(VIEW_DIR) + Math.max(Math.abs(corner.dot(right)) / Math.tan(h), Math.abs(corner.dot(up)) / Math.tan(v)));
      }
      const eye = center.clone().addScaledVector(VIEW_DIR, distance * 1.12);
      void cc.setLookAt(eye.x, eye.y, eye.z, center.x, center.y, center.z, animate);
    } else {
      const box = boundsOf([prepared.root]);
      const size = box.getSize(new THREE.Vector3());
      const dist = Math.max(size.x / Math.tan(h), size.y / Math.tan(v)) * 0.58 + size.z / 2;
      const center = box.getCenter(new THREE.Vector3());
      const eye = center.clone().addScaledVector(VIEW_DIR, narrow ? dist * 1.15 : dist);
      void cc.setLookAt(eye.x, eye.y, eye.z, center.x, center.y, center.z, animate);
    }
  }, [selected, inspection, mode, resetKey, prepared, size.width, size.height, inset, wide, cam, narrow, exploded]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    if (turntable && mode === "explore" && ref.current) {
      ref.current.azimuthAngle += Math.min(dt, 0.05) * 0.18;
      invalidate();
    }
  });
  return <CameraControls ref={ref} makeDefault minDistance={1.5} maxDistance={100} smoothTime={0.35} draggingSmoothTime={0.12} enabled={mode === "explore"} />;
}

function SceneContents(props: EngineCanvasProps) {
  const prepared = usePrepared(props.url, props.components);
  const [ready, setReady] = useState<ScanLines | null>(null);
  const [failure, setFailure] = useState<{ scan: ScanLines; error: unknown } | null>(null);
  const nodes = useMemo(() => inspectionNodes(prepared, props.inspection, props.selected), [prepared, props.inspection, props.selected]);
  const component = props.components.find(c => c.componentId === props.selected);
  const label = props.inspection?.children.length ? (component?.name ?? props.inspection.name) : (props.inspection?.name ?? component?.name);
  const { onReady } = props;
  useEffect(() => {
    let cancelled = false;
    void prepared.scanInstances.ready.then(() => {
      if (cancelled) return;
      setReady(prepared.scanInstances);
      onReady?.();
    }).catch(error => {
      if (!cancelled) setFailure({ scan: prepared.scanInstances, error });
    });
    return () => { cancelled = true; };
  }, [prepared.scanInstances, onReady]);
  if (failure?.scan === prepared.scanInstances) throw failure.error;
  if (ready !== prepared.scanInstances) return null;
  return (
    <>
      <Engine {...props} prepared={prepared} />
      {props.showHotspots && props.mode === "explore" && props.phase === "idle" && label && nodes.length > 0 ? (
        <SelectedCallout key={props.inspection?.id ?? props.selected} prepared={prepared} nodes={nodes} name={label} id={props.inspection?.id ?? props.selected!} rightInset={props.rightInset} leftInset={props.leftInset} />
      ) : null}
      <Rig prepared={prepared} selected={props.selected} inspection={props.inspection} mode={props.mode} resetKey={props.resetKey} rightInset={props.rightInset} leftInset={props.leftInset} turntable={props.spin && props.phase === "idle"} wide={!!props.wide} exploded={props.exploded} />
    </>
  );
}

const lookAtOrigin = (o: THREE.Object3D) => o.lookAt(0, 0, 0);

// Environment's cube capture depends on children identity. Keep it stable across scan/progress updates.
const StudioLighting = memo(function StudioLighting() {
  return <Environment resolution={512} frames={1}>
    <Lightformer position={[0, 6, 2]} scale={[11, 4, 1]} color="#fff5e9" intensity={3} onUpdate={lookAtOrigin} />
    <Lightformer position={[-2, 2, 6]} scale={[8, 1.2, 1]} color="#ffffff" intensity={1.8} onUpdate={lookAtOrigin} />
    <Lightformer position={[2, 3, -5]} scale={[9, 0.7, 1]} color="#eef2f5" intensity={2.2} onUpdate={lookAtOrigin} />
    <Lightformer position={[-6, 0, 1]} scale={[3, 3, 1]} color="#ffffff" intensity={0.65} onUpdate={lookAtOrigin} />
  </Environment>;
});

export function EngineCanvas(props: EngineCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [frozenSize, setFrozenSize] = useState<{ width: number; height: number }>();
  useLayoutEffect(() => {
    if (props.mode !== "hidden" || !canvas.current) return;
    const { width, height } = canvas.current.getBoundingClientRect();
    setFrozenSize({ width, height });
  }, [props.mode]);
  return (
    <Canvas
      ref={canvas}
      className="rs-engine-canvas"
      style={props.mode === "hidden" ? frozenSize : undefined}
      dpr={[1, 1.5]}
      frameloop={props.mode === "hidden" ? "never" : "demand"}
      camera={{ position: [-8, 3.2, 14.5], fov: 30, near: 0.05, far: 100 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.AgXToneMapping;
        gl.toneMappingExposure = 1.12;
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.localClippingEnabled = true;
      }}
      onPointerMissed={() => props.mode === "explore" && props.phase === "idle" && props.onSelect?.(null)}
    >
      <StudioLighting />
      <Suspense fallback={null}>
        <SceneContents {...props} />
      </Suspense>
    </Canvas>
  );
}
