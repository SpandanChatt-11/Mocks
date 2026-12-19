from .gate import Gate

# To add an exam: write app/exams/<name>.py (subclass ExamPlugin) and list it here.
REGISTRY = {p.id: p for p in (Gate(),)}
