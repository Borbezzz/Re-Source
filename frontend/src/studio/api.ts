import { productApi } from "../product-flow/client.ts";
import type { ProductPart, ProductProject, ProductRequirement } from "../product-flow/types.ts";
import type { DesignPackage } from "./data/package.ts";

// Index literal fields, including the original whitespace, so Saved work can link back to the file.
// Derived instructions (for example a comparison of two fields) do not get a fabricated quote.
export function packageCitations(documentId: string, text: string) {
  const fields = new Map<string, string>();
  for (const match of text.matchAll(/"([a-zA-Z]+)"\s*:\s*"([^"\\]*)"/g)) {
    if (match[0].length <= 2000) fields.set(JSON.stringify([match[1], match[2]]), match[0]);
  }
  return (key: string, value: string) => {
    const quote = fields.get(JSON.stringify([key, value]));
    return quote ? { document_id: documentId, quote } : undefined;
  };
}

function readable(field: string) {
  return field.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

export function packageParts(pkg: Pick<DesignPackage, "components" | "requirements">, cite?: ReturnType<typeof packageCitations>): ProductPart[] {
  return pkg.components.map(component => {
    const set = pkg.requirements.find(r => r.id === component.requirementSet)!;
    const requirements: ProductRequirement[] = [];
    function add(key: string, label: string, value?: string | null, field = key) {
      if (!value?.trim()) return;
      requirements.push({ key, label, value, source: cite?.(field, value), status: "confirmed" });
    }
    add("revision", "Revision", set.revision);
    add("condition", "Condition", set.condition);
    add("material", "Material", set.materialGrade, "materialGrade");
    add("tolerances", "Manufacturing tolerances", set.manufacturingTolerances, "manufacturingTolerances");
    set.mandatoryChecks.forEach((check, index) => {
      const fields = check.fields?.map(readable).join(", ");
      const target = check.against?.split(".").map(readable).join(" ");
      add(`check_${index}`, readable(check.id),
        check.requiredEvidence || [readable(check.kind), fields, target].filter(Boolean).join(" · "), "requiredEvidence");
    });
    return {
      part_id: component.componentId, name: component.name, quantity: component.assemblyQuantity,
      part_number: component.partNumber, requirements, status: "confirmed",
      // Stable IDs map the browser's GLB. The saved project has no server-side GLB until one is uploaded.
      node_names: [],
    };
  });
}

/** Save only after review. Preserve both originals so the buyer can revisit the source in Saved work. */
export async function confirmAssembly(pkg: DesignPackage): Promise<ProductProject> {
  const project = await productApi.create({ name: pkg.displayName });
  const id = project.project_id;
  await productApi.upload(id, pkg.documents.manifest, "blueprint");
  const saved = await productApi.upload(id, pkg.documents.requirements, "requirements");
  const source = saved.documents.find(d => d.kind === "requirements")!;
  const cite = packageCitations(source.document_id, await pkg.documents.requirements.text());
  return productApi.parts(id, packageParts(pkg, cite), true, saved.version);
}
