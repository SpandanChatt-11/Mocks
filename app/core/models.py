"""Exam-independent data model. Every exam plugin parses into these shapes."""
from typing import Any, Literal, Optional
from pydantic import BaseModel


class KeyEntry(BaseModel):
    qno: int
    qtype: Literal["MCQ", "MSQ", "NAT"]
    section: str
    marks: float
    negative: float = 0.0               # filled in by the exam plugin
    answer: list[str] = []              # option letters (MCQ: any one of them is accepted)
    lo: Optional[float] = None          # NAT range
    hi: Optional[float] = None
    free: bool = False                  # "marks to all"
    session: int = 1


class Question(BaseModel):
    qno: int
    image: str                          # data: URI of the cropped question


class ParsedPaper(BaseModel):
    exam_id: str
    exam_name: str
    duration_min: int
    options: list[str]
    key: list[KeyEntry]
    questions: list[Question]
    warnings: list[str] = []


class ScoreRequest(BaseModel):
    exam_id: str
    key: list[KeyEntry]
    responses: dict[str, Any] = {}      # qno -> ["A"] / ["A","C"] / "42.5"
    cutoff: Optional[float] = None
