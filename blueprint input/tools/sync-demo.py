"""Sync the sample assembly and its legacy test fixture without generating offers."""
from pathlib import Path
import copy
import json
import hashlib
import shutil
import zipfile

root = Path(__file__).resolve().parents[2]
package = root / "blueprint input/input-package"
manifest = json.loads((package / "manifest.json").read_text())
profile_path = root / "data/demo-products/turbofan.json"
profile = json.loads(profile_path.read_text())
template = copy.deepcopy(profile["parts"][0])
parts = []
document_lines = ["SYNTHETIC DEMO REQUIREMENTS — prepared Mechanica package " + manifest["packageVersion"] + ". All identities, supplier names and offers are fictional. Not engineering approval."]

for c in manifest["components"]:
    pid = c["componentId"].lower()
    part = copy.deepcopy(template)
    part.update(part_id=pid, name=c["name"], part_number=c["partNumber"], node_names=c["nodeIds"], quantity=1, explode=[0, 1.4, 0])
    for req in part["requirements"]:
        if req["key"] == "part_number": req["value"] = c["partNumber"]
        if req["key"] == "revision": req["value"] = c["revision"]
        quote = f"{c['name']}: {req['label']} = {req['value']}"
        req["source"] = {"document_id": "turbofan-requirements", "quote": quote}
        document_lines.append(quote)
    part["identity_source"] = part["part_number_source"] = part["requirements"][0]["source"]
    parts.append(part)

# Keep existing historical examples only for parts still in the demo. Uploads
# use their own requirements and never read this fixture.
part_ids = {part["part_id"] for part in parts}
offers = [offer for offer in profile["sample_offers"] if offer["part_id"] in part_ids]
profile.update(parts=parts, sample_offers=offers)
profile["documents"][0]["text"] = "\n".join(document_lines)
profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
archive = root / "blueprint input/mechanica-input-package.zip"
with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
    for path in sorted(package.iterdir()):
        if path.is_file():
            info = zipfile.ZipInfo(path.name, date_time=(2026, 11, 15, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, path.read_bytes())
shutil.copy2(archive, root / "frontend/public/packages/mechanica-input-package.zip")
shutil.copy2(package / "assembly.glb", root / "frontend/public/models/mechanica-turbofan.glb")
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for entry in manifest["files"]:
        assert hashlib.sha256(z.read(entry["path"])).hexdigest() == entry["sha256"]
    report = dict(status="pass", packageVersion=manifest["packageVersion"], uploadArchive=archive.name,
                  uploadSha256=hashlib.sha256(archive.read_bytes()).hexdigest(), rootMembers=z.namelist(),
                  crc="pass", fileHashes="match manifest", publicCopy="identical", sourceFamilies=len(parts))
(root / "blueprint input/verification/archive-validation.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(dict(parts=len(parts), offers=len(offers), packageVersion=manifest["packageVersion"])))
