import React, { useEffect, useMemo, useRef, useState } from "react";


/**
 * Fit & Glow — Daily Checklist (Immediate UI + Firestore sync)
 * ------------------------------------------------------------
 * - Instant UI updates (optimistic)
 * - Every change writes to Firestore immediately (no debounce)
 * - Optional Firebase; runs fine without it
 * - No setTimeout/import mistakes
 *
 * To enable Firebase, set `.env.local` with VITE_FIREBASE_* keys.
 */

// ---------- Utilities ----------
const fmt = (d) => new Date(d).toISOString().slice(0, 10);
const todayISO = () => fmt(new Date());

// Clean out "undefined" for Firestore
function clean(obj) {
  if (Array.isArray(obj)) return obj.map((v) => clean(v));
  if (obj && typeof obj === "object") {
    const o = {};
    for (const k in obj) if (obj[k] !== undefined) o[k] = clean(obj[k]);
    return o;
  }
  return obj ?? null;
}

const PLAN_START_ISO = "2025-11-09";
const PLAN_END_ISO = "2026-02-09";

const MEAL_SCHEDULE = [
  { time: "04:15", label: "Lemon water" },
  { time: "05:00", label: "Pre-work/office: Black coffee + 5 almonds" },
  { time: "07:00", label: "Breakfast: 4 whites + 2 eggs + toast + fruit" },
  { time: "09:30", label: "Snack: Low-fat yogurt / Protein shake" },
  { time: "12:00", label: "Lunch: 2 chapatis + protein + salad" },
  { time: "14:00", label: "Hydration: Green tea" },
  { time: "16:00", label: "Pre-gym: Banana + ½ scoop whey" },
  { time: "18:00", label: "Post-gym: 1 scoop whey + grilled protein" },
  { time: "20:00", label: "Dinner: Soup + veggies + protein" },
  { time: "21:30", label: "Wind down: Chamomile tea" },
];

const GLOW_ROUTINE_MORNING = [
  "Vitamin C face wash",
  "Niacinamide serum",
  "SPF 50 sunscreen",
];
const GLOW_ROUTINE_EVENING = ["Cleanser", "Aloe vera + rose water", "Sleep (7–8 hrs)"];

const WEEKLY_SPLIT = {
  1: "Upper Body (Push)",
  2: "Light Cardio + Core",
  3: "Upper Body (Pull)",
  4: "Rest / Stretch",
  5: "Lower Body (Light Strength)",
  6: "Full Body Circuit + Cardio",
  0: "Long Walk (3–4 km)",
};

const SMOKE_ALC_PHASES = [
  { start: "2025-11-09", end: "2025-12-08", smoke: "≤ 6–7/day", alcohol: "≤ 2 drinks/week" },
  { start: "2025-12-09", end: "2026-01-08", smoke: "≤ 4–5/day", alcohol: "≤ 1 drink/week" },
  { start: "2026-01-09", end: "2026-02-09", smoke: "≤ 2–3/day", alcohol: "None before event" },
];

function phaseForDate(dateISO) {
  const t = new Date(dateISO).getTime();
  for (const p of SMOKE_ALC_PHASES) {
    const s = new Date(p.start + "T00:00:00").getTime();
    const e = new Date(p.end + "T23:59:59").getTime();
    if (t >= s && t <= e) return p;
  }
  return SMOKE_ALC_PHASES[0];
}

function dayNumberFromStart(startISO, dateISO) {
  const start = new Date(startISO + "T00:00:00");
  const current = new Date(dateISO + "T00:00:00");
  return Math.max(1, Math.floor((current - start) / (24 * 3600 * 1000)) + 1);
}

function weekNumber(startISO, dateISO) {
  const d = dayNumberFromStart(startISO, dateISO);
  return Math.floor((d - 1) / 7) + 1;
}

function defaultTasksFor(dateISO, startISO) {
  const dow = new Date(dateISO).getDay();
  const movement = WEEKLY_SPLIT[dow] || "Training/Movement";
  const wk = weekNumber(startISO, dateISO);

  const timeTasks = MEAL_SCHEDULE.map((m) => ({
    id: `${dateISO}-meal-${m.time}`,
    time: m.time,
    label: m.label,
    done: false,
    type: "meal",
  }));

  const other = [
    { id: `${dateISO}-water`, label: "Hydration 3–3.5 L (track below)", done: false, type: "meta" },
    {
      id: `${dateISO}-movement`,
      label:
        `Workout: ${movement}` +
        (wk >= 7 && wk <= 8 ? " (Toning: high reps)" : wk >= 9 && wk <= 10 ? " (Supersets)" : wk >= 11 ? " (Peak week focus)" : ""),
      done: false,
      type: "workout",
    },
    { id: `${dateISO}-stretch`, label: "Stretching / Mobility (10–15 min)", done: false, type: "workout" },
    { id: `${dateISO}-supps`, label: "Supplements (whey, creatine, fish oil, MV, D3+Ca)", done: false, type: "supp" },
  ];

  if (wk >= 5 && wk <= 6) {
    other.push({ id: `${dateISO}-cardio40`, label: "Add 40-min cardio (weeks 5–6)", done: false, type: "cardio" });
  }

  const skinMorning = GLOW_ROUTINE_MORNING.map((s, i) => ({
    id: `${dateISO}-skin-am-${i}`,
    label: `AM: ${s}`,
    done: false,
    type: "skin",
  }));
  const skinEvening = GLOW_ROUTINE_EVENING.map((s, i) => ({
    id: `${dateISO}-skin-pm-${i}`,
    label: `PM: ${s}`,
    done: false,
    type: "skin",
  }));

  return [...timeTasks, ...other, ...skinMorning, ...skinEvening];
}

// ---------- (Optional) Firebase ----------
let firebaseAvail = false;
let fb = { app: null, auth: null, db: null, analytics: null };

async function ensureFirebase() {
  if (firebaseAvail || !import.meta.env.VITE_FIREBASE_API_KEY) return fb; // not configured
  const [{ initializeApp }, { getAuth, signInAnonymously, onAuthStateChanged }, { getFirestore, doc, getDoc, setDoc }, { getAnalytics, logEvent }] =
    await Promise.all([import("firebase/app"), import("firebase/auth"), import("firebase/firestore"), import("firebase/analytics")]);

  const config = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  };

  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const analytics = config.measurementId ? getAnalytics(app) : null;

  firebaseAvail = true;
  fb = { app, auth, db, analytics, getAuth, onAuthStateChanged, doc, getDoc, setDoc, logEvent };
  try {
    await signInAnonymously(auth);
  } catch (_) {
    /* ignore */
  }
  return fb;
}

// ---------- Small components ----------
function Header({ startISO, setStartISO, dateISO, setDateISO }) {
  const dayNum = useMemo(() => dayNumberFromStart(startISO, dateISO), [startISO, dateISO]);
  return (
    <header className="sticky top-0 z-50 bg-white/80 backdrop-blur border-b border-slate-200">
      <div className="max-w-4xl mx-auto px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Fit & Glow — Daily Checklist</h1>
          <p className="text-xs text-slate-600">Day {dayNum} • {dateISO}</p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium">Plan start</label>
            <input type="date" className="px-2 py-1 border rounded-md text-sm" value={startISO} onChange={(e) => setStartISO(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium">Date</label>
            <input type="date" className="px-2 py-1 border rounded-md text-sm" value={dateISO} onChange={(e) => setDateISO(e.target.value)} />
          </div>
        </div>
      </div>
    </header>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="p-4 rounded-2xl border bg-white shadow-sm flex-1 min-w-[140px]">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-xl font-semibold leading-tight">{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}

function SmokingAlcoholGuidance({ dateISO }) {
  const phase = phaseForDate(dateISO);
  return (
    <div className="p-4 rounded-2xl border bg-white shadow-sm">
      <div className="text-sm font-semibold">Smoking & Alcohol Limits</div>
      <div className="text-xs text-slate-500">Guidance varies by phase</div>
      <div className="mt-2 text-sm">
        <div>Smoking: <span className="font-medium">{phase.smoke}</span></div>
        <div>Alcohol: <span className="font-medium">{phase.alcohol}</span></div>
      </div>
    </div>
  );
}

function TaskRow({ task, onToggle, onEdit, onTimeChange, onDelete }) {
  return (
    <div className="grid grid-cols-[auto_minmax(64px,1fr)_1fr_auto] items-center gap-2 px-3 py-2 rounded-xl border bg-white">
      <input type="checkbox" checked={task.done} onChange={() => onToggle(task.id)} className="h-4 w-4" aria-label={`Toggle ${task.label}`} />
      <input type="time" value={task.time || ""} onChange={(e) => onTimeChange(task.id, e.target.value)} className="px-2 py-1 border rounded-md text-sm w-full" />
      <input type="text" value={task.label} onChange={(e) => onEdit(task.id, e.target.value)} className="px-2 py-1 border rounded-md text-sm w-full" />
      <button onClick={() => onDelete(task.id)} className="text-xs px-2 py-1 border rounded-md hover:bg-red-50">Del</button>
    </div>
  );
}

function TasksPanel({ dateISO, tasks, onChange }) {
  const [newTime, setNewTime] = useState("");
  const [newLabel, setNewLabel] = useState("");

  // Local helper: produce a new task array and return it (caller will save)
  const mapTasks = (fn) => {
    const base = tasks || [];
    const next = fn(base);
    return next;
  };

  const onToggle = (id) => onChange(mapTasks((arr) => arr.map((t) => (t.id === id ? { ...t, done: !t.done } : t))));
  const onEdit = (id, label) => onChange(mapTasks((arr) => arr.map((t) => (t.id === id ? { ...t, label } : t))));
  const onTimeChange = (id, time) => onChange(mapTasks((arr) => arr.map((t) => (t.id === id ? { ...t, time } : t))));
  const onDelete = (id) => onChange(mapTasks((arr) => arr.filter((t) => t.id !== id)));

  const addTask = () => {
    if (!newLabel.trim()) return;
    const task = {
      id: `${dateISO}-custom-${Date.now()}`,
      time: newTime || "",
      label: newLabel.trim(),
      done: false,
      type: "custom",
    };
    onChange([task, ...(tasks || [])]);
    setNewTime("");
    setNewLabel("");
  };

  const sorted = useMemo(() => {
  return [...(tasks || [])].sort((a, b) => {
    if (a.time && b.time) return a.time.localeCompare(b.time);
    if (a.time) return -1;
    if (b.time) return 1;
    return (a.label || "").localeCompare(b.label || "");
  });
}, [tasks]);


  const completed = sorted.filter((t) => t.done).length;

  return (
    <section className="space-y-3">
      <div className="flex items-end gap-2 flex-wrap">
        <div className="flex-1 min-w-[180px]">
          <label className="text-xs block mb-1">Time</label>
          <input type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} className="w-full px-2 py-1 border rounded-md text-sm" />
        </div>
        <div className="flex-[2] min-w-[220px]">
          <label className="text-xs block mb-1">Task</label>
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Add custom task"
            className="w-full px-2 py-1 border rounded-md text-sm"
          />
        </div>
        <button onClick={addTask} className="h-9 px-3 border rounded-md text-sm font-medium">Add</button>
        <div className="ml-auto text-xs text-slate-600">Completed: <span className="font-semibold">{completed}</span> / {sorted.length}</div>
      </div>

      <div className="space-y-2">
        {sorted.map((t) => (
          <TaskRow key={t.id} task={t} onToggle={onToggle} onEdit={onEdit} onTimeChange={onTimeChange} onDelete={onDelete} />
        ))}
        {sorted.length === 0 && <div className="text-sm text-slate-500 border rounded-xl p-4 bg-white">No tasks yet. Add your first one above.</div>}
      </div>
    </section>
  );
}

function NotesPanel({ value, onChange }) {
  return (
    <div className="p-4 rounded-2xl border bg-white shadow-sm">
      <div className="text-sm font-semibold mb-1">Notes</div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-h-[120px] px-3 py-2 border rounded-md text-sm"
        placeholder="How did today go? Energy, mood, wins, setbacks…"
      />
    </div>
  );
}

function ProgressPanel({ weight, setWeight, cardio, setCardio }) {
  return (
    <div className="p-4 rounded-2xl border bg-white shadow-sm">
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs block mb-1">Weight (kg)</label>
          <input type="number" inputMode="decimal" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} className="w-full px-2 py-1 border rounded-md text-sm" />
        </div>
        <div>
          <label className="text-xs block mb-1">Cardio minutes</label>
          <input type="number" inputMode="numeric" step="1" value={cardio} onChange={(e) => setCardio(e.target.value)} className="w-full px-2 py-1 border rounded-md text-sm" />
        </div>
      </div>
      <p className="text-xs text-slate-500 mt-2">Tip: weeks 5–6 add a 40-min cardio session.</p>
    </div>
  );
}

function FooterInfo() {
  return (
    <footer className="text-[11px] text-slate-500 py-10 text-center italic">
      Your body remembers everything you do for it. — Rishwanth 🕊️
    </footer>
  );
}


// ---------- Main ----------
const STORAGE_KEY = "fitglow.tracker.v2";

export default function FitGlowTracker() {
  const [startISO, setStartISO] = useState(localStorage.getItem("fitglow.start") || PLAN_START_ISO);
  const [dateISO, setDateISO] = useState(localStorage.getItem("fitglow.date") || todayISO());

  // Single object for the CURRENT day → avoids double-writes and stale closures
  const [day, setDay] = useState(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed[dateISO] || {
        tasks: defaultTasksFor(dateISO, startISO),
        hydration: 0,
        notes: "",
        metrics: {},
      };
    } catch {
      return { tasks: defaultTasksFor(dateISO, startISO), hydration: 0, notes: "", metrics: {} };
    }
  });

  // Firebase user id
  const [uid, setUid] = useState(null);

  // Persist this day's data to localStorage (as a cache)
  const persistLocal = (nextDay) => {
    const bag = (() => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    })();
    bag[dateISO] = nextDay;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bag));
    localStorage.setItem("fitglow.start", startISO);
    localStorage.setItem("fitglow.date", dateISO);
  };

  // Write to Firestore immediately (if configured)
  const saveToCloud = async (nextDay) => {
    if (!firebaseAvail || !uid) return;
    const { db, doc, setDoc, logEvent, analytics } = fb;
    const payload = clean({
      ...nextDay,
      startISO,
      updatedAt: Date.now(),
    });
    await setDoc(doc(db, `users/${uid}/days/${dateISO}`), payload, { merge: true });
    if (analytics && logEvent) logEvent(analytics, "save_day_now", { date: dateISO });
  };

  // Single entry-point for any change: optimistic UI, local cache, then cloud
  const updateDay = async (mutator) => {
    setDay((prev) => {
      const next = typeof mutator === "function" ? mutator(prev) : mutator;
      persistLocal(next);
      // Kick the cloud save without waiting for setState to finish
      saveToCloud(next).catch(() => {});
      return next; // immediate UI
    });
  };

  // When date changes: load defaults/local first → then try cloud
  useEffect(() => {
    // load from local first for instant UI
    let local = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      local = parsed[dateISO] || null;
    } catch {}

    const base = local || { tasks: defaultTasksFor(dateISO, startISO), hydration: 0, notes: "", metrics: {} };
    setDay(base);

    // now load cloud if available and adopt it
    (async () => {
      const r = await ensureFirebase();
      if (!r?.auth) return; // no firebase – fine; stays local-only

      const { onAuthStateChanged, getAuth, db, doc, getDoc, logEvent, analytics } = fb;
      onAuthStateChanged(getAuth(), async (user) => {
        if (!user) return;
        setUid(user.uid);

        try {
          const snap = await getDoc(doc(db, `users/${user.uid}/days/${dateISO}`));
          if (snap.exists()) {
            const d = snap.data();
            const cloudDay = {
              tasks: Array.isArray(d.tasks) ? d.tasks : base.tasks,
              hydration: typeof d.hydration === "number" ? d.hydration : base.hydration,
              notes: typeof d.notes === "string" ? d.notes : base.notes,
              metrics: d.metrics || base.metrics,
            };
            setDay(cloudDay);
            persistLocal(cloudDay);
            if (analytics && logEvent) logEvent(analytics, "open_day", { date: dateISO });
          } else {
            // seed cloud with what we have
            await saveToCloud(base);
            if (analytics && logEvent) logEvent(analytics, "open_day", { date: dateISO });
          }
        } catch {
          // ignore network errors; user keeps using local
        }
      });
    })();
  }, [dateISO, startISO]);

  // Derived info
  const dayNum = dayNumberFromStart(startISO, dateISO);
  const phase = phaseForDate(dateISO);
  const completed = (day.tasks || []).filter(t => t.done).length;
const total = (day.tasks || []).length || 1;
const completionPercent = Math.round((completed / total) * 100);


  // Handlers that call updateDay (UI → Cloud)
  const changeTasks = (nextTasks) => updateDay((prev) => ({ ...prev, tasks: nextTasks }));
  const changeHydration = (v) => updateDay((prev) => ({ ...prev, hydration: Math.max(0, Math.min(14, Number(v) || 0)) }));
  const changeNotes = (v) => updateDay((prev) => ({ ...prev, notes: v }));
  const setWeight = (v) => updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), weight: v } }));
  const setCardio = (v) => updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), cardio: v } }));
  // NEW: extra metrics setters for dashboard depth
const setSleepHours = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), sleepHours: v } }));

const setMood = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), mood: v } })); // 1..5

const setEnergy = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), energy: v } })); // 1..5

const setCigarettes = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), cigarettesCount: v } }));

const setDrinks = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), drinksCount: v } }));

const setWorkoutMinutes = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), workoutMinutes: v } }));

const setSteps = (v) =>
  updateDay((prev) => ({ ...prev, metrics: { ...(prev.metrics || {}), steps: v } }));


  // Export / Import
  const exportJSON = () => {
    const payload = {
      version: 3,
      exportedAt: new Date().toISOString(),
      startISO,
      dateISO,
      day,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fitglow-${dateISO}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importJSON = (file) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const obj = JSON.parse(reader.result);
        if (obj?.day) {
          await updateDay(obj.day);
        }
        if (obj.startISO) setStartISO(obj.startISO);
      } catch {
        alert("Invalid file");
      }
    };
    reader.readAsText(file);
  };

  const weight = day.metrics?.weight || "";
  const cardio = day.metrics?.cardio || "";

  return (
    <div className="min-h-dvh bg-slate-50">
      <Header startISO={startISO} setStartISO={setStartISO} dateISO={dateISO} setDateISO={setDateISO} />

      <main className="max-w-4xl mx-auto p-4 space-y-4">
        {/* Top row stats */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
  <Stat label="Day" value={dayNum} sub={`${startISO} → ${PLAN_END_ISO}`} />
  <Stat label="Week" value={weekNumber(startISO, dateISO)} sub="Auto-adjusts tasks" />
  <Stat label="Smoking limit" value={phase.smoke} sub="Phase guidance" />
  <Stat label="Alcohol limit" value={phase.alcohol} sub="Phase guidance" />
  <Stat label="Completion" value={`${completionPercent}%`} sub={`${completed}/${total} tasks`} />
</div>

<button
  onClick={() => (window.location.href = "/dashboard")}
  className="px-3 py-2 border rounded-md text-sm bg-white font-semibold bg-blue-50 hover:bg-blue-100"
>
  Dashboard
</button>


        {/* Actions */}
        <div className="flex flex-wrap gap-2">
          <button onClick={exportJSON} className="px-3 py-2 border rounded-md text-sm bg-white">Export data</button>
          <label className="px-3 py-2 border rounded-md text-sm bg-white cursor-pointer">
            Import data
            <input type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importJSON(e.target.files[0])} />
          </label>
          <button
            onClick={() => {
              const fresh = { tasks: defaultTasksFor(dateISO, startISO), hydration: 0, notes: "", metrics: {} };
              updateDay(fresh);
            }}
            className="px-3 py-2 border rounded-md text-sm bg-white"
          >
            Reset today
          </button>
        </div>

        {/* Panels */}
        <div className="grid md:grid-cols-3 gap-3">
          <div className="md:col-span-2 space-y-3">
            <TasksPanel dateISO={dateISO} tasks={day.tasks} onChange={changeTasks} />
          </div>
          <div className="space-y-3">
            {/* Hydration */}
            <div className="p-4 rounded-2xl border bg-white shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold">Hydration</div>
                  <div className="text-xs text-slate-500">Target: 12–14 cups</div>
                </div>
                <div className="flex items-center gap-2">
                  <button className="px-2 py-1 border rounded-md" onClick={() => changeHydration((day.hydration || 0) - 1)}>−</button>
                  <div className="font-semibold tabular-nums" aria-live="polite">{day.hydration || 0}/14</div>
                  <button className="px-2 py-1 border rounded-md" onClick={() => changeHydration((day.hydration || 0) + 1)}>+</button>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-7 gap-2">
                {Array.from({ length: 14 }).map((_, i) => (
                  <div key={i} className={"h-2 rounded-full border " + (i < (day.hydration || 0) ? "bg-sky-500/70 border-sky-500" : "bg-slate-100 border-slate-200")} />
                ))}
              </div>
            </div>

            <ProgressPanel
              weight={weight}
              setWeight={(v) => setWeight(v)}
              cardio={cardio}
              setCardio={(v) => setCardio(v)}
            />
            <SmokingAlcoholGuidance dateISO={dateISO} />
            {/* NEW: Wellness quick inputs */}
<div className="p-4 rounded-2xl border bg-white shadow-sm">
  <div className="text-sm font-semibold mb-2">Wellness</div>
  <div className="grid grid-cols-3 gap-3">
    <div>
      <label className="text-xs block mb-1">Sleep (hrs)</label>
      <input
        type="number"
        inputMode="decimal"
        step="0.1"
        value={day.metrics?.sleepHours || ""}
        onChange={(e) => setSleepHours(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
    <div>
      <label className="text-xs block mb-1">Mood (1–5)</label>
      <input
        type="number"
        inputMode="numeric"
        min="1"
        max="5"
        value={day.metrics?.mood || ""}
        onChange={(e) => setMood(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
    <div>
      <label className="text-xs block mb-1">Energy (1–5)</label>
      <input
        type="number"
        inputMode="numeric"
        min="1"
        max="5"
        value={day.metrics?.energy || ""}
        onChange={(e) => setEnergy(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
  </div>
</div>

{/* NEW: Smoking & Alcohol logging */}
<div className="p-4 rounded-2xl border bg-white shadow-sm">
  <div className="text-sm font-semibold mb-2">Smoking & Alcohol</div>
  <div className="grid grid-cols-2 gap-3">
    <div>
      <label className="text-xs block mb-1">Cigarettes (today)</label>
      <input
        type="number"
        inputMode="numeric"
        min="0"
        value={day.metrics?.cigarettesCount || ""}
        onChange={(e) => setCigarettes(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
    <div>
      <label className="text-xs block mb-1">Drinks (today)</label>
      <input
        type="number"
        inputMode="numeric"
        min="0"
        value={day.metrics?.drinksCount || ""}
        onChange={(e) => setDrinks(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
  </div>
</div>

{/* NEW: Activity logging */}
<div className="p-4 rounded-2xl border bg-white shadow-sm">
  <div className="text-sm font-semibold mb-2">Activity</div>
  <div className="grid grid-cols-2 gap-3">
    <div>
      <label className="text-xs block mb-1">Workout (min)</label>
      <input
        type="number"
        inputMode="numeric"
        step="1"
        min="0"
        value={day.metrics?.workoutMinutes || ""}
        onChange={(e) => setWorkoutMinutes(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
    <div>
      <label className="text-xs block mb-1">Steps</label>
      <input
        type="number"
        inputMode="numeric"
        step="1"
        min="0"
        value={day.metrics?.steps || ""}
        onChange={(e) => setSteps(e.target.value)}
        className="w-full px-2 py-1 border rounded-md text-sm"
      />
    </div>
  </div>
</div>

            <NotesPanel value={day.notes || ""} onChange={changeNotes} />
          </div>
        </div>
      </main>

      <FooterInfo />
    </div>
  );
}
