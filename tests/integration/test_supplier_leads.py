"""Buyer sources are real project inputs, independent of Linkup and demo catalogs."""
from types import SimpleNamespace

import pytest

from recovery.domain.errors import DomainError
from recovery.services import product_workers


def reviewed(svc):
    pid = svc.products.create(name="Pump skid")["project_id"]
    part = {"part_id": "Rotor-X", "name": "Impeller", "part_number": "A-435", "quantity": 3,
            "requirements": [{"key": "material", "label": "Material", "value": "316L"}]}
    return svc.products.review(pid, [part], True)


def add(svc, p, url="https://parts.example.org/impellers"):
    return svc.products.add_lead(p["project_id"], "Rotor-X", "Rotor Works", url,
                                 "Check stainless range", p["input_version"])


def test_user_source_to_reviewed_rfq_has_no_invented_facts_or_receipt(svc):
    p = reviewed(svc)
    pid = p["project_id"]
    job, = add(svc, p)["research"]
    candidate, = job["candidates"]
    assert job["mode"] == "live" and not job["providers_used"]
    assert candidate["data_origin"] == "buyer_provided"
    assert candidate["price"] is candidate["country"] is candidate["lead_time_days"] is candidate["retrieved_at"] is None
    assert candidate["evidence"][0]["status"] == "unknown"
    with pytest.raises(DomainError, match="already listed"):
        add(svc, p)
    svc.products.select_candidate(pid, "Rotor-X", candidate["candidate_id"])
    packet = svc.products.build_package(pid)["package"]
    assert packet["approval_scope"] == "draft_review"
    text = packet["items"][0]["rfq_text"]
    assert all(value in text for value in ("A-435", "Rotor Works", "316L", "3 units"))
    svc.products.approve_package(pid, True, packet["package_id"])
    with pytest.raises(DomainError, match="prepared demo"):
        svc.products.simulate_package(pid, packet["package_id"])
    assert svc.products.get(pid)["package"]["receipt"] is None
    updated = svc.products.review(pid, p["parts"], True)
    assert not updated["research"] and not updated["package"]
    with pytest.raises(DomainError, match="specification changed"):
        add(svc, p)


def test_manual_leads_survive_live_refresh_and_retain_separate_provenance(svc, monkeypatch):
    p = reviewed(svc)
    pid = p["project_id"]
    manual = add(svc, p)["research"][0]["candidates"][0]
    jobs = []
    monkeypatch.setattr(svc.products, "_dispatch", jobs.append)
    result = {"ok": True, "retrieved_at": "2026-03-01T10:00:00Z",
              "results": [{"url": "https://supplier.example.org/316", "title": "Cast impellers", "snippet": "316L"}]}
    monkeypatch.setattr(product_workers, "linkup", SimpleNamespace(available=True, search=lambda *a, **k: result))
    for success in [True, False]:
        result["ok"] = success
        svc.products.investigate(pid, ["Rotor-X"], "live")
        with pytest.raises(DomainError, match="Wait"):
            add(svc, p)
        svc.jobs._perform(svc.store.kv_get(f"job:{jobs.pop()}"))
        job, = svc.products.get(pid)["research"]
        assert job["status"] == "complete" and job["candidates"][-1] == manual
        if success:
            assert job["candidates"][0]["data_origin"] == "public_web"
            assert job["candidates"][0]["retrieved_at"] == result["retrieved_at"]
            assert "linkup" in job["providers_used"]
        else:
            assert job["error"] and job["candidates"] == [manual]


@pytest.mark.parametrize("url", ["file:///tmp/x", "javascript:void(0)", "https://user:pass@company.com",
                                 "https://", "https://example.org:bad", "https://a b.com"])
def test_supplier_sources_require_a_navigable_web_page(svc, url):
    with pytest.raises(DomainError, match="HTTP"):
        add(svc, reviewed(svc), url)
