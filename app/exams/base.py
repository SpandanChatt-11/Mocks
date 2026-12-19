"""Contract every exam implements. The core (pdf.py, scoring.py, main.py, the UI)
never mentions a specific exam - to add one, subclass ExamPlugin and register it."""
import re
from abc import ABC, abstractmethod

from ..core.models import KeyEntry, ParsedPaper, Question
from ..core.pdf import build_segments, locate_questions, render_questions


class ExamPlugin(ABC):
    id = ""
    name = ""
    description = ""
    duration_min = 180
    options = ("A", "B", "C", "D")

    # How questions are found in the paper PDF (fractions of page height/width).
    anchor = re.compile(r"^Q\.\s?(\d+)\b")      # group(1) = question number
    top_frac, bottom_frac = 0.10, 0.06          # ignore running header / footer
    x_frac = (0.08, 0.93)                       # horizontal crop
    pad_top = 15                                # points above the marker to include (table border)

    @abstractmethod
    def parse_key(self, pdf_bytes: bytes) -> list[KeyEntry]:
        """Read the official answer-key PDF."""

    def skip_anchor(self, text: str) -> bool:
        """True for lines that look like question markers but are headings."""
        return False

    def negative_marks(self, e: KeyEntry) -> float:
        return 0.0

    def evaluate(self, e: KeyEntry, resp) -> tuple[str, float]:
        """-> (status, marks). status: correct | wrong | unattempted."""
        if e.free:
            return "correct", e.marks
        if e.qtype == "NAT":
            try:
                v = float(str(resp).strip())
            except ValueError:
                return "unattempted", 0.0
            ok = e.lo is not None and e.lo - 1e-9 <= v <= e.hi + 1e-9
        else:
            given = {str(x).upper() for x in (resp or [])}
            if not given:
                return "unattempted", 0.0
            ok = (len(given) == 1 and given <= set(e.answer)) if e.qtype == "MCQ" else given == set(e.answer)
        return ("correct", e.marks) if ok else ("wrong", -e.negative)

    def parse(self, paper: bytes, key: bytes, session: int | None = None) -> ParsedPaper:
        entries = self.parse_key(key)
        if not entries:
            raise ValueError("No answer-key rows were recognised. Is this the official answer key PDF?")
        warnings = []
        sessions = sorted({e.session for e in entries})
        if len(sessions) > 1:
            s = session if session in sessions else sessions[0]
            warnings.append(f"The key has several sessions {sessions}; using session {s}.")
            entries = [e for e in entries if e.session == s]
        entries.sort(key=lambda e: e.qno)
        for e in entries:
            e.negative = self.negative_marks(e)
        wanted = {e.qno for e in entries}
        anchors, pages = locate_questions(paper, self.anchor, wanted, self.skip_anchor,
                                          self.top_frac, self.bottom_frac)
        missing = sorted(wanted - {a[2] for a in anchors})
        if len(missing) == len(wanted):
            raise ValueError("No questions were found in the paper PDF. Check that paper and key belong together.")
        if missing:
            warnings.append(f"Could not locate question(s) {missing} in the paper; they will show a placeholder.")
        segs = build_segments(anchors, pages, self.top_frac, self.pad_top)
        imgs = render_questions(paper, segs, self.x_frac)
        return ParsedPaper(exam_id=self.id, exam_name=self.name, duration_min=self.duration_min,
                           options=list(self.options), key=entries, warnings=warnings,
                           questions=[Question(qno=q, image=imgs[q]) for q in sorted(imgs)])
