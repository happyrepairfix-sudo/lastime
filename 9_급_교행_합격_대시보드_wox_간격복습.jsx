import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";

// 9급 교행(국가직/서울시) 전용: WOX 라벨 + 간격복습 + 주간 스프린트 + 미니진단/함정선지 생성기
// - 단일 파일 / 로컬스토리지 저장
// - "정답률/시간/오답유형" 기반 자동 다음주 블록 배분(간단 규칙)

const LS_KEY = "ailey_9g_dashboard_v1";

const SUBJECTS = [
  { key: "admin", name: "행정법", color: "from-indigo-500 to-blue-500" },
  { key: "history", name: "한국사", color: "from-rose-500 to-orange-500" },
  { key: "edu", name: "교육학", color: "from-emerald-500 to-teal-500" },
  { key: "kor", name: "국어", color: "from-fuchsia-500 to-pink-500" },
  { key: "eng", name: "영어", color: "from-amber-500 to-yellow-500" },
];

const ERR_TYPES = [
  { key: "concept", name: "개념" },
  { key: "memory", name: "암기" },
  { key: "mistake", name: "실수" },
  { key: "time", name: "시간" },
];

const WOX_HELP = [
  { k: "x", t: "바로 근거·개념 설명 가능(스킵)" },
  { k: "v", t: "거의 모르거나 틀려서 해설로 처음 배움(모니터링)" },
  { k: "o", t: "개념은 아는데 디테일·근거가 흐릿(모니터링)" },
  { k: "\\", t: "당일 리콜에서 한 번 명확히 떠올림(추적)" },
  { k: "W", t: "다음날 리콜까지 2번 이상 막힘(진짜 약점)" },
  { k: "x(ox)", t: "리콜 2회 이상 통과(마스터)" },
];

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

function diffDays(aIso, bIso) {
  const a = new Date(aIso);
  const b = new Date(bIso);
  a.setHours(0, 0, 0, 0);
  b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveState(s) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

function startOfWeekISO(iso) {
  const d = new Date(iso);
  const day = d.getDay(); // 0 Sun
  const diff = (day + 6) % 7; // Monday=0
  d.setDate(d.getDate() - diff);
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function rangeWeeks(fromIso, nWeeks) {
  const start = startOfWeekISO(fromIso);
  return Array.from({ length: nWeeks }, (_, i) => {
    const w0 = addDaysISO(start, i * 7);
    const w6 = addDaysISO(w0, 6);
    return { w0, w6 };
  });
}

function pct(num, den) {
  if (!den) return 0;
  return Math.round((num / den) * 100);
}

function formatDateKR(iso) {
  const [y, m, d] = iso.split("-");
  return `${y}.${m}.${d}`;
}

function pillClass(active) {
  return (
    "px-3 py-1.5 rounded-full text-sm font-medium transition border " +
    (active
      ? "bg-zinc-900 text-white border-zinc-900"
      : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400")
  );
}

function Card({ children, className = "" }) {
  return (
    <div className={`rounded-2xl bg-white shadow-sm border border-zinc-200 ${className}`}>
      {children}
    </div>
  );
}

function SectionTitle({ title, subtitle }) {
  return (
    <div className="mb-3">
      <div className="text-xl font-semibold text-zinc-900">{title}</div>
      {subtitle ? <div className="text-sm text-zinc-600 mt-1">{subtitle}</div> : null}
    </div>
  );
}

function ProgressBar({ value }) {
  const v = clamp(value, 0, 100);
  return (
    <div className="w-full h-3 rounded-full bg-zinc-100 overflow-hidden">
      <div className="h-full rounded-full bg-zinc-900" style={{ width: `${v}%` }} />
    </div>
  );
}

function Badge({ children, tone = "zinc" }) {
  const tones = {
    zinc: "bg-zinc-100 text-zinc-700",
    red: "bg-red-100 text-red-700",
    amber: "bg-amber-100 text-amber-800",
    green: "bg-emerald-100 text-emerald-700",
    blue: "bg-blue-100 text-blue-700",
    purple: "bg-purple-100 text-purple-700",
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${tones[tone] || tones.zinc}`}>
      {children}
    </span>
  );
}

function computePhase(nowIso, phases) {
  // phases: [{name, start, end}]
  const now = new Date(nowIso);
  for (const p of phases) {
    const s = new Date(p.start);
    const e = new Date(p.end);
    if (now >= s && now <= e) return p;
  }
  // if outside, return closest
  const sorted = [...phases].sort((a, b) => new Date(a.start) - new Date(b.start));
  if (new Date(nowIso) < new Date(sorted[0].start)) return sorted[0];
  return sorted[sorted.length - 1];
}

function sum(arr) {
  return arr.reduce((a, b) => a + b, 0);
}

function computeWeeklyMetrics(logs, weekStartIso) {
  const weekEndIso = addDaysISO(weekStartIso, 6);
  const inWeek = logs.filter((l) => l.date >= weekStartIso && l.date <= weekEndIso);
  const bySubject = {};
  for (const s of SUBJECTS) {
    bySubject[s.key] = { q: 0, c: 0, min: 0, err: { concept: 0, memory: 0, mistake: 0, time: 0 }, w: 0, v: 0, o: 0, slash: 0, x: 0 };
  }
  for (const l of inWeek) {
    const t = bySubject[l.subject] || bySubject.admin;
    t.q += Number(l.questions || 0);
    t.c += Number(l.correct || 0);
    t.min += Number(l.minutes || 0);
    for (const k of Object.keys(t.err)) t.err[k] += Number(l.errors?.[k] || 0);
    t.w += Number(l.labels?.W || 0);
    t.v += Number(l.labels?.v || 0);
    t.o += Number(l.labels?.o || 0);
    t.slash += Number(l.labels?.slash || 0);
    t.x += Number(l.labels?.x || 0);
  }
  return { inWeek, bySubject };
}

function suggestBlockSplit(weekMetrics) {
  // 목표: 3과목(행법/한사/교학)에 5블록(=10h) 배분 추천
  // 규칙: 낮은 정답률 + W 많음 -> 가중치↑
  const focus = ["admin", "history", "edu"];
  const stats = focus.map((k) => {
    const s = weekMetrics.bySubject[k];
    const acc = s.q ? s.c / s.q : 0.5;
    const w = s.w;
    return { k, acc, w };
  });

  const wMax = Math.max(1, ...stats.map((x) => x.w));
  const scored = stats.map((x) => {
    const wNorm = x.w / wMax;
    const score = (1 - x.acc) * 0.65 + wNorm * 0.35;
    return { ...x, score };
  });

  // 최소 1블록 보장
  let remaining = 5 - focus.length;
  const base = Object.fromEntries(focus.map((k) => [k, 1]));

  const totalScore = sum(scored.map((x) => x.score)) || 1;
  for (const x of scored.sort((a, b) => b.score - a.score)) {
    if (remaining <= 0) break;
    const alloc = Math.round((x.score / totalScore) * remaining);
    base[x.k] += alloc;
    remaining -= alloc;
  }

  // 남은 블록은 최고 점수에 몰아주기
  const top = scored.sort((a, b) => b.score - a.score)[0]?.k || "admin";
  if (remaining > 0) base[top] += remaining;

  // 보정: 합이 5인지 확인
  const total = sum(Object.values(base));
  if (total !== 5) {
    base[top] += 5 - total;
  }

  return base;
}

function trapMutations(text, opts) {
  // opts: { flipMust, negate, only, andOr, numberShift, swapPairs: [{a,b}], exampleSwap }
  const out = [];
  const base = String(text || "").trim();
  if (!base) return out;

  const safePush = (label, mutated, expectedTruth) => {
    const t = mutated.replace(/\s+/g, " ").trim();
    if (t && t !== base) out.push({ id: uid(), label, text: t, answer: expectedTruth });
  };

  // 1) 해야 한다 <-> 할 수 있다
  if (opts.flipMust) {
    let t = base;
    const pairs = [
      ["해야 한다", "할 수 있다"],
      ["하여야 한다", "할 수 있다"],
      ["필수이다", "가능하다"],
      ["반드시", "때로"],
    ];
    for (const [a, b] of pairs) {
      if (t.includes(a)) {
        safePush("해야↔할수", t.replaceAll(a, b), false);
      } else if (t.includes(b)) {
        safePush("해야↔할수", t.replaceAll(b, a), false);
      }
    }
  }

  // 2) ~이다 <-> ~가 아니다
  if (opts.negate) {
    if (base.includes("아니다")) {
      safePush("부정↔긍정", base.replace(/아니다/g, "이다"), false);
    } else if (base.includes("이다")) {
      safePush("긍정↔부정", base.replace(/이다/g, "아니다"), false);
    } else {
      // 끝이 "한다"면 "하지 않는다"로
      if (base.includes("한다")) safePush("한다↔안한다", base.replace(/한다/g, "하지 않는다"), false);
      if (base.includes("된다")) safePush("된다↔안된다", base.replace(/된다/g, "되지 않는다"), false);
    }
  }

  // 3) 숫자 변형 (±1, ±2)
  if (opts.numberShift) {
    const nums = [...base.matchAll(/\d+/g)].map((m) => ({ v: Number(m[0]), i: m.index, s: m[0] }));
    if (nums.length) {
      for (const n of nums.slice(0, 2)) {
        safePush("숫자변형(+1)", base.replace(n.s, String(n.v + 1)), false);
        safePush("숫자변형(-1)", base.replace(n.s, String(Math.max(0, n.v - 1))), false);
      }
    }
  }

  // 4) A=B -> C=B (단어 스왑)
  if (opts.swapPairs?.length) {
    for (const p of opts.swapPairs) {
      const a = p.a?.trim();
      const b = p.b?.trim();
      if (!a || !b) continue;
      if (base.includes(a)) safePush(`개념스왑(${a}→${b})`, base.replaceAll(a, b), false);
      if (base.includes(b)) safePush(`개념스왑(${b}→${a})`, base.replaceAll(b, a), false);
    }
  }

  // 5) "~에만" 축소
  if (opts.only) {
    if (base.includes("만")) {
      // 이미 '만'이 있으면 제거해서 범위 확대
      safePush("만 제거", base.replace(/만/g, ""), false);
    } else {
      // 임의로 '에만'을 붙일 위치가 애매하니, '에 해당한다'가 있으면 그 앞에만 삽입
      if (base.includes("에 해당")) {
        safePush("에만 추가", base.replace("에 해당", "에만 해당"), false);
      }
    }
  }

  // 6) 그리고/또는
  if (opts.andOr) {
    if (base.includes("그리고")) safePush("그리고→또는", base.replaceAll("그리고", "또는"), false);
    if (base.includes("또는")) safePush("또는→그리고", base.replaceAll("또는", "그리고"), false);
    if (base.includes("및")) safePush("및→또는", base.replaceAll("및", "또는"), false);
  }

  // 마지막: 중복 제거
  const seen = new Set();
  return out.filter((x) => {
    const k = x.text;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export default function Ailey9gDashboard() {
  const [tab, setTab] = useState("dashboard");

  const [state, setState] = useState(() => {
    const saved = loadState();
    if (saved) return saved;
    const now = todayISO();
    return {
      profile: {
        name: "",
        examDate: "2026-04-04",
        phase1End: "2025-12-26",
        phase2End: "2026-01-31",
        phase3End: "2026-03-15",
        phase4End: "2026-04-03",
        focusHoursIntensive: 13,
        focusHoursWorkday: 10,
        focusHoursWeekend: 12,
        restDayPerWeek: 0.5,
        startDate: "2025-12-13", // 오늘은 휴식 → 내일부터
        blockMinutes: 120,
        breakMinutes: 10,
        goalAvg: 95,
        goalCut: 93,
        note: "WOX 엔진 유지 + 기출 중심 + D+1/D+3/D+7",
      },
      logs: [],
      wItems: [],
      miniGen: {
        base: "",
        subject: "admin",
        flipMust: true,
        negate: true,
        only: true,
        andOr: true,
        numberShift: true,
        swapPairsText: "처분성<->원고적격, 기속력<->형성력, 취소<->무효, 기능론<->갈등론, 보장<->조건, 봉오동<->청산리",
      },
    };
  });

  useEffect(() => {
    saveState(state);
  }, [state]);

  const nowIso = todayISO();
  const phases = useMemo(() => {
    const p = state.profile;
    return [
      { name: "1단계(기초)", start: p.startDate, end: p.phase1End, goal: "1회독 도장 + W시스템 구축" },
      { name: "2단계(심화)", start: addDaysISO(p.phase1End, 1), end: p.phase2End, goal: "2~3회독(혼합) + 비교/함정 고정" },
      { name: "3단계(실전)", start: addDaysISO(p.phase2End, 1), end: p.phase3End, goal: "시간제한 + 전범위 모고 + W감축" },
      { name: "4단계(파이널)", start: addDaysISO(p.phase3End, 1), end: p.phase4End, goal: "W만 보면 점수 나오는 상태" },
    ];
  }, [state.profile]);

  const curPhase = useMemo(() => computePhase(nowIso, phases), [nowIso, phases]);
  const dday = useMemo(() => diffDays(nowIso, state.profile.examDate), [nowIso, state.profile.examDate]);

  const weeks = useMemo(() => rangeWeeks(nowIso, 4), [nowIso]);
  const curWeekStart = useMemo(() => startOfWeekISO(nowIso), [nowIso]);

  const weekMetrics = useMemo(() => computeWeeklyMetrics(state.logs, curWeekStart), [state.logs, curWeekStart]);
  const split = useMemo(() => suggestBlockSplit(weekMetrics), [weekMetrics]);

  const dueW = useMemo(() => {
    const today = nowIso;
    const due = state.wItems.filter((w) => w.nextDue <= today);
    due.sort((a, b) => (a.nextDue > b.nextDue ? 1 : -1));
    return due;
  }, [state.wItems, nowIso]);

  const totalBlocks = 5; // 3과목 집중기 기본 10h

  const addLog = (log) => {
    setState((s) => ({ ...s, logs: [{ id: uid(), ...log }, ...s.logs].slice(0, 500) }));
  };

  const addWItem = (item) => {
    setState((s) => ({ ...s, wItems: [{ id: uid(), ...item }, ...s.wItems] }));
  };

  const evolveW = (id, result) => {
    // result: pass | fail
    setState((s) => {
      const wItems = s.wItems.map((w) => {
        if (w.id !== id) return w;
        const stage = w.stage || 0; // 0:D+1, 1:D+3, 2:D+7, 3:done
        if (result === "pass") {
          const nextStage = stage + 1;
          if (nextStage === 1) return { ...w, stage: 1, nextDue: addDaysISO(nowIso, 2), last: nowIso, status: "active" }; // D+3 (오늘+2일)
          if (nextStage === 2) return { ...w, stage: 2, nextDue: addDaysISO(nowIso, 4), last: nowIso, status: "active" }; // D+7 (오늘+4일)
          return { ...w, stage: 3, nextDue: "9999-12-31", last: nowIso, status: "master" };
        }
        // fail: 오늘 다시 D+1로 리셋
        return { ...w, stage: 0, nextDue: addDaysISO(nowIso, 1), last: nowIso, status: "active", failCount: (w.failCount || 0) + 1 };
      });
      return { ...s, wItems };
    });
  };

  const removeW = (id) => {
    setState((s) => ({ ...s, wItems: s.wItems.filter((w) => w.id !== id) }));
  };

  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ailey_9g_dashboard_export.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const importRef = useRef(null);
  const importJSON = async (file) => {
    try {
      const text = await file.text();
      const obj = JSON.parse(text);
      if (!obj || !obj.profile) return;
      setState(obj);
    } catch {
      // ignore
    }
  };

  // Mini generator
  const miniPairs = useMemo(() => {
    const raw = state.miniGen.swapPairsText || "";
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((pair) => {
        const [a, b] = pair.split("<->").map((x) => x.trim());
        return { a, b };
      })
      .filter((p) => p.a && p.b);
  }, [state.miniGen.swapPairsText]);

  const generated = useMemo(() => {
    return trapMutations(state.miniGen.base, {
      flipMust: state.miniGen.flipMust,
      negate: state.miniGen.negate,
      only: state.miniGen.only,
      andOr: state.miniGen.andOr,
      numberShift: state.miniGen.numberShift,
      swapPairs: miniPairs,
    }).slice(0, 12);
  }, [state.miniGen, miniPairs]);

  // Quick log form
  const [logForm, setLogForm] = useState(() => ({
    date: nowIso,
    subject: "admin",
    keyword: "",
    minutes: 120,
    questions: 25,
    correct: 0,
    errors: { concept: 0, memory: 0, mistake: 0, time: 0 },
    labels: { W: 0, v: 0, o: 0, slash: 0, x: 0 },
    note: "",
  }));

  useEffect(() => {
    setLogForm((f) => ({ ...f, date: nowIso }));
  }, [nowIso]);

  const accuracy = useMemo(() => pct(logForm.correct, logForm.questions), [logForm.correct, logForm.questions]);

  const addWFromLog = () => {
    // W>0이면 키워드 기준으로 W 등록(간편)
    const k = (logForm.keyword || "").trim();
    if (!k) return;
    addWItem({
      subject: logForm.subject,
      keyword: k,
      created: nowIso,
      last: nowIso,
      nextDue: addDaysISO(nowIso, 1),
      stage: 0,
      status: "active",
      memo: "(자동등록) 로그에서 W 발생",
    });
  };

  const sprintPlan = useMemo(() => {
    // 4주치: 각 주는 3과목 블록 분배 + 고정 미니진단 규칙(1회독 전/후)
    const p1End = state.profile.phase1End;
    return weeks.map((w) => {
      const inPhase1 = w.w0 <= p1End;
      const mini = inPhase1
        ? { perWeek: 1, rule: "공부한 범위(20문)+W(5문)" }
        : { perWeek: 2, rule: "전범위 20문 + W 5문(행법 1회 고정)" };

      // 추천 블록 분배: 현재주 split, 다음주는 동일(단순)
      const blocks = split;
      const focus = {
        admin: { blocks: blocks.admin, theme: inPhase1 ? "PARTⅣ 행정구제 + 정보공개/제재" : "시간제한 세트 + W감축" },
        history: { blocks: blocks.history, theme: inPhase1 ? "조선후기→개항→일제/현대 큰줄기" : "사료/연표/단체 혼합" },
        edu: { blocks: blocks.edu, theme: inPhase1 ? "7단원 이후(행정/사회/법규)" : "비교선지 + 법령 요약" },
      };

      return { ...w, inPhase1, mini, focus };
    });
  }, [weeks, split, state.profile.phase1End]);

  const routine = useMemo(() => {
    const p = state.profile;
    return {
      intensive: [
        { t: "블록1", d: "한국사 기출 20~30 + 라벨 + 당일리콜" },
        { t: "블록2", d: "행정법 요플 OX 20~30 + 함정표시" },
        { t: "블록3", d: "교육학 기출 20 + 비교선지 1줄" },
        { t: "블록4", d: "행정법 PARTⅣ 이어가기 + W등록" },
        { t: "블록5", d: "한국사 근현대 큰줄기 + 사료 5개" },
        { t: "국어/영어", d: "각 90분(문법/논리, 문법/구문)" },
        { t: "마감 10분", d: "책 덮고 리콜 → W 후보 확정" },
      ],
      workday: [
        { t: "아침", d: "국/영(90분) + 전날 라벨 v/o/\\ 리콜" },
        { t: "근무", d: "09~15" },
        { t: "퇴근 후 1", d: "행정법 20~25문(타이머) + 당일리콜" },
        { t: "퇴근 후 2", d: "교육학 20문 + 비교선지" },
        { t: "퇴근 후 3", d: "한국사 20문 + 연표/사료" },
        { t: "마감", d: "W 만기 처리(20분)" },
      ],
      rest: `주 ${p.restDayPerWeek}일은 '완전 OFF' 또는 'W만기 30분만' 허용`,
    };
  }, [state.profile]);

  // UI
  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="max-w-6xl mx-auto px-4 py-6">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-2xl font-bold text-zinc-900">9급 교행 합격 대시보드</div>
              <div className="text-sm text-zinc-600 mt-1">
                D-{dday} · 현재 {curPhase.name} · 오늘({formatDateKR(nowIso)}) 해야 할 일은 데이터로만 결정
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setState(loadState() || state)} className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 text-sm">
                불러오기
              </button>
              <button onClick={exportJSON} className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 text-sm">
                내보내기
              </button>
              <input
                ref={importRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importJSON(f);
                }}
              />
              <button
                onClick={() => importRef.current?.click()}
                className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 text-sm"
              >
                가져오기
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button className={pillClass(tab === "dashboard")} onClick={() => setTab("dashboard")}>
              대시보드
            </button>
            <button className={pillClass(tab === "plan")} onClick={() => setTab("plan")}>
              로드맵·스프린트
            </button>
            <button className={pillClass(tab === "tracker")} onClick={() => setTab("tracker")}>
              기록(5분)
            </button>
            <button className={pillClass(tab === "w")} onClick={() => setTab("w")}>
              W 만기
              {dueW.length ? <span className="ml-1">({dueW.length})</span> : null}
            </button>
            <button className={pillClass(tab === "mini")} onClick={() => setTab("mini")}>
              미니진단·함정선지
            </button>
            <button className={pillClass(tab === "settings")} onClick={() => setTab("settings")}>
              설정
            </button>
          </div>

          {tab === "dashboard" ? (
            <Dashboard
              nowIso={nowIso}
              phases={phases}
              curPhase={curPhase}
              profile={state.profile}
              weekMetrics={weekMetrics}
              split={split}
              totalBlocks={totalBlocks}
              dueW={dueW}
              wItems={state.wItems}
            />
          ) : null}

          {tab === "plan" ? (
            <PlanView phases={phases} curPhase={curPhase} sprintPlan={sprintPlan} routine={routine} />
          ) : null}

          {tab === "tracker" ? (
            <TrackerView
              logForm={logForm}
              setLogForm={setLogForm}
              addLog={addLog}
              accuracy={accuracy}
              addWFromLog={addWFromLog}
              logs={state.logs}
            />
          ) : null}

          {tab === "w" ? (
            <WView nowIso={nowIso} dueW={dueW} allW={state.wItems} evolveW={evolveW} removeW={removeW} addWItem={addWItem} />
          ) : null}

          {tab === "mini" ? (
            <MiniView state={state} setState={setState} generated={generated} />
          ) : null}

          {tab === "settings" ? (
            <SettingsView state={state} setState={setState} />
          ) : null}
        </motion.div>
      </div>

      <footer className="max-w-6xl mx-auto px-4 pb-10 pt-4 text-xs text-zinc-500">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="zinc">WOX 엔진</Badge>
          <span>라벨 흐름(v/o → \\ → x(ox), 막히면 W) · 간격복습(D+1/D+3/D+7)</span>
        </div>
      </footer>
    </div>
  );
}

function Dashboard({ nowIso, phases, curPhase, profile, weekMetrics, split, totalBlocks, dueW, wItems }) {
  const examIn = diffDays(nowIso, profile.examDate);
  const phaseDays = diffDays(curPhase.start, curPhase.end) + 1;
  const passed = diffDays(curPhase.start, nowIso);
  const progress = clamp(Math.round((passed / Math.max(1, phaseDays)) * 100), 0, 100);

  const focus = ["admin", "history", "edu"];
  const accBy = focus.map((k) => {
    const s = weekMetrics.bySubject[k];
    const a = s.q ? Math.round((s.c / s.q) * 100) : 0;
    return { k, a, q: s.q, w: s.w, min: s.min };
  });

  const topRisk = useMemo(() => {
    // 가장 큰 리스크: W 만기 과다 or 정답률 낮음
    const scored = accBy.map((x) => ({
      ...x,
      score: (100 - x.a) * 0.7 + (x.w * 3) * 0.3,
    }));
    return scored.sort((a, b) => b.score - a.score)[0];
  }, [accBy]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="p-5 lg:col-span-2">
        <SectionTitle title="오늘의 위치" subtitle="계획보다 중요한 건: W(진짜 약점)가 줄고 있는지" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-zinc-900 text-white p-4">
            <div className="text-xs opacity-80">D-day</div>
            <div className="text-3xl font-bold mt-1">D-{examIn}</div>
            <div className="text-xs opacity-80 mt-2">시험일 {formatDateKR(profile.examDate)}</div>
          </div>
          <div className="rounded-2xl bg-white border border-zinc-200 p-4">
            <div className="text-xs text-zinc-600">현재 페이즈</div>
            <div className="text-lg font-semibold text-zinc-900 mt-1">{curPhase.name}</div>
            <div className="text-sm text-zinc-600 mt-1">{curPhase.goal}</div>
            <div className="mt-3">
              <ProgressBar value={progress} />
              <div className="text-xs text-zinc-500 mt-1">진행 {progress}%</div>
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-zinc-200 p-4">
            <div className="text-xs text-zinc-600">W 만기</div>
            <div className="text-3xl font-bold text-zinc-900 mt-1">{dueW.length}</div>
            <div className="text-xs text-zinc-500 mt-2">오늘 처리 목표: 20개(또는 30분)</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge tone={dueW.length >= 20 ? "red" : dueW.length >= 10 ? "amber" : "green"}>{dueW.length >= 20 ? "경고" : dueW.length >= 10 ? "주의" : "양호"}</Badge>
              <Badge tone="zinc">총 W {wItems.filter((x) => x.status !== "master").length}</Badge>
            </div>
          </div>
        </div>

        <div className="mt-5">
          <SectionTitle title="이번 주(월~일) 3과목 상태" subtitle="정답률↓ + W↑ = 다음 주 블록이 자동으로 늘어남" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {accBy.map((x) => {
              const s = SUBJECTS.find((t) => t.key === x.k);
              return (
                <div key={x.k} className="rounded-2xl border border-zinc-200 bg-white p-4">
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-zinc-900">{s?.name}</div>
                    <Badge tone={x.a >= 90 ? "green" : x.a >= 80 ? "amber" : "red"}>{x.a || 0}%</Badge>
                  </div>
                  <div className="text-xs text-zinc-500 mt-2">문항 {x.q} · 시간 {Math.round(x.min / 60)}h · W {x.w}</div>
                  <div className="mt-3">
                    <ProgressBar value={x.a || 0} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-5 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-zinc-900">다음 주 추천 블록 분배(3과목, 총 {totalBlocks}블록)</div>
              <div className="text-sm text-zinc-600 mt-1">원리: 정답률 낮음 + W 많음 → 블록↑</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="blue">행정법 {split.admin}블록</Badge>
              <Badge tone="purple">한국사 {split.history}블록</Badge>
              <Badge tone="green">교육학 {split.edu}블록</Badge>
            </div>
          </div>
          {topRisk ? (
            <div className="text-sm text-zinc-700 mt-3">
              이번 주 가장 먼저 고칠 1개: <b>{SUBJECTS.find((s) => s.key === topRisk.k)?.name}</b> —{' '}
              <span className="text-zinc-600">(정답률 {topRisk.a || 0}% / W {topRisk.w})</span>
            </div>
          ) : null}
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle title="WOX 빠른 가이드" subtitle="라벨은 '암기'가 아니라 '다음 행동'을 정한다" />
        <div className="space-y-2">
          {WOX_HELP.map((x) => (
            <div key={x.k} className="flex items-start gap-2">
              <span className="w-14 shrink-0 text-xs font-semibold text-zinc-900 px-2 py-1 rounded-xl bg-zinc-100">{x.k}</span>
              <div className="text-sm text-zinc-700 leading-6">{x.t}</div>
            </div>
          ))}
        </div>

        <div className="mt-5 rounded-2xl bg-white border border-zinc-200 p-4">
          <div className="font-semibold text-zinc-900">오늘 5분 메타인지</div>
          <ol className="mt-2 text-sm text-zinc-700 space-y-1 list-decimal pl-5">
            <li>3과목 문항수/정답률/시간 입력</li>
            <li>오답유형 1등만 체크(개념/암기/실수/시간)</li>
            <li>W 만기 처리(20개 or 30분)</li>
            <li>내일 고칠 1개만 적기</li>
          </ol>
        </div>
      </Card>
    </div>
  );
}

function PlanView({ phases, curPhase, sprintPlan, routine }) {
  return (
    <div className="grid grid-cols-1 gap-4">
      <Card className="p-5">
        <SectionTitle title="D-day 역산 4단계 로드맵" subtitle="12/26 1회독(완벽 금지) → 2회독부터 점수 안정화" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {phases.map((p) => {
            const active = p.name === curPhase.name;
            return (
              <div key={p.name} className={`rounded-2xl border p-4 ${active ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white"}`}>
                <div className="text-xs opacity-80">{p.name}</div>
                <div className="text-sm mt-1 opacity-90">{formatDateKR(p.start)} ~ {formatDateKR(p.end)}</div>
                <div className="font-semibold mt-2">{p.goal}</div>
                {active ? <div className="mt-2 text-xs opacity-80">(현재 진행 중)</div> : null}
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle title="주간 스프린트(4주)" subtitle="전범위 모고는 1회독 이후부터. 1회독 중엔 '누적 복습 테스트'가 효율 최고" />
        <div className="overflow-x-auto">
          <table className="min-w-[900px] w-full text-sm">
            <thead>
              <tr className="text-left text-zinc-600">
                <th className="py-2">주</th>
                <th className="py-2">핵심목표</th>
                <th className="py-2">행정법</th>
                <th className="py-2">한국사</th>
                <th className="py-2">교육학</th>
                <th className="py-2">미니진단</th>
              </tr>
            </thead>
            <tbody>
              {sprintPlan.map((w, i) => {
                const isThis = i === 0;
                return (
                  <tr key={w.w0} className={`${isThis ? "bg-amber-50" : "bg-white"} border-t border-zinc-200`}>
                    <td className="py-3 pr-3 font-semibold text-zinc-900">{formatDateKR(w.w0)}~{formatDateKR(w.w6)}{isThis ? " (이번주)" : ""}</td>
                    <td className="py-3 pr-3 text-zinc-700">{w.inPhase1 ? "1회독 도장 + W시스템" : "혼합세트 + 시간제한"}</td>
                    <td className="py-3 pr-3 text-zinc-700">{w.focus.admin.blocks}블록 · {w.focus.admin.theme}</td>
                    <td className="py-3 pr-3 text-zinc-700">{w.focus.history.blocks}블록 · {w.focus.history.theme}</td>
                    <td className="py-3 pr-3 text-zinc-700">{w.focus.edu.blocks}블록 · {w.focus.edu.theme}</td>
                    <td className="py-3 text-zinc-700">주 {w.mini.perWeek}회 · {w.mini.rule}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5">
          <SectionTitle title="하루 루틴 템플릿" subtitle="블록(120분) 내부는: 풀이→채점→책덮고 리콜" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="font-semibold text-zinc-900">집중기(13h)</div>
              <ul className="mt-2 text-sm text-zinc-700 space-y-1">
                {routine.intensive.map((x) => (
                  <li key={x.t} className="flex gap-2"><span className="text-zinc-500 w-16">{x.t}</span><span>{x.d}</span></li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="font-semibold text-zinc-900">직장 병행(09~15)</div>
              <ul className="mt-2 text-sm text-zinc-700 space-y-1">
                {routine.workday.map((x) => (
                  <li key={x.t} className="flex gap-2"><span className="text-zinc-500 w-16">{x.t}</span><span>{x.d}</span></li>
                ))}
              </ul>
              <div className="text-xs text-zinc-500 mt-3">{routine.rest}</div>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <SectionTitle title="리스크 관리(한 줄 처방)" subtitle="계획 불안은 '테스트'로만 꺾는다" />
          <div className="space-y-3 text-sm text-zinc-700">
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="font-semibold text-zinc-900">시간 부족(12/26 1회독 위기)</div>
              <div className="mt-1">강의/정리 먼저 버리고 <b>기출→W→재도전</b>만 남기기.</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="font-semibold text-zinc-900">슬럼프/불안</div>
              <div className="mt-1">불안 올라오면 <b>행법 OX 20지문(30분 타이머)</b>로 데이터 전환.</div>
            </div>
            <div className="rounded-2xl border border-zinc-200 bg-white p-4">
              <div className="font-semibold text-zinc-900">점수 정체(85→90)</div>
              <div className="mt-1">원인 3개(실수/시간/비교선지) 중 1개만 골라 <b>전용 블록 2개</b> 추가.</div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function TrackerView({ logForm, setLogForm, addLog, accuracy, addWFromLog, logs }) {
  const subjName = SUBJECTS.find((s) => s.key === logForm.subject)?.name || "";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="p-5 lg:col-span-2">
        <SectionTitle title="데일리 기록(5분)" subtitle="문항수/정답률/시간/오답유형 4개만 정확히. 나머지는 버림." />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="날짜">
            <input
              type="date"
              value={logForm.date}
              onChange={(e) => setLogForm((f) => ({ ...f, date: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            />
          </Field>
          <Field label="과목">
            <select
              value={logForm.subject}
              onChange={(e) => setLogForm((f) => ({ ...f, subject: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            >
              {SUBJECTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="키워드/단원(짧게)">
            <input
              value={logForm.keyword}
              onChange={(e) => setLogForm((f) => ({ ...f, keyword: e.target.value }))}
              placeholder={`${subjName} 예: 항고소송 처분성 / 1920 무장투쟁 / 교육행정 조직론`}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            />
          </Field>
          <Field label="시간(분)">
            <input
              type="number"
              value={logForm.minutes}
              onChange={(e) => setLogForm((f) => ({ ...f, minutes: Number(e.target.value) }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            />
          </Field>
          <Field label="문항수">
            <input
              type="number"
              value={logForm.questions}
              onChange={(e) => setLogForm((f) => ({ ...f, questions: Number(e.target.value) }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            />
          </Field>
          <Field label={`정답수 (정답률 ${accuracy}%)`}>
            <input
              type="number"
              value={logForm.correct}
              onChange={(e) => setLogForm((f) => ({ ...f, correct: Number(e.target.value) }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            />
          </Field>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="font-semibold text-zinc-900">오답유형(개수)</div>
            <div className="grid grid-cols-2 gap-2 mt-2">
              {ERR_TYPES.map((t) => (
                <div key={t.key} className="flex items-center justify-between gap-2">
                  <span className="text-sm text-zinc-700">{t.name}</span>
                  <input
                    type="number"
                    value={logForm.errors[t.key]}
                    onChange={(e) =>
                      setLogForm((f) => ({
                        ...f,
                        errors: { ...f.errors, [t.key]: Number(e.target.value) },
                      }))
                    }
                    className="w-24 px-2 py-1 rounded-xl border border-zinc-200"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="font-semibold text-zinc-900">WOX 라벨(개수)</div>
            <div className="grid grid-cols-2 gap-2 mt-2">
              {[{ k: "W", n: "W" }, { k: "v", n: "v" }, { k: "o", n: "o" }, { k: "slash", n: "\\" }, { k: "x", n: "x" }].map((t) => (
                <div key={t.k} className="flex items-center justify-between gap-2">
                  <span className="text-sm text-zinc-700">{t.n}</span>
                  <input
                    type="number"
                    value={logForm.labels[t.k]}
                    onChange={(e) =>
                      setLogForm((f) => ({
                        ...f,
                        labels: { ...f.labels, [t.k]: Number(e.target.value) },
                      }))
                    }
                    className="w-24 px-2 py-1 rounded-xl border border-zinc-200"
                  />
                </div>
              ))}
            </div>
            <div className="text-xs text-zinc-500 mt-2">W가 나왔는데 키워드가 있으면 아래 버튼으로 자동등록</div>
          </div>
        </div>

        <div className="mt-4">
          <Field label="메모(선택)">
            <textarea
              value={logForm.note}
              onChange={(e) => setLogForm((f) => ({ ...f, note: e.target.value }))}
              className="w-full px-3 py-2 rounded-2xl border border-zinc-200 min-h-[90px]"
              placeholder="예: '해야한다/할수있다' 함정에서 2개 실수 → 다음 블록에서 표시 크게"
            />
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={() => {
              addLog(logForm);
              setLogForm((f) => ({
                ...f,
                keyword: "",
                correct: 0,
                errors: { concept: 0, memory: 0, mistake: 0, time: 0 },
                labels: { W: 0, v: 0, o: 0, slash: 0, x: 0 },
                note: "",
              }));
            }}
            className="px-4 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800"
          >
            기록 저장
          </button>
          <button onClick={addWFromLog} className="px-4 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400">
            (키워드 기준) W 자동등록
          </button>
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle title="최근 기록" subtitle="최근 10개만 보여줘. 나머진 데이터로 저장됨" />
        <div className="space-y-3">
          {logs.slice(0, 10).map((l) => {
            const s = SUBJECTS.find((x) => x.key === l.subject);
            const acc = pct(l.correct, l.questions);
            return (
              <div key={l.id} className="rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-zinc-900">{s?.name} · {l.keyword || "(키워드 없음)"}</div>
                  <Badge tone={acc >= 90 ? "green" : acc >= 80 ? "amber" : "red"}>{acc}%</Badge>
                </div>
                <div className="text-xs text-zinc-500 mt-2">{formatDateKR(l.date)} · {l.minutes}분 · {l.questions}문</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {Object.entries(l.errors || {}).map(([k, v]) => (
                    <Badge key={k} tone="zinc">{ERR_TYPES.find((t) => t.key === k)?.name}:{v}</Badge>
                  ))}
                  <Badge tone="red">W:{l.labels?.W || 0}</Badge>
                  <Badge tone="zinc">\\:{l.labels?.slash || 0}</Badge>
                  <Badge tone="zinc">x:{l.labels?.x || 0}</Badge>
                </div>
                {l.note ? <div className="text-sm text-zinc-700 mt-2">{l.note}</div> : null}
              </div>
            );
          })}
          {!logs.length ? <div className="text-sm text-zinc-600">아직 기록이 없어요. 오늘 블록부터 1개만 넣어도 충분해.</div> : null}
        </div>
      </Card>
    </div>
  );
}

function WView({ nowIso, dueW, allW, evolveW, removeW, addWItem }) {
  const [form, setForm] = useState({ subject: "admin", keyword: "", memo: "" });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="p-5 lg:col-span-2">
        <SectionTitle title="오늘 만기(W)" subtitle="원칙: 만기 0 만들기(처리량 > 입력량). 패스하면 D+3→D+7로 자동 이동" />

        <div className="space-y-3">
          {dueW.map((w) => {
            const s = SUBJECTS.find((x) => x.key === w.subject);
            return (
              <div key={w.id} className="rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-zinc-900">{s?.name} · {w.keyword}</div>
                    <div className="text-xs text-zinc-500 mt-1">만기 {formatDateKR(w.nextDue)} · stage {w.stage ?? 0} · 실패 {w.failCount || 0}</div>
                    {w.memo ? <div className="text-sm text-zinc-700 mt-2">{w.memo}</div> : null}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => evolveW(w.id, "pass")} className="px-3 py-2 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 text-sm">통과</button>
                    <button onClick={() => evolveW(w.id, "fail")} className="px-3 py-2 rounded-xl bg-rose-600 text-white hover:bg-rose-700 text-sm">실패</button>
                    <button onClick={() => removeW(w.id)} className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 text-sm">삭제</button>
                  </div>
                </div>
              </div>
            );
          })}
          {!dueW.length ? <div className="text-sm text-zinc-600">오늘 만기 W가 없어요. (이 상태가 최강 컨디션)</div> : null}
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle title="W 수동 추가" subtitle="W는 '내용 요약'이 아니라 '질문 한 줄'로" />
        <div className="space-y-3">
          <Field label="과목">
            <select value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200">
              {SUBJECTS.map((s) => (
                <option key={s.key} value={s.key}>{s.name}</option>
              ))}
            </select>
          </Field>
          <Field label="키워드(필수)">
            <input value={form.keyword} onChange={(e) => setForm((f) => ({ ...f, keyword: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" placeholder="예: 제재처분 제척기간 적용대상?" />
          </Field>
          <Field label="메모(선택)">
            <textarea value={form.memo} onChange={(e) => setForm((f) => ({ ...f, memo: e.target.value }))} className="w-full px-3 py-2 rounded-2xl border border-zinc-200 min-h-[90px]" placeholder="예: '해야한다↔할수있다' 함정, 숫자기간 체크" />
          </Field>

          <button
            onClick={() => {
              const k = form.keyword.trim();
              if (!k) return;
              addWItem({
                subject: form.subject,
                keyword: k,
                memo: form.memo,
                created: nowIso,
                last: nowIso,
                nextDue: addDaysISO(nowIso, 1),
                stage: 0,
                status: "active",
                failCount: 0,
              });
              setForm({ subject: form.subject, keyword: "", memo: "" });
            }}
            className="w-full px-4 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800"
          >
            W 등록(D+1 자동)
          </button>
        </div>

        <div className="mt-5 rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <div className="font-semibold text-zinc-900">W 운영 규칙(짧게)</div>
          <ul className="mt-2 text-sm text-zinc-700 space-y-1 list-disc pl-5">
            <li>W는 하루에 신규 10개 넘어가면 다음날 멘탈이 깨짐 → 신규입력 제한</li>
            <li>만기(DUE)를 0으로 만드는 게 1순위</li>
            <li>통과: D+3 → D+7 → 마스터</li>
          </ul>
        </div>

        <div className="mt-4 text-xs text-zinc-500">전체 W: {allW.filter((x) => x.status !== "master").length} · 마스터: {allW.filter((x) => x.status === "master").length}</div>
      </Card>
    </div>
  );
}

function MiniView({ state, setState, generated }) {
  const [reveal, setReveal] = useState(false);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="p-5 lg:col-span-2">
        <SectionTitle
          title="함정 선지 생성기(연습용)"
          subtitle="네가 '맞다고 확신하는 문장(정문)' 1개를 넣으면, 출제자 함정 패턴으로 변형을 뽑아준다"
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="과목">
            <select
              value={state.miniGen.subject}
              onChange={(e) => setState((s) => ({ ...s, miniGen: { ...s.miniGen, subject: e.target.value } }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            >
              {SUBJECTS.map((s) => (
                <option key={s.key} value={s.key}>{s.name}</option>
              ))}
            </select>
          </Field>
          <Field label="스왑쌍(,로 구분, <-> 사용)">
            <input
              value={state.miniGen.swapPairsText}
              onChange={(e) => setState((s) => ({ ...s, miniGen: { ...s.miniGen, swapPairsText: e.target.value } }))}
              className="w-full px-3 py-2 rounded-xl border border-zinc-200"
            />
          </Field>
        </div>

        <Field label="정문(정답 문장) 입력">
          <textarea
            value={state.miniGen.base}
            onChange={(e) => setState((s) => ({ ...s, miniGen: { ...s.miniGen, base: e.target.value } }))}
            className="w-full px-3 py-2 rounded-2xl border border-zinc-200 min-h-[110px]"
            placeholder="예: (행법) 행정기본법상 기간 계산은 특별한 규정이 없으면 민법을 준용한다."
          />
        </Field>

        <div className="mt-3 flex flex-wrap gap-2">
          {[{k:"flipMust", n:"해야↔할수"},{k:"negate", n:"긍정↔부정"},{k:"numberShift", n:"숫자변형"},{k:"only", n:"~에만"},{k:"andOr", n:"그리고/또는"}].map((x) => (
            <label key={x.k} className="flex items-center gap-2 px-3 py-2 rounded-xl border border-zinc-200 bg-white text-sm">
              <input
                type="checkbox"
                checked={!!state.miniGen[x.k]}
                onChange={(e) => setState((s) => ({ ...s, miniGen: { ...s.miniGen, [x.k]: e.target.checked } }))}
              />
              {x.n}
            </label>
          ))}
          <button onClick={() => setReveal((r) => !r)} className="px-3 py-2 rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 text-sm">
            {reveal ? "정답 숨기기" : "정답 보기"}
          </button>
        </div>

        <div className="mt-4">
          <div className="font-semibold text-zinc-900">생성 결과(최대 12개)</div>
          <div className="text-xs text-zinc-500 mt-1">주의: 변형문장은 연습용이야. 최종 근거는 항상 교재/법령/기출로 확인.</div>
          <div className="mt-3 space-y-2">
            {generated.map((g, idx) => (
              <div key={g.id} className="rounded-2xl border border-zinc-200 bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-zinc-500">#{idx + 1} · {g.label}</div>
                    <div className="text-sm text-zinc-900 mt-1">{g.text}</div>
                  </div>
                  {reveal ? <Badge tone={g.answer ? "green" : "red"}>{g.answer ? "O" : "X"}</Badge> : null}
                </div>
              </div>
            ))}
            {!generated.length ? <div className="text-sm text-zinc-600">정문을 넣으면 함정 변형이 생성돼.</div> : null}
          </div>
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle title="미니진단(25문) 설계" subtitle="동형/전범위가 아니라 '누적 복습 테스트'로" />
        <div className="space-y-3 text-sm text-zinc-700">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="font-semibold text-zinc-900">1회독 중(지금)</div>
            <div className="mt-1">공부한 범위 20문 + W 5문 = 25문 (15~20분 타이머)</div>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-white p-4">
            <div className="font-semibold text-zinc-900">1회독 이후</div>
            <div className="mt-1">전범위 20문 + W 5문, 주 2회 (행정법 1회 고정)</div>
          </div>
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
            <div className="font-semibold text-zinc-900">채점 후 할 일(30초)</div>
            <ol className="mt-2 space-y-1 list-decimal pl-5">
              <li>오답유형 1등 체크</li>
              <li>W만 남기고 나머지 오답은 버림</li>
              <li>W는 D+1로 등록</li>
            </ol>
          </div>
        </div>
      </Card>
    </div>
  );
}

function SettingsView({ state, setState }) {
  const p = state.profile;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card className="p-5">
        <SectionTitle title="기본 설정" subtitle="변경하면 D-day/페이즈/스프린트가 자동 갱신됨" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="시험일">
            <input type="date" value={p.examDate} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, examDate: e.target.value } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="시작일(내일부터)">
            <input type="date" value={p.startDate} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, startDate: e.target.value } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="1단계 종료(1회독 목표)">
            <input type="date" value={p.phase1End} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, phase1End: e.target.value } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="2단계 종료">
            <input type="date" value={p.phase2End} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, phase2End: e.target.value } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="3단계 종료">
            <input type="date" value={p.phase3End} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, phase3End: e.target.value } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="파이널 종료">
            <input type="date" value={p.phase4End} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, phase4End: e.target.value } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="집중기 하루 순공(시간)">
            <input type="number" value={p.focusHoursIntensive} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, focusHoursIntensive: Number(e.target.value) } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="직장병행 평일 순공(시간)">
            <input type="number" value={p.focusHoursWorkday} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, focusHoursWorkday: Number(e.target.value) } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="주말 순공(시간)">
            <input type="number" value={p.focusHoursWeekend} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, focusHoursWeekend: Number(e.target.value) } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
          <Field label="주 휴식일(0/0.5/1)">
            <input type="number" step="0.5" value={p.restDayPerWeek} onChange={(e) => setState((s) => ({ ...s, profile: { ...s.profile, restDayPerWeek: Number(e.target.value) } }))} className="w-full px-3 py-2 rounded-xl border border-zinc-200" />
          </Field>
        </div>
      </Card>

      <Card className="p-5">
        <SectionTitle title="초기화/주의" subtitle="실전에서 쓸 때는: '정문'과 '근거'를 항상 다시 확인" />
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-700">
          <div className="font-semibold text-zinc-900">이 앱이 해주는 것</div>
          <ul className="mt-2 space-y-1 list-disc pl-5">
            <li>기록을 입력하면 주간 지표가 자동으로 보인다</li>
            <li>W 만기를 D+1/D+3/D+7로 자동 관리한다</li>
            <li>정문 1개로 함정 변형을 뽑아 연습할 수 있다</li>
          </ul>
          <div className="mt-3 text-xs text-zinc-500">* 변형문장은 연습용. 실제 조문/판례/기출과 다를 수 있어.</div>
        </div>

        <button
          onClick={() => {
            if (!confirm("정말 초기화할까? 기록과 W가 모두 삭제돼.")) return;
            localStorage.removeItem(LS_KEY);
            location.reload();
          }}
          className="mt-4 w-full px-4 py-2 rounded-xl bg-rose-600 text-white hover:bg-rose-700"
        >
          전체 초기화
        </button>
      </Card>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="block">
      <div className="text-xs text-zinc-600 mb-1">{label}</div>
      {children}
    </label>
  );
}
