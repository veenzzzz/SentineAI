"""Self-learning incident knowledge base schema (PostgreSQL + Qdrant) and retrieval."""

from __future__ import annotations

import json
import math
import re
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, Field

POSTGRES_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS incident_knowledge (
    kb_id TEXT PRIMARY KEY,
    incident_id TEXT NOT NULL,
    title TEXT NOT NULL,
    affected_services JSONB NOT NULL,
    root_cause TEXT NOT NULL,
    supporting_evidence JSONB NOT NULL,
    recovery_action TEXT NOT NULL,
    verification_verdict TEXT NOT NULL,
    prevention_recommendations JSONB NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
""".strip()


class IncidentKnowledgeRecord(BaseModel):
    """Structured record stored in PostgreSQL and indexed via embeddings in Qdrant."""

    kb_id: str
    incident_id: str
    title: str
    affected_services: list[str]
    root_cause: str
    supporting_evidence: list[str] = Field(default_factory=list)
    recovery_action: str
    verification_verdict: str
    prevention_recommendations: list[str] = Field(default_factory=list)
    recorded_at: datetime = Field(default_factory=lambda: datetime.now(tz=UTC))


def _tokenize(text: str) -> set[str]:
    return {t for t in re.split(r"[^a-z0-9_-]+", text.lower()) if len(t) >= 3}


class InMemoryKnowledgeStore:
    """Lightweight deterministic fallback store mirroring Qdrant semantic search contracts."""

    def __init__(self) -> None:
        self._records: list[IncidentKnowledgeRecord] = []

    def add(self, record: IncidentKnowledgeRecord) -> None:
        self._records.insert(0, record)

    def list_all(self) -> list[IncidentKnowledgeRecord]:
        return list(self._records)

    def search_similar(self, query: str, top_k: int = 3) -> list[dict[str, Any]]:
        q_tokens = _tokenize(query)
        if not q_tokens:
            return []
        ranked: list[dict[str, Any]] = []
        for rec in self._records:
            corpus = f"{rec.title} {rec.root_cause} {' '.join(rec.affected_services)} {rec.recovery_action} {' '.join(rec.supporting_evidence)}"
            d_tokens = _tokenize(corpus)
            shared = sorted(q_tokens & d_tokens)
            if not shared:
                continue
            score = len(shared) / math.sqrt(max(1, len(q_tokens)) * max(1, len(d_tokens)))
            ranked.append(
                {
                    "record": rec,
                    "similarity_score": round(min(1.0, score), 3),
                    "shared_terms": shared,
                    "note": "Re-verify current telemetry independently before applying any historical fix.",
                }
            )
        ranked.sort(key=lambda item: float(item["similarity_score"]), reverse=True)
        return ranked[:top_k]


class PostgresKnowledgeStore:
    """PostgreSQL persistence adapter using parameterized psycopg queries (optional extra)."""

    def __init__(self, dsn: str) -> None:
        self._dsn = dsn

    def ensure_schema(self) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(POSTGRES_SCHEMA_SQL)
            conn.commit()

    def add(self, record: IncidentKnowledgeRecord) -> None:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO incident_knowledge (
                    kb_id, incident_id, title, affected_services, root_cause,
                    supporting_evidence, recovery_action, verification_verdict,
                    prevention_recommendations, recorded_at
                ) VALUES (%s, %s, %s, %s::jsonb, %s, %s::jsonb, %s, %s, %s::jsonb, %s)
                ON CONFLICT (kb_id) DO NOTHING
                """,
                (
                    record.kb_id,
                    record.incident_id,
                    record.title,
                    json.dumps(record.affected_services),
                    record.root_cause,
                    json.dumps(record.supporting_evidence),
                    record.recovery_action,
                    record.verification_verdict,
                    json.dumps(record.prevention_recommendations),
                    record.recorded_at,
                ),
            )
            conn.commit()

    def list_recent(self, limit: int = 25) -> list[IncidentKnowledgeRecord]:
        import psycopg

        with psycopg.connect(self._dsn) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT kb_id, incident_id, title, affected_services, root_cause,
                       supporting_evidence, recovery_action, verification_verdict,
                       prevention_recommendations, recorded_at
                FROM incident_knowledge
                ORDER BY recorded_at DESC
                LIMIT %s
                """,
                (max(1, min(100, limit)),),
            )
            rows = cur.fetchall()

        return [
            IncidentKnowledgeRecord(
                kb_id=row[0],
                incident_id=row[1],
                title=row[2],
                affected_services=row[3],
                root_cause=row[4],
                supporting_evidence=row[5],
                recovery_action=row[6],
                verification_verdict=row[7],
                prevention_recommendations=row[8],
                recorded_at=row[9],
            )
            for row in rows
        ]


class QdrantKnowledgeStore:
    """Qdrant vector store adapter for semantic incident retrieval (optional extra)."""

    def __init__(self, url: str, collection_name: str = "sentinel_incidents", vector_size: int = 768) -> None:
        self._url = url
        self._collection_name = collection_name
        self._vector_size = vector_size

    def ensure_collection(self) -> None:
        from qdrant_client import QdrantClient
        from qdrant_client.models import Distance, VectorParams

        client = QdrantClient(url=self._url)
        existing = {c.name for c in client.get_collections().collections}
        if self._collection_name not in existing:
            client.create_collection(
                collection_name=self._collection_name,
                vectors_config=VectorParams(size=self._vector_size, distance=Distance.COSINE),
            )

    def upsert_embedding(
        self,
        record: IncidentKnowledgeRecord,
        embedding: list[float],
    ) -> None:
        from qdrant_client import QdrantClient
        from qdrant_client.models import PointStruct

        client = QdrantClient(url=self._url)
        client.upsert(
            collection_name=self._collection_name,
            points=[
                PointStruct(
                    id=record.kb_id,
                    vector=embedding,
                    payload=record.model_dump(mode="json"),
                )
            ],
        )

    def search_embedding(self, embedding: list[float], top_k: int = 3) -> list[dict[str, Any]]:
        from qdrant_client import QdrantClient

        client = QdrantClient(url=self._url)
        hits = client.search(
            collection_name=self._collection_name,
            query_vector=embedding,
            limit=max(1, min(20, top_k)),
        )
        return [
            {
                "score": round(float(hit.score), 3),
                "payload": hit.payload,
                "note": "Re-verify current telemetry independently before applying any historical fix.",
            }
            for hit in hits
        ]
