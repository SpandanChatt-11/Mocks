from .models import KeyEntry


def fmt_key(e: KeyEntry) -> str:
    if e.free:
        return "Marks to all"
    if e.qtype == "NAT":
        return f"{e.lo:g}" if e.lo == e.hi else f"{e.lo:g} to {e.hi:g}"
    return " or ".join(e.answer) if e.qtype == "MCQ" else ", ".join(e.answer)


def fmt_resp(resp) -> str:
    if isinstance(resp, list):
        return ", ".join(resp)
    return "" if resp is None else str(resp)


def score(plugin, entries: list[KeyEntry], responses: dict, cutoff=None) -> dict:
    rows, secs = [], {}
    for e in entries:
        resp = responses.get(str(e.qno))
        status, delta = plugin.evaluate(e, resp)
        rows.append({"qno": e.qno, "section": e.section, "qtype": e.qtype, "marks": e.marks,
                     "status": status, "delta": round(delta, 4),
                     "your": fmt_resp(resp), "correct": fmt_key(e)})
        s = secs.setdefault(e.section, {"section": e.section, "score": 0.0, "max": 0.0,
                                        "correct": 0, "wrong": 0, "unattempted": 0})
        s["score"] += delta
        s["max"] += e.marks
        s[status] += 1
    total = round(sum(r["delta"] for r in rows), 2)
    mx = round(sum(e.marks for e in entries), 2)
    for s in secs.values():
        s["score"], s["max"] = round(s["score"], 2), round(s["max"], 2)
    count = lambda k: sum(r["status"] == k for r in rows)
    return {"total": total, "max": mx, "cutoff": cutoff,
            "cleared": None if cutoff is None else total >= cutoff,
            "correct": count("correct"), "wrong": count("wrong"), "unattempted": count("unattempted"),
            "sections": list(secs.values()), "questions": rows}
