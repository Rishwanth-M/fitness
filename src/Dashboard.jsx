import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

const STORAGE_KEY = "fitglow.tracker.v2";
const PHASES = [
  { start: "2025-11-09", end: "2025-12-08", smoke: [0, 7], drinksPerWeek: 2 },
  { start: "2025-12-09", end: "2026-01-08", smoke: [0, 5], drinksPerWeek: 1 },
  { start: "2026-01-09", end: "2026-02-09", smoke: [0, 3], drinksPerWeek: 0 }, // “None before event”
];

const toISO = (d) => new Date(d).toISOString().slice(0, 10);
const parse = (s) => new Date(`${s}T00:00:00`);
const inRange = (dateISO, aISO, bISO) => {
  const t = parse(dateISO).getTime();
  return t >= parse(aISO).getTime() && t <= parse(bISO).getTime();
};
const clamped = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export default function Dashboard() {
  const [data, setData] = useState({});
  const [startISO, setStartISO] = useState("");
  const [dateList, setDateList] = useState([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      setData(parsed);
    } catch {}
    const s = localStorage.getItem("fitglow.start");
    if (s) setStartISO(s);
  }, []);

  useEffect(() => {
    const days = Object.keys(data).sort();
    setDateList(days);
  }, [data]);

  // ---------- Helpers built from data ----------

  const dailyCompletion = useMemo(() => {
    return dateList.map((d) => {
      const tasks = data[d]?.tasks || [];
      const done = tasks.filter((t) => t.done).length;
      const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
      return { date: d, pct, done, total: tasks.length };
    });
  }, [data, dateList]);

  const overall = useMemo(() => {
    if (dailyCompletion.length === 0) return { avg: 0, best: null, worst: null };
    const avg = Math.round(
      dailyCompletion.reduce((s, x) => s + x.pct, 0) / dailyCompletion.length
    );
    const best = dailyCompletion.reduce((b, x) => (b && b.pct > x.pct ? b : x), null);
    const worst = dailyCompletion.reduce((w, x) => (w && w.pct < x.pct ? w : x), null);
    return { avg, best, worst };
  }, [dailyCompletion]);

  // Streaks (>=80% = success)
  const streaks = useMemo(() => {
    let current = 0;
    let longest = 0;
    dailyCompletion.forEach((x) => {
      if (x.pct >= 80) {
        current += 1;
        longest = Math.max(longest, current);
      } else {
        current = 0;
      }
    });
    return { current, longest };
  }, [dailyCompletion]);

  // Weekly averages (startISO defines week 1)
  const weekNumber = (dateISO) => {
    if (!startISO) return 1;
    const w = Math.floor((parse(dateISO) - parse(startISO)) / (7 * 24 * 3600 * 1000)) + 1;
    return w < 1 ? 1 : w;
  };
  const weeklyAverages = useMemo(() => {
    const byWeek = {};
    dailyCompletion.forEach((x) => {
      const w = weekNumber(x.date);
      byWeek[w] = byWeek[w] || [];
      byWeek[w].push(x.pct);
    });
    return Object.keys(byWeek)
      .map((w) => ({
        week: Number(w),
        avg: Math.round(byWeek[w].reduce((s, v) => s + v, 0) / byWeek[w].length),
      }))
      .sort((a, b) => a.week - b.week);
  }, [dailyCompletion]);

  // Monthly heatmap structure
  const byMonth = useMemo(() => {
    const map = {};
    dateList.forEach((d) => {
      const month = d.slice(0, 7); // YYYY-MM
      map[month] = map[month] || [];
      const comp = dailyCompletion.find((x) => x.date === d)?.pct || 0;
      map[month].push({ date: d, pct: comp });
    });
    return map;
  }, [dateList, dailyCompletion]);

  // Weight / cardio / steps trends
  const weightTrend = useMemo(() => {
    return dateList
      .map((d) => {
        const w = data[d]?.metrics?.weight ? Number(data[d].metrics.weight) : null;
        return w ? { date: d, w } : null;
      })
      .filter(Boolean);
  }, [data, dateList]);

  const cardioTrend = useMemo(() => {
    return dateList
      .map((d) => {
        const c = data[d]?.metrics?.workoutMinutes ? Number(data[d].metrics.workoutMinutes) : 0;
        return { date: d, c };
      })
      .filter((x) => x.c > 0);
  }, [data, dateList]);

  const stepsTrend = useMemo(() => {
    return dateList
      .map((d) => {
        const s = data[d]?.metrics?.steps ? Number(data[d].metrics.steps) : 0;
        return { date: d, s };
      })
      .filter((x) => x.s > 0);
  }, [data, dateList]);

  // Wellness aggregates
  const wellness = useMemo(() => {
    const mood = [];
    const energy = [];
    const sleep = [];
    dateList.forEach((d) => {
      const m = Number(data[d]?.metrics?.mood || 0);
      const e = Number(data[d]?.metrics?.energy || 0);
      const s = Number(data[d]?.metrics?.sleepHours || 0);
      if (m) mood.push(m);
      if (e) energy.push(e);
      if (s) sleep.push(s);
    });
    const avg = (arr) => (arr.length ? (arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
    return {
      avgMood: +avg(mood).toFixed(2),
      avgEnergy: +avg(energy).toFixed(2),
      avgSleep: +avg(sleep).toFixed(2),
    };
  }, [data, dateList]);

  // Smoking/alcohol compliance vs phase (simple daily check for smoking; weekly for alcohol)
  const smokeAlcohol = useMemo(() => {
    const smokeRecords = dateList.map((d) => {
      const cigarettes = Number(data[d]?.metrics?.cigarettesCount || 0);
      const phase = PHASES.find((p) => inRange(d, p.start, p.end)) || PHASES[0];
      const maxAllowed = phase.smoke[1];
      return { date: d, cigarettes, ok: cigarettes <= maxAllowed, limit: maxAllowed };
    });

    // alcohol (group by ISO week)
    const weekKey = (iso) => {
      const dt = parse(iso);
      // simple ISO week key: year-weeknum
      const jan4 = new Date(dt.getFullYear(), 0, 4);
      const dayOfYear = Math.floor((dt - new Date(dt.getFullYear(), 0, 1)) / 86400000) + 1;
      const weekNum = Math.ceil((dayOfYear + ((jan4.getDay() + 6) % 7)) / 7);
      return `${dt.getFullYear()}-W${weekNum}`;
    };

    const byWeek = {};
    dateList.forEach((d) => {
      const k = weekKey(d);
      const drinks = Number(data[d]?.metrics?.drinksCount || 0);
      byWeek[k] = (byWeek[k] || 0) + drinks;
    });

    const alcoholWeekly = Object.keys(byWeek).map((wk) => {
      // Use latest day of that week to determine phase’s weekly limit
      const sampleDay = dateList.find((d) => weekKey(d) === wk) || dateList[dateList.length - 1];
      const phase = PHASES.find((p) => inRange(sampleDay || "", p.start, p.end)) || PHASES[PHASES.length - 1];
      const limit = phase.drinksPerWeek;
      const drinks = byWeek[wk];
      return { week: wk, drinks, limit, ok: drinks <= limit };
    });

    const smokeOkPct =
      smokeRecords.length
        ? Math.round((smokeRecords.filter((r) => r.ok).length / smokeRecords.length) * 100)
        : 100;

    const alcoholOkPct =
      alcoholWeekly.length
        ? Math.round((alcoholWeekly.filter((r) => r.ok).length / alcoholWeekly.length) * 100)
        : 100;

    return { smokeRecords, alcoholWeekly, smokeOkPct, alcoholOkPct };
  }, [data, dateList]);

  // Habit gap analysis: most missed tasks by label
  const habitGaps = useMemo(() => {
    const miss = {};
    dateList.forEach((d) => {
      (data[d]?.tasks || []).forEach((t) => {
        if (!t.done) {
          miss[t.label] = (miss[t.label] || 0) + 1;
        }
      });
    });
    return Object.entries(miss)
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [data, dateList]);

  // Recommendations (simple rules)
  const recommendations = useMemo(() => {
    const recs = [];

    if (overall.avg < 70) recs.push("Lower the number of daily tasks or bundle them into 3 anchor blocks (morning, mid-day, evening).");
    if (wellness.avgSleep && wellness.avgSleep < 6.5) recs.push("Sleep is trending low—try bringing caffeine earlier and adopt a consistent wind-down at 21:30.");
    if (wellness.avgEnergy && wellness.avgEnergy < 3) recs.push("Energy is low—experiment with a protein-rich breakfast and a 10-minute walk after lunch.");
    if (habitGaps[0]) recs.push(`“${habitGaps[0].label}” is often missed—move it earlier in the day or pair with an existing habit.`);
    if (smokeAlcohol.smokeOkPct < 80) recs.push("Smoking compliance is slipping—consider a 2-hour ‘no cigarette’ window post-workout to break the urge loop.");
    if (smokeAlcohol.alcoholOkPct < 100) recs.push("Alcohol target not always met—switch to chamomile or soda/lime at social time.");

    if (!recs.length) recs.push("Solid consistency! Consider raising weekly cardio by 10–15% to keep gains coming.");
    return recs.slice(0, 6);
  }, [overall, wellness, habitGaps, smokeAlcohol]);

  // ---------- UI ----------

  return (
    <div className="min-h-screen bg-slate-50 p-6 max-w-6xl mx-auto space-y-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">📊 Dashboard</h1>
        <Link to="/" className="px-3 py-2 border rounded-md bg-white hover:bg-slate-50">
          ← Back to Tracker
        </Link>
      </header>

      {/* KPIs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KPI label="Avg Completion" value={`${overall.avg || 0}%`} />
        <KPI label="Current Streak (≥80%)" value={streaks.current} />
        <KPI label="Longest Streak (≥80%)" value={streaks.longest} />
        <KPI label="Days Logged" value={dateList.length} />
      </div>

      {/* Completion trend + Weekly bars */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Daily Completion">
          <Sparkline series={dailyCompletion.map((d) => d.pct)} max={100} unit="%" />
          <MiniList rows={dailyCompletion.slice(-10).reverse().map((d) => [`${d.date}`, `${d.pct}% (${d.done}/${d.total})`])} />
        </Card>

        <Card title="Weekly Averages">
          <BarList rows={weeklyAverages.map((w) => ({ label: `Week ${w.week}`, value: w.avg, max: 100, suffix: "%" }))} />
        </Card>

        <Card title="Top Missed Habits">
          {habitGaps.length ? (
            <MiniList rows={habitGaps.map((h) => [h.label, `${h.count} misses`])} />
          ) : (
            <div className="text-sm text-slate-500">No consistent misses yet.</div>
          )}
        </Card>
      </div>

      {/* Wellness & Lifestyle */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Wellness Averages">
          <MiniList rows={[
            ["Sleep (hrs)", wellness.avgSleep || "—"],
            ["Mood (1–5)", wellness.avgMood || "—"],
            ["Energy (1–5)", wellness.avgEnergy || "—"],
          ]}/>
        </Card>
        <Card title="Smoking Compliance">
          <div className="text-sm mb-2">Days within limit: <b>{smokeAlcohol.smokeOkPct}%</b></div>
          <Sparkline series={smokeAlcohol.smokeRecords.map((r) => clamped(100 - (100 * r.cigarettes) / (r.limit || 1), 0, 100))} max={100} unit="%" />
        </Card>
        <Card title="Alcohol Compliance (Weekly)">
          <div className="text-sm mb-2">Weeks within limit: <b>{smokeAlcohol.alcoholOkPct}%</b></div>
          <MiniList rows={smokeAlcohol.alcoholWeekly.map((w) => [w.week, `${w.drinks}/${w.limit} OK: ${w.ok ? "✅" : "⚠️"}`])}/>
        </Card>
      </div>

      {/* Activity + Weight */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Weight Trend">
          {weightTrend.length > 1 ? (
            <>
              <Sparkline series={weightTrend.map((x) => x.w)} max={Math.max(...weightTrend.map((x) => x.w))} />
              <MiniList rows={weightTrend.slice(-8).reverse().map((x) => [x.date, `${x.w} kg`])}/>
            </>
          ) : (
            <div className="text-sm text-slate-500">Not enough data.</div>
          )}
        </Card>
        <Card title="Cardio Minutes">
          <Sparkline series={cardioTrend.map((x) => x.c)} max={Math.max(30, ...cardioTrend.map((x) => x.c))} />
          <MiniList rows={cardioTrend.slice(-8).reverse().map((x) => [x.date, `${x.c} min`])}/>
        </Card>
        <Card title="Steps">
          <Sparkline series={stepsTrend.map((x) => x.s)} max={Math.max(5000, ...stepsTrend.map((x) => x.s))} />
          <MiniList rows={stepsTrend.slice(-8).reverse().map((x) => [x.date, `${x.s} steps`])}/>
        </Card>
      </div>

      {/* Monthly Heatmap */}
      <Card title="Monthly Completion Heatmap">
        <div className="grid gap-6">
          {Object.keys(byMonth).sort().map((month) => (
            <div key={month}>
              <div className="text-xs font-semibold mb-1">{month}</div>
              <div className="flex flex-wrap gap-1">
                {byMonth[month].map(({ date, pct }) => (
                  <div
                    key={date}
                    title={`${date} — ${pct}%`}
                    className="w-3 h-3 rounded"
                    style={{ backgroundColor: heatColor(pct) }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Recommendations */}
      <Card title="Personalized Recommendations">
        <ul className="list-disc list-inside text-sm space-y-1">
          {recommendations.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
      </Card>
    </div>
  );
}

/* ---------- Small UI helpers (no external libs) ---------- */

function KPI({ label, value }) {
  return (
    <div className="p-4 bg-white rounded-xl border shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-bold">{String(value)}</div>
    </div>
  );
}

function Card({ title, children }) {
  return (
    <section className="p-4 bg-white rounded-xl border shadow-sm">
      {title && <h2 className="font-semibold mb-3">{title}</h2>}
      {children}
    </section>
  );
}

function MiniList({ rows }) {
  return (
    <div className="space-y-1 text-sm">
      {rows.map(([a, b], i) => (
        <div key={i} className="flex justify-between border-b py-1">
          <span className="pr-2 truncate">{a}</span>
          <span className="pl-2 text-slate-700">{b}</span>
        </div>
      ))}
    </div>
  );
}

function Sparkline({ series, max, unit }) {
  if (!series || series.length === 0) return <div className="text-sm text-slate-500">No data yet.</div>;
  const M = Math.max(1, max || Math.max(...series));
  return (
    <div className="w-full h-24 flex items-end gap-1">
      {series.slice(-48).map((v, i) => (
        <div
          key={i}
          title={`${v}${unit ? unit : ""}`}
          className="flex-1 bg-sky-500/70 rounded-sm"
          style={{ height: `${(100 * v) / M}%` }}
        />
      ))}
    </div>
  );
}

function BarList({ rows }) {
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i}>
          <div className="flex justify-between text-xs">
            <span>{r.label}</span>
            <span>{r.value}{r.suffix || ""}</span>
          </div>
          <div className="h-2 bg-slate-100 rounded">
            <div
              className="h-2 bg-emerald-500 rounded"
              style={{ width: `${(100 * r.value) / (r.max || 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function heatColor(pct) {
  // 0%: #e5e7eb (slate-200), 50%: #fde68a (amber-300), 100%: #34d399 (emerald-400)
  const t = clamped(pct, 0, 100) / 100;
  // simple two-step blend: gray -> amber -> green
  if (t < 0.5) {
    // gray to amber
    const k = t / 0.5;
    return mix("#e5e7eb", "#fde68a", k);
  } else {
    // amber to green
    const k = (t - 0.5) / 0.5;
    return mix("#fde68a", "#34d399", k);
  }
}
function mix(a, b, t) {
  const pa = hex(a), pb = hex(b);
  const pc = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `rgb(${pc[0]}, ${pc[1]}, ${pc[2]})`;
}
function hex(h) {
  const s = h.replace("#", "");
  return [parseInt(s.slice(0,2),16), parseInt(s.slice(2,4),16), parseInt(s.slice(4,6),16)];
}
