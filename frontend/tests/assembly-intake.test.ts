import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import { packageCitations, packageParts } from "../src/studio/api.ts";
import { readDesignPackage } from "../src/studio/data/package.ts";
import { buildGraph, type FlowSnapshot } from "../src/studio/flow/model.ts";

function archive({ badChecksum = false, foreignPart = false, missingNode = false, missingKind = false, invalidMaterial = false } = {}) {
  const component = {
    componentId: "Pump-R1", partNumber: "P777", revision: "H", name: "Pump rotor", assemblyQuantity: 4,
    parentAssemblyId: "pump", nodeIds: [missingNode ? "wrong" : "rotor"], requirementSet: "rotor-spec",
  };
  const b = strToU8(JSON.stringify({ nodes: [{ mesh: 0, extras: { stableId: "rotor" } }] }));
  const bin = new Uint8Array(20 + b.length);
  const view = new DataView(bin.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(12, b.length, true);
  bin.set(b, 20);
  const files = {
    "rotor.glb": bin,
    "requirements.json": strToU8(JSON.stringify({ sets: [{
      id: "rotor-spec", componentId: foreignPart ? "other" : "Pump-R1", partNumber: "P777", revision: "H",
      condition: "refurbished", materialGrade: invalidMaterial ? {} : "316L",
      mandatoryChecks: [{id: "inspection", kind: missingKind ? undefined : "document_review", requiredEvidence: "Inspection report"}],
    }] })),
  };
  const manifest = { packageId: "any-new-package", displayName: "Pump", geometry: { file: "rotor.glb" }, components: [component],
    files: Object.entries(files).map(([path, value]) => ({ path, sha256: badChecksum ? "" : createHash("sha256").update(value).digest("hex") })),
  };
  return zipSync({ ...files, "manifest.json": strToU8(JSON.stringify(manifest)) });
}

test("unregistered assemblies keep their own identity, geometry and required evidence", async () => {
  const pkg = await readDesignPackage(archive(), () => {});
  URL.revokeObjectURL(pkg.glbUrl);
  const cite = packageCitations("doc-test", await pkg.documents.requirements.text());
  const [part] = packageParts(pkg, cite);
  assert.equal(part.part_id, "Pump-R1");
  assert.equal(part.part_number, "P777");
  assert.equal(part.quantity, 4);
  assert.deepEqual(part.requirements.map(r => r.value), ["H", "refurbished", "316L", "Inspection report"]);
  assert.deepEqual(part.requirements[2].source, { document_id: "doc-test", quote: '"materialGrade":"316L"' });
  assert.equal(cite("revision", "unlisted"), undefined);
  assert.equal(pkg.assemblyTree[0].componentId, part.part_id);
  assert.equal(pkg.geometry.meshOccurrences, 1);
  assert.equal(JSON.parse(await pkg.documents.manifest.text()).packageId, pkg.packageId);
});

test("inconsistent evidence does not reach confirmation", async () => {
  await assert.rejects(readDesignPackage(archive({missingKind:true}), () => {}), /mandatory checks/);
  await assert.rejects(readDesignPackage(archive({invalidMaterial:true}), () => {}), /mandatory checks/);
  await assert.rejects(readDesignPackage(archive({badChecksum:true}), () => {}), /checksum/);
  await assert.rejects(readDesignPackage(archive({foreignPart:true}), () => {}), /identity/);
  await assert.rejects(readDesignPackage(archive({missingNode:true}), () => {}), /geometry/);
});

test("the workflow never asserts a supplier, price, location or delivery from a missing search", () => {
  const input = {
    stage: "shortlist", part: { name: "Rotor", partNumber: "P777", revision: "H" }, partId: "Pump-R1",
    need: { quantity: 3, destination: "Warehouse", requiredBy: "2027-01-01" },
    project: { documents: [], research: [], selections: {}, capabilities: { supplier_discovery: "manual_sources" } },
  } as unknown as FlowSnapshot;
  const { nodes } = buildGraph(input);
  assert.equal(nodes.find(n => n.id === "discover")?.status, "skipped");
  assert.equal(nodes.filter(n => n.candidate).length, 0);
  assert.equal(nodes.find(n => n.id === "choose")?.status, "waiting");
  assert.ok(!nodes.some(n => ["send","reply","rank"].includes(n.id)));
});
