"""GATE: key table rows look like  `27 1 NAT MA 96 to 96 1`  and `23 1 MSQ MA A;C;D 1`."""
import re

from ..core.models import KeyEntry
from ..core.pdf import text_lines
from .base import ExamPlugin

ROW = re.compile(r"^(\d+)\s+(\d+)\s+(MCQ|MSQ|NAT)\s+(\S+)\s+(.+?)\s+(\d+(?:\.\d+)?)$")
RANGE = re.compile(r"^(-?\d*\.?\d+)\s*to\s*(-?\d*\.?\d+)$", re.I)


class Gate(ExamPlugin):
    id = "gate"
    name = "GATE"
    description = "Graduate Aptitude Test in Engineering - official question paper and answer key (any subject)."
    duration_min = 180

    def skip_anchor(self, text):
        # "Q.1 – Q.5 Carry ONE mark Each" is a section heading, not a question
        return "Carry" in text or bool(re.search(r"Q\.\s?\d+\s*[–-]\s*Q\.", text))

    def negative_marks(self, e):
        # MCQ: 1/3 of the question's marks. MSQ and NAT: none.
        return round(e.marks / 3, 4) if e.qtype == "MCQ" else 0.0

    def parse_key(self, pdf_bytes):
        out = []
        for line in text_lines(pdf_bytes):
            m = ROW.match(line.strip())
            if not m:
                continue
            qno, sess, qt, sec, key, marks = m.groups()
            e = KeyEntry(qno=int(qno), session=int(sess), qtype=qt, section=sec, marks=float(marks))
            key = key.strip()
            if key.upper() == "MTA":                      # marks to all
                e.free = True
            elif qt == "NAT":
                r = RANGE.match(key)
                if not r:
                    continue
                e.lo, e.hi = float(r.group(1)), float(r.group(2))
            else:
                e.answer = [x.strip().upper() for x in key.split(";") if x.strip()]
            out.append(e)
        return out
