/* Exam-agnostic front end. Everything exam-specific (rules, parsing, scoring) lives on the server. */
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = n => Number(Number(n).toFixed(2));
const pad = n => String(n).padStart(2, "0");
const hms = s => `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;

let EXAMS = [], P = null, S = null, QMAP = {}, tick = null;   // P: parsed paper, S: attempt state

/* ---------- storage: big paper in IndexedDB, small progress in localStorage ---------- */
const idb = (mode, fn) => new Promise((res, rej) => {
  const r = indexedDB.open("mock-exam", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onerror = () => rej(r.error);
  r.onsuccess = () => {
    const q = fn(r.result.transaction("kv", mode).objectStore("kv"));
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  };
});
const idbGet = k => idb("readonly", s => s.get(k)).catch(() => null);
const idbSet = (k, v) => idb("readwrite", s => s.put(v, k)).catch(() => null);
const idbDel = k => idb("readwrite", s => s.delete(k)).catch(() => null);
const save = () => localStorage.setItem("gm_progress", JSON.stringify(S));
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const setPaper = p => { P = p; QMAP = Object.fromEntries(p.questions.map(q => [q.qno, q.image])); };

/* ---------- home ---------- */
async function home() {
  clearInterval(tick);
  const prog = lsGet("gm_progress");
  const resume = prog && await idbGet("paper");
  app.innerHTML = `<div class="wrap">
    <h1 class="brand">Mock exam simulator</h1>
    <p class="sub">Upload an official paper and its answer key, sit it in a real exam interface, and get a marked report.</p>
    ${resume ? `<div class="card banner"><span>You have an unfinished attempt.</span>
      <span><button class="btn" data-a="resume">Resume</button> <button class="btn plain" data-a="discard">Discard</button></span></div>` : ""}
    <h2 style="margin-bottom:12px">Choose an exam</h2>
    <div class="exams">${EXAMS.map(e => `<button class="exam-card" data-a="pick" data-id="${e.id}">
      <b>${esc(e.name)}</b><span>${esc(e.description)}</span></button>`).join("")}</div>
    <p class="hint" style="margin-top:20px">More exams will appear here as they are added.</p></div>`;
}

/* ---------- upload ---------- */
function uploadView(id, msg = "") {
  const ex = EXAMS.find(e => e.id === id);
  app.innerHTML = `<div class="wrap"><button class="link" data-a="home">Back to exams</button>
    <h1 class="brand" style="margin:10px 0 20px">${esc(ex.name)}: set up your paper</h1>
    ${msg}
    <form class="card" id="up" data-id="${id}">
      <label>Question paper (PDF)<input type="file" name="paper" accept="application/pdf" required></label>
      <label>Official answer key (PDF)<input type="file" name="key" accept="application/pdf" required></label>
      <div class="row2">
        <label>Cutoff marks <small>Optional. Shows whether you cleared it.</small>
          <input type="number" name="cutoff" step="0.01" min="0" placeholder="e.g. 29.5"></label>
        <label>Duration in minutes <small>Auto-submits when time ends.</small>
          <input type="number" name="duration" min="1" max="600" value="${ex.duration_min}" required></label>
      </div>
      <div><button class="btn" id="go">Prepare exam</button></div>
      <p class="hint" id="status" style="margin:0">Your files are processed to build the exam and are not stored on the server.</p>
    </form></div>`;
}

async function submitUpload(form) {
  const fd = new FormData(form);
  const cutoff = fd.get("cutoff"), duration = Math.max(1, +fd.get("duration") || 180);
  const id = form.dataset.id;
  fd.delete("cutoff"); fd.delete("duration"); fd.append("exam_id", id);
  $("#go").disabled = true; $("#status").textContent = "Reading the paper and cutting out questions. This takes 10 to 30 seconds.";
  try {
    const r = await fetch("/api/parse", { method: "POST", body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || "Could not read these files.");
    setPaper(j);
    await idbSet("paper", j);
    S = { examId: id, resp: {}, visited: [], marked: [], idx: 0, durationSec: duration * 60,
          endAt: 0, cutoff: cutoff === "" ? null : +cutoff };
    if (j.warnings.length) return warnView(j.warnings);
    startExam();
  } catch (e) {
    uploadView(id, `<div class="msg err" role="alert" style="margin-bottom:16px">${esc(e.message)}</div>`);
  }
}

function warnView(w) {
  app.innerHTML = `<div class="wrap"><h1 class="brand" style="margin-bottom:16px">Check before you start</h1>
    ${w.map(x => `<div class="msg warn" style="margin-bottom:10px">${esc(x)}</div>`).join("")}
    <p><button class="btn" data-a="start">Start exam anyway</button> <button class="btn plain" data-a="home">Cancel</button></p></div>`;
}

/* ---------- exam ---------- */
const answered = q => { const v = S.resp[q]; return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== ""; };
const status = q => S.marked.includes(q) ? (answered(q) ? "markans" : "mark") : answered(q) ? "ans-s" : S.visited.includes(q) ? "na" : "nv";
const cur = () => P.key[S.idx];
const sections = () => [...new Set(P.key.map(k => k.section))];

function startExam() {
  S.endAt = Date.now() + S.durationSec * 1000;
  S.visited = [P.key[0].qno];
  save(); examView();
}

function examView() {
  app.innerHTML = `<div class="bar"><b>${esc(P.exam_name)}</b><div class="tabs" id="tabs"></div>
      <div class="timer">Time left<span id="tm"></span></div><button class="btn" data-a="submit">Submit</button></div>
    <div class="exam"><section class="main"><div class="qhead" id="qhead"></div><div class="qimg" id="qimg"></div>
      <div class="ans" id="ans"></div>
      <div class="nav"><button class="btn" data-a="save">Save &amp; next</button>
        <button class="btn warn" data-a="mark">Mark for review &amp; next</button>
        <button class="btn plain" data-a="clear">Clear response</button><span class="grow"></span>
        <button class="btn ghost" data-a="prev">Previous</button></div></section>
      <aside class="pal" id="pal"></aside></div>`;
  drawQuestion(); drawTimer();
  clearInterval(tick); tick = setInterval(drawTimer, 1000);
}

function drawTimer() {
  const left = Math.max(0, Math.round((S.endAt - Date.now()) / 1000));
  const t = $("#tm"); if (t) { t.textContent = hms(left); t.classList.toggle("low", left <= 300); }
  if (left <= 0) finish(true);
}

function drawQuestion() {
  const e = cur();
  if (!S.visited.includes(e.qno)) S.visited.push(e.qno);
  $("#qhead").innerHTML = `<h2>Question ${e.qno}</h2><span>Section ${esc(e.section)}</span><span>${e.qtype}</span>
    <span>Marks ${fmt(e.marks)}</span><span class="neg">${e.negative ? "Wrong answer: &minus;" + fmt(e.negative) : "No negative marking"}</span>`;
  $("#qimg").innerHTML = QMAP[e.qno] ? `<img src="${QMAP[e.qno]}" alt="Question ${e.qno}">`
    : `<p class="msg warn">This question could not be located in the PDF. Open the paper separately and answer here.</p>`;
  $("#qimg").scrollTop = 0;
  const sec = e.section;
  $("#tabs").innerHTML = sections().map(s => `<button class="tab ${s === sec ? "on" : ""}" data-a="sec" data-s="${esc(s)}">${esc(s)}</button>`).join("");
  drawAnswer(); drawPalette(); save();
}

function drawAnswer() {
  const e = cur(), v = S.resp[e.qno];
  if (e.qtype === "NAT") {
    $("#ans").innerHTML = `<div class="nat"><label>Your answer<input id="nat" inputmode="decimal" autocomplete="off" value="${esc(v ?? "")}"></label>
      <div class="keypad">${[7, 8, 9, 4, 5, 6, 1, 2, 3, 0, ".", "-"].map(k => `<button data-a="key" data-k="${k}">${k}</button>`).join("")}
      <button data-a="key" data-k="bs">&#9003;</button><button data-a="key" data-k="c" style="grid-column:span 2">Clear</button></div></div>`;
  } else {
    const sel = v || [];
    $("#ans").innerHTML = `<div class="opts">${P.options.map(o => `<button class="opt ${sel.includes(o) ? "on" : ""}" data-a="opt" data-o="${o}"
      aria-pressed="${sel.includes(o)}">${o}</button>`).join("")}</div>
      <span class="hint">${e.qtype === "MSQ" ? "Select every correct option." : "Select one option."}</span>`;
  }
}

function drawPalette() {
  const counts = {}; P.key.forEach(k => { const s = status(k.qno); counts[s] = (counts[s] || 0) + 1; });
  const L = [["ans-s", "Answered"], ["na", "Not answered"], ["nv", "Not visited"], ["mark", "Marked"], ["markans", "Answered, marked"]];
  $("#pal").innerHTML = `<div class="legend">${L.map(([c, t]) => `<div><span class="dot ${c}">${counts[c] || 0}</span>${t}</div>`).join("")}</div>` +
    sections().map(s => `<h3>Section ${esc(s)}</h3><div class="grid">${P.key.map((k, i) => k.section !== s ? "" :
      `<button class="q ${status(k.qno)} ${i === S.idx ? "cur" : ""}" data-a="go" data-i="${i}">${k.qno}</button>`).join("")}</div>`).join("");
}

function go(i) { S.idx = Math.min(Math.max(i, 0), P.key.length - 1); drawQuestion(); }
function setResp(v) {
  const q = cur().qno;
  if (v === null || v === "" || (Array.isArray(v) && !v.length)) delete S.resp[q]; else S.resp[q] = v;
  save(); drawAnswer(); drawPalette();
}

/* ---------- submit & result ---------- */
async function finish(auto = false) {
  if (!auto) {
    const n = P.key.filter(k => answered(k.qno)).length;
    if (!confirm(`Submit now?\n\nAnswered: ${n}\nNot answered: ${P.key.length - n}\nMarked for review: ${S.marked.length}`)) return;
  }
  clearInterval(tick); tick = null;
  const used = Math.min(S.durationSec, Math.round(S.durationSec - (S.endAt - Date.now()) / 1000));
  app.innerHTML = `<div class="wrap"><p>Marking your paper...</p></div>`;
  try {
    const r = await fetch("/api/score", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exam_id: S.examId, key: P.key, responses: S.resp, cutoff: S.cutoff }) });
    if (!r.ok) throw new Error("Scoring failed");
    const res = { R: await r.json(), used, name: P.exam_name };
    localStorage.setItem("gm_result", JSON.stringify(res)); localStorage.removeItem("gm_progress");
    resultView(res);
  } catch (e) {
    app.innerHTML = `<div class="wrap"><div class="msg err">Could not mark the paper: ${esc(e.message)}. Your answers are saved.</div>
      <p><button class="btn" data-a="retry">Try again</button></p></div>`;
  }
}

async function resultView({ R, used, name }) {
  if (!P) { const p = await idbGet("paper"); if (p) setPaper(p); }
  const st = { correct: ["ok", "Correct"], wrong: ["bad", "Wrong"], unattempted: ["un", "Unattempted"] };
  const cut = R.cutoff == null ? "" : `<div class="msg ${R.cleared ? "" : "err"}" style="margin:16px 0;${R.cleared ? "background:#e5f5ec;border-color:#9fd2b5;color:#1d6b40" : ""}">
    ${R.cleared ? `Cutoff cleared. You scored ${fmt(R.total)} against a cutoff of ${fmt(R.cutoff)}, ${fmt(R.total - R.cutoff)} above.`
                : `Below cutoff. You scored ${fmt(R.total)} against a cutoff of ${fmt(R.cutoff)}, ${fmt(R.cutoff - R.total)} short.`}</div>`;
  app.innerHTML = `<div class="wrap"><h1 class="brand" style="margin-bottom:16px">${esc(name)} result</h1>
    <div class="card"><div class="score"><div class="big">${fmt(R.total)} <small>/ ${fmt(R.max)}</small></div>
      <div class="stat"><b>${R.correct}</b><span>Correct</span></div><div class="stat"><b>${R.wrong}</b><span>Wrong</span></div>
      <div class="stat"><b>${R.unattempted}</b><span>Unattempted</span></div><div class="stat"><b>${hms(used)}</b><span>Time used</span></div></div>${cut}</div>
    <h2 class="sect">Section-wise</h2><div class="tablewrap"><table><tr><th>Section</th><th class="n">Marks</th><th class="n">Out of</th>
      <th class="n">Correct</th><th class="n">Wrong</th><th class="n">Unattempted</th></tr>
      ${R.sections.map(s => `<tr><td>${esc(s.section)}</td><td class="n">${fmt(s.score)}</td><td class="n">${fmt(s.max)}</td>
        <td class="n">${s.correct}</td><td class="n">${s.wrong}</td><td class="n">${s.unattempted}</td></tr>`).join("")}</table></div>
    <h2 class="sect">Question-wise</h2>
    <div class="chips">${[["all", "All"], ["correct", "Correct"], ["wrong", "Wrong"], ["unattempted", "Unattempted"]].map(([f, t], i) =>
      `<button class="chip ${i ? "" : "on"}" data-a="filter" data-f="${f}">${t}</button>`).join("")}</div>
    <div class="tablewrap"><table id="qt"><tr><th>Q</th><th>Section</th><th>Type</th><th>Result</th><th>Your answer</th><th>Correct answer</th><th class="n">Marks</th></tr>
      ${R.questions.map(q => `<tr class="q-row" data-a="detail" data-q="${q.qno}" data-s="${q.status}"><td>${q.qno}</td><td>${esc(q.section)}</td><td>${q.qtype}</td>
        <td><span class="pill ${st[q.status][0]}">${st[q.status][1]}</span></td><td>${esc(q.your || "-")}</td><td>${esc(q.correct)}</td>
        <td class="n">${q.delta > 0 ? "+" : ""}${fmt(q.delta)} / ${fmt(q.marks)}</td></tr>`).join("")}</table></div>
    <p class="hint">Select a row to see the question.</p>
    <p style="margin-top:20px"><button class="btn" data-a="again">Start a new attempt</button></p></div>`;
}

/* ---------- events ---------- */
const actions = {
  home, pick: t => uploadView(t.dataset.id),
  start: startExam,
  retry: () => finish(true),
  async resume() {
    setPaper(await idbGet("paper")); S = lsGet("gm_progress");
    if (!S) return home();
    examView();
  },
  async discard() { localStorage.removeItem("gm_progress"); await idbDel("paper"); home(); },
  async again() { localStorage.removeItem("gm_result"); await idbDel("paper"); P = S = null; home(); },
  submit: () => finish(false),
  save() { S.marked = S.marked.filter(q => q !== cur().qno); go(S.idx + 1); },
  mark() { if (!S.marked.includes(cur().qno)) S.marked.push(cur().qno); go(S.idx + 1); },
  clear: () => setResp(null),
  prev: () => go(S.idx - 1),
  go: t => go(+t.dataset.i),
  sec: t => go(P.key.findIndex(k => k.section === t.dataset.s)),
  opt(t) {
    const e = cur(), o = t.dataset.o, v = S.resp[e.qno] || [];
    if (e.qtype === "MCQ") setResp(v[0] === o ? null : [o]);
    else setResp(v.includes(o) ? v.filter(x => x !== o) : [...v, o].sort());
  },
  key(t) {
    const k = t.dataset.k, v = String(S.resp[cur().qno] ?? "");
    setResp(k === "c" ? "" : k === "bs" ? v.slice(0, -1) : v + k);
  },
  filter(t) {
    document.querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === t));
    document.querySelectorAll("#qt tr.detail").forEach(r => r.remove());
    document.querySelectorAll("#qt tr.q-row").forEach(r => r.hidden = t.dataset.f !== "all" && r.dataset.s !== t.dataset.f);
  },
  detail(t) {
    const nx = t.nextElementSibling;
    if (nx && nx.classList.contains("detail")) return nx.remove();
    const img = QMAP[t.dataset.q];
    t.insertAdjacentHTML("afterend", `<tr class="detail"><td colspan="7">${img ? `<img src="${img}" alt="">` : "Question image unavailable."}</td></tr>`);
  },
};

app.addEventListener("click", ev => {
  const t = ev.target.closest("[data-a]");
  if (t && actions[t.dataset.a]) actions[t.dataset.a](t);
});
app.addEventListener("submit", ev => { ev.preventDefault(); submitUpload(ev.target); });
app.addEventListener("input", ev => {
  if (ev.target.id !== "nat") return;
  const v = ev.target.value.replace(/[^0-9.\-]/g, "");
  S.resp[cur().qno] = v; if (v === "") delete S.resp[cur().qno];
  save(); drawPalette();
});
addEventListener("beforeunload", ev => { if (tick) { ev.preventDefault(); ev.returnValue = ""; } });

(async () => {
  EXAMS = await fetch("/api/exams").then(r => r.json());
  const res = lsGet("gm_result");
  if (res) resultView(res); else home();
})();
