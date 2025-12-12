import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";

// 간단한 타입 정의
const VERSION = 2;
const LS_KEY = "ailey_9g_dashboard_v2";

const SUBJECTS = [
  { key: "admin", name: "행정법", color: "from-indigo-500 to-blue-500" },
  { key: "history", name: "한국사", color: "from-rose-500 to-orange-500" },
  { key: "edu", name: "교육학", color: "from-emerald-500 to-teal-500" },
  { key: "kor", name: "국어", color: "from-fuchsia-500 to-pink-500" },
  { key: "eng", name: "영어", color: "from-amber-500 to-yellow-500" },
];

const ERR_KEYS = ["concept", "memory", "mistake", "time"];
const W_STAGES = ["D1", "D3", "D7"];

const PRESETS = { questions: 25, minutes: 120 };

function todayISO() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function addDaysISO(iso, days) {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function pct(num, den) {
  if (!den) return 0;
  return Math.round((num / den) * 100);
}

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed.version) parsed.version = 1;
    return parsed;
  } catch {
    return null;
  }
}

function saveState(state) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

function migrateState(raw) {
  if (!raw) return { version: VERSION, logs: [], wQueue: [], lastInput: null };
  const next = { ...raw };
  if (!next.logs) next.logs = [];
  if (!next.wQueue) next.wQueue = [];
  if (!next.lastInput) next.lastInput = null;
  next.version = VERSION;
  return next;
}

function createWItems(subject, count, date, sourceId) {
  const base = [];
  for (let i = 0; i < count; i++) {
    W_STAGES.forEach((stage, idx) => {
      base.push({
        id: uid(),
        subject,
        stage,
        sourceId,
        due: addDaysISO(date, idx === 0 ? 1 : idx === 1 ? 3 : 7),
        status: "pending",
      });
    });
  }
  return base;
}

function progressWItem(item, success) {
  if (!success) {
    return { ...item, stage: "D1", due: addDaysISO(todayISO(), 1), status: "pending" };
  }
  const idx = W_STAGES.indexOf(item.stage);
  if (idx === W_STAGES.length - 1) {
    return { ...item, status: "done" };
  }
  const nextStage = W_STAGES[idx + 1];
  const add = nextStage === "D3" ? 2 : 4;
  return { ...item, stage: nextStage, due: addDaysISO(todayISO(), add), status: "pending" };
}

function computeStats(logs) {
  const bySubject = {};
  SUBJECTS.forEach((s) => {
    bySubject[s.key] = { q: 0, c: 0, m: 0, err: { concept: 0, memory: 0, mistake: 0, time: 0 }, w: 0 };
  });
  logs.forEach((l) => {
    const t = bySubject[l.subject] || bySubject.admin;
    t.q += Number(l.questions || 0);
    t.c += Number(l.correct || 0);
    t.m += Number(l.minutes || 0);
    t.w += Number(l.labels?.W || 0);
    ERR_KEYS.forEach((k) => (t.err[k] += Number(l.errors?.[k] || 0)));
  });
  return bySubject;
}

function buildPlan(logs, wQueue) {
  const today = todayISO();
  const stats = computeStats(logs);
  const dueW = wQueue.filter((w) => w.status === "pending" && w.due <= today);
  const plan = [];
  if (dueW.length) {
    plan.push({
      id: "w-today",
      label: "오늘 만기 W",
      detail: `${dueW.length}개 처리 (20문항 또는 30분)`,
      action: "w",
    });
  }
  const blocks = [];
  SUBJECTS.forEach((s) => {
    const st = stats[s.key];
    const priority = (100 - pct(st.c, st.q || 1)) + st.w * 2;
    blocks.push({ subject: s.key, priority });
  });
  const sorted = blocks.sort((a, b) => b.priority - a.priority);
  const selected = sorted.slice(0, 3);
  let remainingBlocks = 5;
  selected.forEach((b, idx) => {
    const count = idx === 0 ? 2 : 1;
    remainingBlocks -= count;
    plan.push({
      id: `block-${b.subject}`,
      label: `${SUBJECTS.find((s) => s.key === b.subject)?.name || b.subject} 블록`,
      detail: `${count}블록 (25문·40분 기준)` + (idx === 0 && remainingBlocks > 0 ? ` +${remainingBlocks}블록 자유` : ""),
      action: "record",
    });
  });
  if (!logs.length || logs.some((l) => l.readingRound === 1)) {
    plan.push({
      id: "mini",
      label: "미니진단(25문)",
      detail: "공부범위 20 + W 5 (주 1회)",
      action: "mini",
    });
  }
  return { plan, dueWCount: dueW.length };
}

function SummaryCard({ title, value, sub }) {
  return (
    <div className="rounded-xl bg-zinc-900 text-white p-4 shadow-sm">
      <div className="text-sm text-zinc-200">{title}</div>
      <div className="text-2xl font-semibold mt-1">{value}</div>
      {sub ? <div className="text-xs text-zinc-300 mt-1">{sub}</div> : null}
    </div>
  );
}

function ProgressBar({ value }) {
  const v = clamp(value, 0, 100);
  return (
    <div className="w-full h-2 bg-zinc-100 rounded-full overflow-hidden">
      <div className="h-full bg-zinc-900 rounded-full" style={{ width: `${v}%` }} />
    </div>
  );
}

function QuickInput({ subjects, onSave, last }) {
  const [subject, setSubject] = useState(last?.subject || subjects[0].key);
  const [questions, setQuestions] = useState(last?.questions || PRESETS.questions);
  const [minutes, setMinutes] = useState(last?.minutes || PRESETS.minutes);
  const [correct, setCorrect] = useState(last?.correct || PRESETS.questions);
  const [setType, setSetType] = useState(last?.setType || "기출");
  const [expanded, setExpanded] = useState(false);
  const [errors, setErrors] = useState(last?.errors || { concept: 0, memory: 0, mistake: 0, time: 0 });
  const [labels, setLabels] = useState(last?.labels || { v: 0, o: 0, slash: 0, W: 0, x: 0 });

  useEffect(() => {
    const c = clamp(correct, 0, questions);
    if (c !== correct) setCorrect(c);
  }, [correct, questions]);

  const autoStats = useMemo(() => {
    const q = Math.max(questions, 1);
    const c = clamp(correct, 0, q);
    const acc = pct(c, q);
    const spm = Math.round((minutes * 60) / q);
    return { acc, spm };
  }, [questions, correct, minutes]);

  function handleSave() {
    const log = {
      id: uid(),
      date: todayISO(),
      subject,
      questions: Number(questions),
      correct: clamp(Number(correct), 0, Number(questions)),
      minutes: Number(minutes),
      setType,
      errors,
      labels,
    };
    onSave(log);
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {subjects.map((s) => (
          <button
            key={s.key}
            onClick={() => setSubject(s.key)}
            className={`px-3 py-2 rounded-full text-sm font-semibold whitespace-nowrap border ${subject === s.key ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 border-zinc-200"}`}
          >
            {s.name}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <PresetField label="문항" value={questions} presets={[25, 40, 60]} onChange={setQuestions} />
        <PresetField label="시간(분)" value={minutes} presets={[40, 90, 120]} onChange={setMinutes} />
        <PresetField label="정답" value={correct} presets={[Math.max(0, questions - 5), questions]} onChange={setCorrect} />
        <PresetField label="세트" value={setType} presets={["기출", "모의", "자체"]} onChange={setSetType} />
      </div>
      <div className="flex items-center justify-between text-sm text-zinc-600">
        <span>자동 계산: 정답률 {autoStats.acc}% · 초/문 {autoStats.spm}</span>
        <button className="text-xs underline" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "상세 숨기기" : "오답/WOX 입력"}
        </button>
      </div>
      {expanded && (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <DetailField label="오답 유형" value={errors} keys={ERR_KEYS} onChange={setErrors} />
          <DetailField label="WOX" value={labels} keys={["v", "o", "slash", "W", "x"]} onChange={setLabels} />
        </div>
      )}
      <motion.button
        whileTap={{ scale: 0.98 }}
        onClick={handleSave}
        className="w-full py-3 rounded-xl bg-zinc-900 text-white font-semibold shadow-sm"
      >
        기록 저장
      </motion.button>
    </div>
  );
}

function PresetField({ label, value, presets, onChange }) {
  return (
    <div className="p-3 rounded-lg border border-zinc-200 bg-white">
      <div className="text-xs text-zinc-500 mb-1">{label}</div>
      <div className="flex items-center gap-2">
        {presets.slice(0, 2).map((p) => (
          <button
            key={p}
            onClick={() => onChange(p)}
            className="px-2 py-1 rounded-lg border border-zinc-200 text-sm text-zinc-700"
          >
            {p}
          </button>
        ))}
        <input
          type="text"
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 px-2 py-1 border border-zinc-200 rounded-lg text-right"
        />
        {presets[2] ? (
          <button
            onClick={() => onChange(presets[2])}
            className="px-2 py-1 rounded-lg border border-zinc-200 text-sm text-zinc-700"
          >
            {presets[2]}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function DetailField({ label, value, keys, onChange }) {
  function setKey(k, v) {
    onChange({ ...value, [k]: Math.max(0, Number(v) || 0) });
  }
  return (
    <div className="p-3 rounded-lg border border-zinc-200 bg-white space-y-2">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="grid grid-cols-3 gap-2">
        {keys.map((k) => (
          <div key={k} className="flex items-center gap-1 text-xs">
            <span className="w-8 uppercase text-zinc-500">{k}</span>
            <input
              type="number"
              min="0"
              value={value[k] || 0}
              onChange={(e) => setKey(k, e.target.value)}
              className="w-full px-2 py-1 border border-zinc-200 rounded"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function WQueue({ items, onResolve }) {
  const today = todayISO();
  const grouped = items.filter((i) => i.status === "pending").reduce((acc, i) => {
    const key = `${i.due}-${i.subject}`;
    acc[key] = acc[key] || [];
    acc[key].push(i);
    return acc;
  }, {});
  const keys = Object.keys(grouped).sort();
  return (
    <div className="space-y-2">
      {keys.length === 0 && <div className="text-sm text-zinc-500">오늘 만기 W 없음</div>}
      {keys.map((k) => {
        const group = grouped[k];
        const { due, subject } = group[0];
        const subj = SUBJECTS.find((s) => s.key === subject);
        const overdue = due < today;
        return (
          <div key={k} className="p-3 rounded-lg border border-zinc-200 bg-white flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold">{subj?.name || subject} · {due}</div>
              <div className="text-xs text-zinc-500">{group.length}개 · {group[0].stage}</div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => onResolve(group, false)} className="px-3 py-1 rounded-lg border border-red-200 text-red-600 text-sm">다시 D1</button>
              <button onClick={() => onResolve(group, true)} className={`px-3 py-1 rounded-lg text-sm ${overdue ? "bg-amber-100 text-amber-800" : "bg-zinc-900 text-white"}`}>
                통과
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PlanList({ plan }) {
  return (
    <div className="space-y-2">
      {plan.map((p) => (
        <div key={p.id} className="p-3 rounded-lg border border-zinc-200 bg-white flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold">{p.label}</div>
            <div className="text-xs text-zinc-500">{p.detail}</div>
          </div>
          <span className="text-xs px-2 py-1 rounded-full bg-zinc-100 text-zinc-700">{p.action.toUpperCase()}</span>
        </div>
      ))}
    </div>
  );
}

function LogsTable({ logs }) {
  const recent = [...logs].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5);
  return (
    <div className="space-y-2 text-sm">
      {recent.length === 0 && <div className="text-zinc-500">기록이 없습니다.</div>}
      {recent.map((l) => (
        <div key={l.id} className="p-3 rounded-lg border border-zinc-200 bg-white">
          <div className="flex items-center justify-between">
            <div className="font-semibold">{SUBJECTS.find((s) => s.key === l.subject)?.name || l.subject}</div>
            <div className="text-xs text-zinc-500">{l.date}</div>
          </div>
          <div className="text-xs text-zinc-600 mt-1">
            {l.questions}문 · {l.minutes}분 · 정답 {l.correct} ({pct(l.correct, l.questions)}%) · WOX W {l.labels?.W || 0}
          </div>
        </div>
      ))}
    </div>
  );
}

function MiniGenerator({ logs }) {
  const studiedQuestions = logs.reduce((a, l) => a + Number(l.questions || 0), 0);
  const allowFull = studiedQuestions >= 50;
  const pool = logs.slice(-5);
  return (
    <div className="p-3 rounded-lg border border-zinc-200 bg-white">
      <div className="text-sm font-semibold mb-1">미니진단 가이드</div>
      <div className="text-xs text-zinc-600">공부범위 20 + W 5. 1회독 전에는 전범위 금지.</div>
      <div className="mt-2 text-xs text-zinc-500">최근 범위 추천 {allowFull ? "전범위 가능" : "학습 범위 내"}</div>
      <ul className="list-disc list-inside text-xs text-zinc-600 space-y-1 mt-1">
        {pool.map((l) => (
          <li key={l.id}>{l.date} {SUBJECTS.find((s) => s.key === l.subject)?.name || l.subject} {l.questions}문</li>
        ))}
      </ul>
    </div>
  );
}

export default function Dashboard() {
  const [state, setState] = useState(() => migrateState(loadState()));
  const [tab, setTab] = useState("today");

  useEffect(() => {
    saveState(state);
  }, [state]);

  const { plan, dueWCount } = useMemo(() => buildPlan(state.logs, state.wQueue), [state.logs, state.wQueue]);
  const stats = useMemo(() => computeStats(state.logs), [state.logs]);

  function handleSave(log) {
    const newW = log.labels?.W ? createWItems(log.subject, Number(log.labels.W), log.date, log.id) : [];
    const merged = migrateState({ ...state, logs: [...state.logs, log], wQueue: [...state.wQueue, ...newW], lastInput: {
      subject: log.subject,
      questions: log.questions,
      minutes: log.minutes,
      correct: log.correct,
      setType: log.setType,
      errors: log.errors,
      labels: log.labels,
    } });
    setState(merged);
  }

  function handleResolve(group, success) {
    const ids = new Set(group.map((g) => g.id));
    const updated = state.wQueue.map((w) => {
      if (!ids.has(w.id)) return w;
      return progressWItem(w, success);
    });
    setState({ ...state, wQueue: updated });
  }

  function importData(raw) {
    try {
      const parsed = JSON.parse(raw);
      setState(migrateState(parsed));
    } catch {
      alert("불러오기 실패");
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-50 to-zinc-100 text-zinc-900">
      <div className="max-w-5xl mx-auto px-4 py-6 space-y-6">
        <header className="flex items-center justify-between">
          <div>
            <div className="text-2xl font-bold">스프린트 대시보드</div>
            <div className="text-sm text-zinc-600">입력 2분 컷 · 오늘 할 일 자동 생성</div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button onClick={() => navigator.clipboard.writeText(JSON.stringify(state))} className="px-3 py-1 rounded-lg border border-zinc-300 bg-white">내보내기</button>
            <label className="px-3 py-1 rounded-lg border border-zinc-300 bg-white cursor-pointer">
              불러오기
              <input type="file" className="hidden" onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                file.text().then(importData);
              }} />
            </label>
          </div>
        </header>

        <div className="grid grid-cols-3 gap-3">
          <SummaryCard title="오늘 만기 W" value={`${dueWCount}개`} sub="통과·재도전으로 갱신" />
          <SummaryCard title="주간 문항" value={`${Object.values(stats).reduce((a, b) => a + b.q, 0)}문`} sub="자동 누적" />
          <SummaryCard title="평균 정답률" value={`${pct(Object.values(stats).reduce((a, b) => a + b.c, 0), Object.values(stats).reduce((a, b) => a + b.q, 0))}%`} sub="자동 계산" />
        </div>

        <div className="flex gap-2 text-sm">
          {[
            { key: "today", label: "오늘" },
            { key: "w", label: "W 처리" },
            { key: "logs", label: "기록" },
            { key: "mini", label: "미니진단" },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-3 py-2 rounded-full border ${tab === t.key ? "bg-zinc-900 text-white" : "bg-white border-zinc-200"}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "today" && (
          <div className="space-y-4">
            <div className="grid md:grid-cols-3 gap-3">
              <motion.button whileTap={{ scale: 0.98 }} onClick={() => setTab("logs") + setTimeout(() => {}, 0)} className="p-4 rounded-xl bg-white border border-zinc-200 text-left shadow-sm">
                <div className="text-lg font-semibold">기록하기</div>
                <div className="text-sm text-zinc-600">퀵 입력 · 오답/WOX 접기</div>
              </motion.button>
              <motion.button whileTap={{ scale: 0.98 }} onClick={() => setTab("w")} className="p-4 rounded-xl bg-white border border-zinc-200 text-left shadow-sm">
                <div className="text-lg font-semibold">W 처리</div>
                <div className="text-sm text-zinc-600">만기 W 즉시 처리</div>
              </motion.button>
              <motion.button whileTap={{ scale: 0.98 }} onClick={() => setTab("mini")} className="p-4 rounded-xl bg-white border border-zinc-200 text-left shadow-sm">
                <div className="text-lg font-semibold">미니진단</div>
                <div className="text-sm text-zinc-600">25문 자동 구성</div>
              </motion.button>
            </div>
            <Card title="오늘 계획" subtitle="자동 생성된 체크리스트">
              <PlanList plan={plan} />
            </Card>
          </div>
        )}

        {tab === "logs" && (
          <div className="grid md:grid-cols-2 gap-4 items-start">
            <Card title="퀵 입력" subtitle="과목→프리셋→정답만 입력">
              <QuickInput subjects={SUBJECTS} onSave={handleSave} last={state.lastInput} />
            </Card>
            <Card title="최근 기록" subtitle="자동 계산·보정">
              <LogsTable logs={state.logs} />
            </Card>
          </div>
        )}

        {tab === "w" && (
          <Card title="W 큐" subtitle="D+1/D+3/D+7 · 실패 시 D+1">
            <WQueue items={state.wQueue} onResolve={handleResolve} />
          </Card>
        )}

        {tab === "mini" && (
          <div className="grid md:grid-cols-2 gap-4">
            <Card title="미니진단 가이드" subtitle="주 1회, 공부범위 20 + W 5">
              <MiniGenerator logs={state.logs} />
            </Card>
            <Card title="함정선지 생성기" subtitle="정문 1개 → 변형 문장">
              <TrapMaker />
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ title, subtitle, children }) {
  return (
    <div className="rounded-2xl bg-white border border-zinc-200 shadow-sm p-4 space-y-3">
      <div>
        <div className="text-lg font-semibold">{title}</div>
        {subtitle ? <div className="text-sm text-zinc-500">{subtitle}</div> : null}
      </div>
      {children}
    </div>
  );
}

function TrapMaker() {
  const [stem, setStem] = useState("");
  const [variants, setVariants] = useState([]);
  function generate() {
    if (!stem.trim()) return;
    const base = stem.trim();
    setVariants([
      base,
      base.replace(/\d+/g, (m) => String(Number(m) + 1)),
      `${base} (단서 바꿔보기)`,
      `${base} - 항상/절대/반드시 여부 체크`,
    ]);
  }
  return (
    <div className="space-y-2">
      <textarea
        value={stem}
        onChange={(e) => setStem(e.target.value)}
        className="w-full border border-zinc-200 rounded-lg p-2 text-sm"
        rows={3}
        placeholder="정문을 적고 버튼을 누르면 변형 문장을 만듭니다."
      />
      <button onClick={generate} className="px-3 py-2 rounded-lg bg-zinc-900 text-white text-sm">함정선지 만들기</button>
      <ul className="list-disc list-inside text-sm text-zinc-700 space-y-1">
        {variants.map((v, i) => (
          <li key={i}>{v}</li>
        ))}
      </ul>
    </div>
  );
}
