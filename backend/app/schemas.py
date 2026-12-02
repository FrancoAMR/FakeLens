from enum import StrEnum
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class AnalysisLabel(StrEnum):
    SUPPORTED = "supported"
    REFUTED_MISLEADING = "refuted_misleading"
    INSUFFICIENT = "insufficient"


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim: Annotated[str, Field(min_length=1, max_length=2_000)]
    source: str = Field(default="manual", pattern="^manual$")
    language: str = Field(default="es", pattern="^es$")

    @field_validator("claim")
    @classmethod
    def claim_must_contain_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("La afirmación no puede estar vacía.")
        return normalized


class AnalyzeResponse(BaseModel):
    request_id: UUID
    model: str
    label: AnalysisLabel
    score: float | None = Field(ge=0, le=1)
    score_calibrated: bool = False
    explanation: str | None = None
    evidence: list[str] = Field(default_factory=list)
    limitations: list[str]
