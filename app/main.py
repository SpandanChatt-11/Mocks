import asyncio
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles

from .core.models import ParsedPaper, ScoreRequest
from .core.scoring import score
from .exams import REGISTRY

MAX_BYTES = 25 * 1024 * 1024
app = FastAPI(title="Mock Exam Simulator")
_gate = asyncio.Semaphore(2)        # parsing is CPU/RAM heavy: keep free hosts alive


def plugin_or_404(exam_id: str):
    if exam_id not in REGISTRY:
        raise HTTPException(404, f"Unknown exam '{exam_id}'.")
    return REGISTRY[exam_id]


async def read_pdf(f: UploadFile, label: str) -> bytes:
    data = await f.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(413, f"{label} is larger than {MAX_BYTES // 2**20} MB.")
    if not data.startswith(b"%PDF"):
        raise HTTPException(422, f"{label} is not a PDF file.")
    return data


@app.get("/api/exams")
def exams():
    return [{"id": p.id, "name": p.name, "description": p.description,
             "duration_min": p.duration_min} for p in REGISTRY.values()]


@app.post("/api/parse", response_model=ParsedPaper)
async def parse(exam_id: str = Form(...), paper: UploadFile = File(...), key: UploadFile = File(...),
                session: int | None = Form(None)):
    plugin = plugin_or_404(exam_id)
    paper_b, key_b = await read_pdf(paper, "Question paper"), await read_pdf(key, "Answer key")
    async with _gate:
        try:
            return await run_in_threadpool(plugin.parse, paper_b, key_b, session)
        except ValueError as e:
            raise HTTPException(422, str(e))


@app.post("/api/score")
def score_attempt(req: ScoreRequest):
    return score(plugin_or_404(req.exam_id), req.key, req.responses, req.cutoff)


app.mount("/", StaticFiles(directory=Path(__file__).parent / "static", html=True), name="static")
