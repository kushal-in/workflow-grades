import { useState, useEffect } from "react";
import Head from "next/head";
import localFont from "next/font/local";

// Recursive (OFL), trimmed to the axes we use: weight, casual, mono
const rec = localFont({ src: "../fonts/recursive.woff2", weight: "300 1000", variable: "--font-rec", display: "swap" });

const REPO = "https://github.com/kushal-in/workflow-grades";

// ── Which sems start open on the grades page ──────────────────────────────
// Sem numbers as strings ("3" and "03" both mean sem 3), "1S" for summer 1.
//   ["3"]          only sem 3 open
//   ["3", "1S"]    sem 3 and summer 1 open
//   []             everything closed
//   "all"          everything open
//   ["latest"]     whichever block is newest (can mix: ["latest", "1S"])
const OPEN_TERMS = ["3"];

// IITM: S10 A9 B8 C7 D6 E4 U0. W, P, I etc. are not counted.
const GRADE_POINTS = { S: 10, A: 9, B: 8, C: 7, D: 6, E: 4, U: 0 };
const PASSED = new Set(["S", "A", "B", "C", "D", "E", "P"]);

const num = (x) => parseFloat(x) || 0;

function calcCG(courses) {
  const eligible = courses.filter(c => num(c.credit) > 0 && GRADE_POINTS[c.grade] !== undefined);
  const totalCredits = eligible.reduce((s, c) => s + num(c.credit), 0);
  const totalPoints  = eligible.reduce((s, c) => s + GRADE_POINTS[c.grade] * num(c.credit), 0);
  return totalCredits > 0 ? (totalPoints / totalCredits).toFixed(2) : null;
}

const earned = (courses) => courses.filter(c => PASSED.has(c.grade)).reduce((s, c) => s + num(c.credit), 0);

// A repeated course counts once: the latest attempt that passes `keep` replaces earlier ones (e.g. U then B).
// Expects terms in chronological order. Every attempt is still listed in its own term.
function latestAttempts(terms, keep) {
  const byCourse = new Map();
  for (const [, courses] of terms) for (const c of courses) if (keep(c)) byCourse.set(c.courseNo, c);
  return [...byCourse.values()];
}
const forCG = (terms) => latestAttempts(terms, c => GRADE_POINTS[c.grade] !== undefined);

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

// Workflow semesters: "01", "02", "03" ... and summers like "1S" / "01S".
// Returns { sem, order }: sem = block key ("3", "1S"), order = sort position (summer 1 sits between sem 2 and 3)
function parseSem(raw) {
  const s = (raw || "").trim().toUpperCase();
  let m = s.match(/^0*(\d+)$/);
  if (m) return { sem: String(Number(m[1])), order: Number(m[1]) };
  m = s.match(/^0*(\d+)\s*S$/);
  if (m) return { sem: `${Number(m[1])}S`, order: 2 * Number(m[1]) + 0.5 };
  // anything else (e.g. "JUL-NOV 2025"): its own block, sorted by date if it has one
  const year = s.match(/\b(19|20)\d{2}\b/);
  if (!year) return { sem: s || "?", order: null };
  const idx = MONTHS.map(mo => s.indexOf(mo)).filter(i => i >= 0);
  const month = idx.length ? MONTHS.findIndex(mo => s.indexOf(mo) === Math.min(...idx)) : 0;
  return { sem: s, order: 1e4 + Number(year[0]) * 12 + month };
}

function semLabel(sem) {
  if (/^\d+$/.test(sem)) return `sem ${sem}`;
  const m = sem.match(/^(\d+)S$/);
  return m ? `summer ${m[1]}` : sem.toLowerCase();
}

// [[sem, courses], ...] oldest first
function groupByTerm(grades) {
  const map = new Map();
  grades.forEach(g => {
    const p = parseSem(g.semester);
    if (!map.has(p.sem)) map.set(p.sem, { order: p.order, rows: [] });
    const t = map.get(p.sem);
    if (p.order !== null && (t.order === null || p.order < t.order)) t.order = p.order;
    t.rows.push({ g, order: p.order ?? 0 });
  });
  return [...map.entries()]
    .sort(([a, ta], [b, tb]) => {
      if (ta.order !== null && tb.order !== null) return ta.order - tb.order;
      if (ta.order !== null) return -1;
      if (tb.order !== null) return 1;
      return a.localeCompare(b);
    })
    .map(([sem, t]) => [sem, t.rows.sort((x, y) => x.order - y.order).map(r => r.g)]);
}

// "86 credits, 4 sems and a summer"
function summary(credits, terms) {
  const summers = terms.filter(([sem]) => /S$/.test(sem)).length;
  const sems = terms.length - summers;
  let out = `${credits} credit${credits === 1 ? "" : "s"}`;
  if (sems) out += `, ${sems} sem${sems === 1 ? "" : "s"}`;
  if (summers) out += `${sems ? " and" : ","} ${summers === 1 ? "a summer" : `${summers} summers`}`;
  return out;
}

const startsOpen = (sem, latest) =>
  OPEN_TERMS === "all" ||
  OPEN_TERMS.some(x => parseSem(String(x)).sem === sem) ||
  (OPEN_TERMS.includes("latest") && sem === latest);

// Workflow tends to send names in ALL CAPS; lowercase those, leave mixed case alone
// (roman numerals stay uppercase: "PHYSICS II" -> "physics II")
const tidyName = (n) =>
  n && n === n.toUpperCase() ? n.toLowerCase().replace(/\b(i{1,3}|iv|vi{0,3}|ix|x)\b/g, (r) => r.toUpperCase()) : n;

// one scale, best to worst: green -> teal -> blue -> yellow -> orange -> red
const TILE = { S: "g-s", A: "g-a", B: "g-b", C: "g-c", D: "g-d", E: "g-e", U: "g-u" };

const LOADING = [
  [0, "logging in…"],
  [3, "fetching grades…"],
  [8, "workflow is slow today…"],
  [16, "still on it…"],
];

function GitHub() {
  return (
    <a className="gh" href={REPO} target="_blank" rel="noopener noreferrer" aria-label="Source on GitHub">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor">
        <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
      </svg>
    </a>
  );
}

export default function Home() {
  const [creds, setCreds]   = useState({ username: "", password: "" });
  const [grades, setGrades] = useState(null);
  const [roll, setRoll]     = useState("");
  const [loading, setLoad]  = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError]   = useState("");
  const [hideCG, setHideCG] = useState(false);
  const [open, setOpen]     = useState(() => new Set());

  useEffect(() => {
    if (!loading) return;
    setElapsed(0);
    const t = setInterval(() => setElapsed(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [loading]);

  const fetchGrades = async (e) => {
    e?.preventDefault();
    if (loading) return;
    setLoad(true);
    setError("");
    try {
      const res  = await fetch("/api/grades", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify(creds),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !Array.isArray(data.grades)) {
        setError(data?.error || `something broke (${res.status}). try again.`);
      } else {
        const t = groupByTerm(data.grades);
        const latest = t.length ? t[t.length - 1][0] : null;
        setOpen(new Set(t.map(([sem]) => sem).filter(sem => startsOpen(sem, latest))));
        setRoll(creds.username.trim().toLowerCase());
        setGrades(data.grades);
        document.activeElement?.blur?.(); // drop the phone keyboard so the result is visible
        setCreds({ username: "", password: "" }); // nothing kept once it's used
        window.scrollTo(0, 0);
      }
    } catch {
      setError("couldn't reach the server. check your connection.");
    } finally {
      setLoad(false);
    }
  };

  const signOut = () => {
    setGrades(null);
    setRoll("");
    setError("");
    setHideCG(false);
    setOpen(new Set());
  };

  const toggle = (sem) => setOpen(prev => {
    const next = new Set(prev);
    next.has(sem) ? next.delete(sem) : next.add(sem);
    return next;
  });

  const terms = grades ? groupByTerm(grades) : [];
  const cg = grades ? calcCG(forCG(terms)) : null;
  // change since before the newest term that has any grades (ignores a term whose grades aren't out yet)
  let lastGraded = -1;
  terms.forEach(([, cs], i) => { if (cs.some(c => GRADE_POINTS[c.grade] !== undefined)) lastGraded = i; });
  const prevCG = lastGraded > 0 ? calcCG(forCG(terms.slice(0, lastGraded))) : null;
  const delta = cg && prevCG ? Number(cg) - Number(prevCG) : 0;
  const totalCredits = grades ? earned(latestAttempts(terms, c => PASSED.has(c.grade))) : 0;
  const loadingText = [...LOADING].reverse().find(([s]) => elapsed >= s)[1];

  return (
    <>
      <Head>
        <title>{cg ? `${cg} grades` : "grades?"}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content="#000000" />
        <meta name="color-scheme" content="dark" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      </Head>

      <div className={`${rec.variable} wrap`}>
        {!grades ? (
          <main className="login">
            <header className="bar"><span /><GitHub /></header>

            <h1>grades<span className="y">?</span></h1>

            <form method="post" action="/api/grades" onSubmit={fetchGrades} aria-busy={loading}>
              <label htmlFor="username" className="m">roll number</label>
              <input
                id="username"
                name="username"
                className="m"
                value={creds.username}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck="false"
                maxLength={16}
                required
                autoFocus
                onChange={(e) => setCreds(p => ({ ...p, username: e.target.value }))}
              />

              <label htmlFor="password" className="m">password</label>
              <input
                id="password"
                name="password"
                className="m"
                type="password"
                value={creds.password}
                autoComplete="current-password"
                maxLength={128}
                required
                onChange={(e) => setCreds(p => ({ ...p, password: e.target.value }))}
              />

              <button type="submit" className="go">{loading ? loadingText : "show grades"}</button>
              {error && <p className="err" role="alert">{error}</p>}
            </form>

            <footer>
              <p className="fine">
                built this for myself to check grades on my phone. you're welcome to use it. and no im not stealing your data, check the{' '}
                <a
                  href="https://github.com/kushal-in/workflow-grades#readme"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  readme
                </a>{' '}
                (read between the lines) to see how it works
              </p>
              made by kushal <s>and claude</s>
            </footer>
          </main>
        ) : (
          <main className="grades">
            <header className="bar">
              <span className="m">{roll}</span>
              <span className="bar-r">
                <GitHub />
                <button className="link" onClick={signOut}>sign out</button>
              </span>
            </header>

            {grades.length === 0 ? (
              <p className="empty">nothing on workflow yet.</p>
            ) : (
              <>
                <section className="top">
                  {cg && (
                    <div className="cg-row">
                      <button
                        className="cg"
                        onClick={() => setHideCG(h => !h)}
                        aria-pressed={hideCG}
                        aria-label={hideCG ? "Show CGPA" : `CGPA ${cg}, tap to hide`}
                        title={hideCG ? "show" : "tap to hide"}
                      >
                        {hideCG ? "x.xx" : cg}
                      </button>
                      {!hideCG && Math.abs(delta) >= 0.005 && (
                        <span className={`delta m ${delta > 0 ? "up" : "down"}`}>
                          {delta > 0 ? "↑" : "↓"} {Math.abs(delta).toFixed(2)}
                        </span>
                      )}
                    </div>
                  )}
                  <p className="sum">{summary(totalCredits, terms)}</p>
                </section>

                {[...terms].reverse().map(([sem, courses]) => {
                  const gpa = calcCG(courses);
                  const isOpen = open.has(sem);
                  return (
                    <section key={sem} className="term">
                      <button className="term-head" onClick={() => toggle(sem)} aria-expanded={isOpen}>
                        <span className="term-name">{semLabel(sem)} <span className="tog">{isOpen ? "−" : "+"}</span></span>
                        <span className="term-stats m">
                          {gpa && <>gpa <span className="y">{hideCG ? "x.xx" : gpa}</span>&nbsp;&nbsp;</>}{earned(courses)} cr
                        </span>
                      </button>
                      {isOpen && (
                        <ul>
                          {courses.map((g, i) => (
                            <li key={`${g.courseNo}-${i}`}>
                              <div className="c">
                                <div className="c-name">{tidyName(g.courseName) || g.courseNo}</div>
                                <div className="c-meta m">
                                  <span>{g.courseNo}</span>
                                  {g.type && <span>{g.type.toLowerCase()}</span>}
                                  {g.credit && <span>{g.credit} cr</span>}
                                  {g.attendance && (
                                    <span className={g.attendance.toUpperCase() === "P" ? "r" : ""}>{g.attendance}</span>
                                  )}
                                </div>
                              </div>
                              <div className={`tile ${TILE[g.grade] || ""}`} aria-label={`grade ${g.grade || "not out"}`}>
                                {g.grade || "–"}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </>
            )}
          </main>
        )}
      </div>

      <style jsx global>{`
        :root { --fg: #eceae6; --y: #ffd23f; --b: #4d86ff; --r: #ff5a4a; --panel: #101010; --tile: #222; --line: #1f1f1f; color-scheme: dark; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body { background: #000; color: var(--fg); }
        body { -webkit-font-smoothing: antialiased; -webkit-tap-highlight-color: transparent; }
        ::selection { background: var(--y); color: #000; }

        .wrap {
          font-family: var(--font-rec), ui-monospace, monospace;
          font-variation-settings: "CASL" 0, "MONO" 0;
          max-width: 560px; margin: 0 auto; min-height: 100svh;
          padding: max(18px, env(safe-area-inset-top)) 20px max(28px, env(safe-area-inset-bottom));
          display: flex; flex-direction: column;
        }
        .m { font-variation-settings: "CASL" 0, "MONO" 1; }
        .casual, .login h1, .cg, .term-name { font-variation-settings: "CASL" 1, "MONO" 0; }
        .y { color: var(--y); }
        .r { color: var(--r); }

        button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; text-align: left; }
        :focus-visible { outline: 2px solid var(--y); outline-offset: 3px; }

        .bar { display: flex; justify-content: space-between; align-items: center; font-size: 13px; min-height: 24px; }
        .bar-r { display: flex; align-items: center; gap: 16px; }
        .gh { color: var(--fg); display: flex; }
        .link { text-decoration: underline; text-underline-offset: 3px; }

        .login { display: flex; flex-direction: column; flex: 1; }
        .login h1 { font-size: 56px; font-weight: 850; line-height: 1; letter-spacing: -0.02em; margin: clamp(64px, 18vh, 150px) 0 44px; }
        .login form { display: flex; flex-direction: column; }
        .login label { font-size: 12px; margin-bottom: 4px; }
        .login input {
          font-size: 16px; color: var(--fg); background: transparent; border: 0; border-radius: 0;
          border-bottom: 2px solid var(--fg); padding: 6px 0; margin-bottom: 24px; width: 100%;
        }
        .login input:focus { outline: none; border-bottom-color: var(--b); }
        .login input:-webkit-autofill { -webkit-box-shadow: 0 0 0 100px #000 inset; -webkit-text-fill-color: var(--fg); caret-color: var(--fg); }
        .go { background: var(--y); color: #000; font-weight: 800; font-size: 15px; padding: 14px 16px; margin-top: 6px; border-radius: 14px; }
        .go:active { transform: translateY(1px); }
        .go:focus-visible { outline-color: var(--fg); }
        .err { color: var(--r); font-size: 13px; margin-top: 14px; }
        .login footer { margin-top: auto; padding-top: 48px; font-size: 13px; }
        .fine { font-size: 12px; line-height: 1.55; margin-bottom: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
        .fine a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
        .login footer s { text-decoration-color: var(--y); text-decoration-thickness: 2px; }

        .top { margin: 30px 0 6px; }
        .cg-row { display: flex; align-items: baseline; gap: 12px; }
        .cg { font-size: 64px; font-weight: 900; line-height: 1; color: var(--y); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
        .delta { font-size: 14px; }
        .delta.up { color: var(--b); }
        .delta.down { color: var(--r); }
        .sum { font-size: 14px; margin-top: 10px; }
        .empty { margin-top: 30vh; font-size: 15px; }

        .term { margin-top: 16px; background: var(--panel); padding: 16px 16px 6px; border-radius: 20px; }
        .term:first-of-type { margin-top: 28px; }
        .term-head { width: 100%; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding-bottom: 10px; }
        .term-name { font-weight: 850; font-size: 20px; }
        .tog { font-weight: 400; margin-left: 6px; }
        .term-stats { font-size: 13px; white-space: nowrap; }
        .term-head[aria-expanded="false"] { padding-bottom: 10px; }

        .term ul { list-style: none; border-top: 1px solid #2c2c2c; }
        .term li { display: flex; align-items: center; gap: 14px; padding: 13px 0; border-bottom: 1px solid var(--line); }
        .term li:last-child { border-bottom: 0; }
        .c { flex: 1; min-width: 0; }
        .c-name { font-size: 15px; font-weight: 500; line-height: 1.3; }
        .c-meta { font-size: 11px; display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 5px; }

        .tile { width: 36px; height: 36px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 16px; background: var(--tile); border-radius: 10px; }
        .g-s { background: #0f2a1c; color: #5ee09b; }
        .g-a { background: #0c2826; color: #4fd3c4; }
        .g-b { background: #11213a; color: #74aaff; }
        .g-c { background: #2c2610; color: #f2d35b; }
        .g-d { background: #2f1e0e; color: #ffa257; }
        .g-e { background: #31160f; color: #ff7f5c; }
        .g-u { background: #3a0f12; color: #ff5263; }

        /* hover styles only where a real mouse exists; on phones a tap would leave them stuck on */
        @media (hover: hover) {
          .gh:hover, .link:hover, .term-head:hover .tog { color: var(--y); }
          .go:hover { background: #ffdd66; }
        }
        .term-head:focus:not(:focus-visible), .cg:focus:not(:focus-visible) { outline: none; }
        .term-head, .cg { user-select: none; -webkit-user-select: none; touch-action: manipulation; }

        @media (min-width: 700px) {
          .wrap { padding-top: 32px; }
          .cg { font-size: 80px; }
          .term { padding: 20px 22px 8px; border-radius: 24px; }
          .c-name { font-size: 16px; }
          .c-meta { font-size: 12px; }
        }
      `}</style>
    </>
  );
}
