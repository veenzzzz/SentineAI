"""Automated postmortem report builder and optional ReportLab PDF exporter."""

from __future__ import annotations

from pathlib import Path
from typing import Any


def build_postmortem_sections(report: dict[str, Any]) -> list[tuple[str, str]]:
    """Build deterministic postmortem sections without inventing missing fields."""
    def _val(key: str, default: str = "Not recorded") -> str:
        raw = report.get(key)
        if raw is None or raw == "" or raw == []:
            return default
        return str(raw)

    verification = report.get("verification_result", {})
    verdict = verification.get("verdict", "Not verified") if isinstance(verification, dict) else str(verification)

    return [
        ("Incident Summary", f"ID: {_val('incident_id')} | Detected: {_val('detection_timestamp')}"),
        ("Severity", _val("severity")),
        ("Affected Services", ", ".join(report.get("affected_services", [])) or "Not recorded"),
        ("Incident Timeline", _val("timeline_summary", "See interactive timeline export for exact timestamps.")),
        ("Probable Root Cause", f"{_val('probable_root_cause')} (confidence: {_val('confidence')})"),
        ("Supporting Evidence", f"Logs: {len(report.get('log_evidence', []))} | Traces: {len(report.get('trace_evidence', []))}"),
        ("Agent Findings", _val("uncertainty_note")),
        ("Recovery Actions", _val("recommended_recovery")),
        ("Verification Result", str(verdict)),
        ("Preventive Recommendations", _val("prevention_summary", "Review runbook thresholds and add regression alerts.")),
    ]


def export_postmortem_pdf(report: dict[str, Any], output_path: Path) -> Path:
    """Export postmortem report to PDF using reportlab (install optional 'advanced' extra)."""
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas

    output_path.parent.mkdir(parents=True, exist_ok=True)
    c = canvas.Canvas(str(output_path), pagesize=letter)
    width, height = letter
    y = height - 48

    c.setFont("Helvetica-Bold", 16)
    c.drawString(40, y, f"SentinelAI Postmortem — {report.get('incident_id', 'Incident')}")
    y -= 28

    for heading, body in build_postmortem_sections(report):
        if y < 72:
            c.showPage()
            y = height - 48
        c.setFont("Helvetica-Bold", 11)
        c.drawString(40, y, heading)
        y -= 15
        c.setFont("Helvetica", 10)
        c.drawString(48, y, body[:105])
        y -= 22

    c.save()
    return output_path
