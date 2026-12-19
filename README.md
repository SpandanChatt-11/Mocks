# Mock Exam Simulator (GATE first)

Upload an official question paper PDF and its answer-key PDF, sit it in an exam-style interface
(timer, question palette, mark for review), then get marks with section-wise and question-wise analysis.
No login. Nothing is stored on the server; the paper lives in your browser (IndexedDB) so a refresh
does not lose an attempt.

## Run locally

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```
Open http://localhost:8000. Parsing a 49-page paper takes about 10 seconds.

## How it is organised

```
app/
  main.py            API: GET /api/exams, POST /api/parse, POST /api/score; serves the UI
  core/              exam-independent: models, PDF cropping, score aggregation
  exams/base.py      ExamPlugin contract (key parsing, negative marking, evaluation, layout)
  exams/gate.py      everything GATE-specific (about 50 lines)
  exams/__init__.py  REGISTRY: the only place exams are listed
  static/            vanilla JS UI; reads exam names, durations and options from the API
```

Questions are not text-extracted. The question marker (`Q.12`) is located and that region of the page is
cropped as an image, so equations and figures always render correctly.

## Adding another exam (UPSC Prelims, NET, SSC, RBI...)

1. Create `app/exams/upsc_prelims.py` with a class extending `ExamPlugin`.
2. Implement `parse_key(pdf_bytes) -> list[KeyEntry]` for that exam's key format.
3. Set `anchor` (regex for the question marker), `negative_marks()` (for example `marks / 3`),
   and the layout fractions if headers and footers differ. Override `evaluate()` only for unusual rules.
4. Add it to the tuple in `app/exams/__init__.py`.

The home page, upload form, exam screen, scoring API and result page need no changes.

## Free deployment for testing with friends (free tiers change, so check current limits)

**A. Hugging Face Spaces (Docker).** Create a Space with SDK Docker, push this folder, and add this
header at the very top of the Space's `README.md`:
```
---
title: Mock Exam Simulator
sdk: docker
app_port: 7860
---
```
The included `Dockerfile` already listens on port 7860. Free Spaces pause after a period of inactivity
and wake on the next visit.

**B. Render.** Push to GitHub, create a Web Service, runtime Python, build command
`pip install -r requirements.txt`, start command
`uvicorn app.main:app --host 0.0.0.0 --port $PORT`, instance type Free. Free services sleep when idle,
so the first request after a pause is slow.

**C. Zero-deploy sharing from your laptop.** With the app running locally, run
`cloudflared tunnel --url http://localhost:8000` (install cloudflared first) and send friends the
`trycloudflare.com` URL it prints. Works only while your laptop is on.

If a free host runs out of memory while parsing, lower `scale=2.0` to `1.5` in `render_questions`
(`app/core/pdf.py`).

## Limits to know about

- Keys with several sessions are handled by picking the first session (a `session` form field exists in the API).
- Marks-to-all (`MTA`) rows are awarded to everyone.
- No server-side rate limiting beyond a size limit and two parses at a time. Add it before going public.
