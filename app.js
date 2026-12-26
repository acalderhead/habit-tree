/* Habit Tree: all data lives in this browser's localStorage under one key. */
(() => {
const KEY = "habitTree.v1";
const $ = s => document.querySelector(s);
const app = $("#app"), sheet = $("#sheet"), scrim = $("#scrim"), dialog = $("#ask");
const wide = matchMedia("(min-width: 960px)");
const framed = self !== top; /* a claude.ai preview blocks downloads and browser dialogs */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);

/* ---------- dates (local time, keys are YYYY-MM-DD) ---------- */
/* the same few dates are worked out thousands of times per tap, so date math remembers its answers */
const memo = f => { const seen = new Map(); return (...a) => { const k = a.join(); if (!seen.has(k)) seen.set(k, f(...a)); return seen.get(k); }; };
const dkey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const add = memo((k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return dkey(d); });
const today = () => dkey(new Date());
const fmt = (k, o) => parse(k).toLocaleDateString("en-US", o);
const money = n => "$" + (Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------- cadence ---------- */
const CADENCE = { daily: ["Daily", "day"], weekly: ["Weekly", "week"], biweekly: ["Every 2 Weeks", "2-week period"], monthly: ["Monthly", "month"] };
const cadence = h => h.cadence || "daily";
const dayNumber = memo(k => { const [y, m, d] = k.split("-").map(Number); return Date.UTC(y, m - 1, d) / 864e5; });
/* weeks start on Sunday; day number 3 (1970-01-04) was a Sunday */
const period = (h, k) => ({ daily: k, weekly: Math.floor((dayNumber(k) - 3) / 7), biweekly: Math.floor((dayNumber(k) - 3) / 14), monthly: k.slice(0, 7) })[cadence(h)];
/* a week or 2 weeks belongs to the month that holds most of its days; an even split goes to the month it ends in */
const LENGTH = { weekly: 7, biweekly: 14 };
const periodStart = (h, k) => { const n = LENGTH[cadence(h)]; return n ? add(k, -((dayNumber(k) - 3) % n)) : cadence(h) === "monthly" ? k.slice(0, 8) + "01" : k; };
const home = (h, k) => { const n = LENGTH[cadence(h)]; return (n ? add(periodStart(h, k), n >> 1) : k).slice(0, 7); };
/* first days of the periods that belong to month m */
const periodsIn = (h, m) => { const n = LENGTH[cadence(h)], a = []; if (!n) return [m + "-01"]; for (let d = periodStart(h, m + "-01"); d.slice(0, 7) <= m; d = add(d, n)) if (home(h, d) === m) a.push(d); return a; };
const daysIn = memo(k => { const [y, m] = k.split("-").map(Number); return new Date(y, m, 0).getDate(); });

/* ---------- storage ---------- */
const blank = () => ({ v: 1, sample: false, groups: [], habits: [], log: {} });
const isObj = x => !!x && typeof x === "object" && !Array.isArray(x);
const isDay = k => /^\d{4}-\d{2}-\d{2}$/.test(k);
const isId = x => typeof x === "string" && /^\w+$/.test(x);
const isItem = x => isObj(x) && isId(x.id) && typeof x.name === "string";
const optional = (x, test) => x === undefined || test(x);
const isText = x => typeof x === "string";
const isBonus = b => isObj(b) && Object.entries(b).every(([m, x]) => /^\d{4}-\d{2}$/.test(m) && isObj(x) && x.amount >= 0 && Number.isFinite(x.amount) && Number.isFinite(x.pct || x.days) && (x.pct || x.days) > 0);
const isSpans = a => Array.isArray(a) && a.every(p => isObj(p) && isDay(p.from) && optional(p.to, isDay));
const isAreas = a => Array.isArray(a) && a.every(x => isObj(x) && isText(x.name) && optional(x.about, isText));
const isTasks = a => Array.isArray(a) && a.every(t => isItem(t) && isDay(t.from) && optional(t.done, isDay) && optional(t.gone, isDay));
const isReport = r => isObj(r) && optional(r.note, isText) && optional(r.pct, n => n >= 0 && n <= 100);
const valid = s => isObj(s) && s.v === 1 && isObj(s.log) && Array.isArray(s.groups) && Array.isArray(s.habits)
  && optional(s.title, isText) && optional(s.about, isText) && optional(s.finance, x => typeof x === "boolean") && optional(s.tolerance, x => x >= 0 && x <= 50)
  && s.groups.every(g => isItem(g) && optional(g.about, isText) && optional(g.areas, isAreas))
  && s.habits.every(h => isItem(h) && Number.isFinite(h.value) && isDay(h.created)
    && optional(h.past, a => Array.isArray(a) && a.every(p => isObj(p) && isDay(p.to) && Number.isFinite(p.value)))
    && optional(h.kind, x => x === "okr") && optional(h.cadence, x => x in CADENCE) && optional(h.spans, isSpans) && optional(h.tasks, isTasks) && optional(h.finished, x => x === "" || isDay(x)) && optional(h.bonus, isBonus)
    && [h.area, h.about, h.code].every(x => optional(x, isText)) && optional(h.due, isDay) && optional(h.follows, isId))
  && Object.entries(s.log).every(([k, ids]) => isDay(k) && Array.isArray(ids) && ids.every(isId))
  && optional(s.reports, r => isObj(r) && Object.entries(r).every(([k, x]) => isDay(k) && isObj(x) && Object.entries(x).every(([id, y]) => isId(id) && isReport(y))));
/* Unreadable data is set aside under BAD, never overwritten. Settings offers it as a download. */
const BAD = KEY + ".unreadable";
const load = () => {
  const raw = localStorage.getItem(KEY);
  if (raw === null) return blank();
  try { const s = JSON.parse(raw); if (valid(s)) return s; } catch (e) {}
  localStorage.setItem(BAD, raw);
  return blank();
};
/* a small in-page dialog; with no action it only informs */
let onYes = null;
const ask = (text, label, yes) => {
  onYes = yes;
  dialog.innerHTML = `<p>${esc(text)}</p><div class="btns">${yes ? `<button class="btn" type="button" data-a="no">Cancel</button>` : ""}<button class="btn p" type="button" data-a="yes">${esc(label || "OK")}</button></div>`;
  if (!dialog.open) dialog.showModal();
};
/* how this device shows the app. Kept apart from the habits, so a backup never carries it. index.html applies the theme before the first paint. */
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(`habitTree.${k}`); if (v) localStorage.setItem(`habitTree.${k}`, v); else localStorage.removeItem(`habitTree.${k}`); } catch (e) {} };
const root = document.documentElement, bars = [...document.querySelectorAll("meta[name=theme-color]")], barColors = bars.map(m => m.content);
const paintBars = () => bars.forEach((m, i) => { m.content = root.dataset.theme && pref("theme") ? barColors[+(root.dataset.theme === "dark")] : barColors[i]; });
const setTheme = v => { pref("theme", v); if (v) root.dataset.theme = v; else delete root.dataset.theme; paintBars(); };
paintBars();
const fresh = localStorage.getItem(KEY) === null;
let S = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { ask("This change could not be saved. Export a backup from Settings."); } };
save();

/* ---------- view state (not saved) ---------- */
let day = today(), unlocked = null, open = null, lastToday = today();
let sel = { type: "root" }, filter = "all", kind = "day", reordering = false, draft = null, starter = null;

/* ---------- queries ---------- */
const groups = (all) => S.groups.filter(g => all || !g.archived).sort((a, b) => a.order - b.order);
const done = (k, id) => (S.log[k] || []).includes(id);
const liveOn = (x, k) => !x.archived || k < (x.archivedOn || "");
/* h.spans lists when a habit was active, as { from, to? }. Without it, the habit has been active since it was created. */
const activeOn = (h, k) => h.created <= k && (!h.spans || h.spans.some(p => p.from <= k && (!p.to || k <= p.to)));
const activeFrom = (h, k) => h.spans ? (h.spans.find(p => p.from <= k && (!p.to || k <= p.to)) || { from: k }).from : h.created;
/* everything the tree shows on a day, inactive habits included; a finished habit stays on its day even after it or its group is archived */
const shownOn = k => S.habits.filter(h => done(k, h.id) || (h.created <= k && liveOn(h, k) && liveOn(S.groups.find(g => g.id === h.groupId) || {}, k))).sort((a, b) => a.order - b.order);
const habitsOn = k => shownOn(k).filter(h => done(k, h.id) || activeOn(h, k));
const isOkr = h => h.kind === "okr";
/* h.value is the current value; h.past holds earlier values as { to: last day it applied, value }, oldest first */
const valueOn = (h, k) => ((h.past || []).find(p => k <= p.to) || h).value;
const setValue = (h, v) => {
  const y = add(today(), -1), past = h.past || [];
  if (v !== h.value && h.created <= y && !past.some(p => p.to === y)) h.past = [...past, { to: y, value: h.value }];
  h.value = v;
};
/* ---------- bonuses ---------- */
/* finance mode off hides every amount and changes none of them */
const finance = () => S.finance !== false;
const planName = () => S.title || "Habits";
/* the plan's name is the page title, the base of the tree, and the name an iPhone offers for the home screen */
const paintName = () => { $("h1").textContent = document.title = planName(); $("meta[name=apple-mobile-web-app-title]").content = planName(); };
/* the percent of a month that can be missed while still reaching the full amount; the rest is the goal */
const tolerance = () => S.tolerance ?? 10;
const goalPct = () => 100 - tolerance();
/* h.bonus holds { "YYYY-MM": { amount, pct } } or { amount, days }. An entry applies from its month until the next entry. */
const bonusOn = (h, k) => { const m = Object.keys(h.bonus || {}).filter(x => x <= k.slice(0, 7)).sort().pop(); return m && h.bonus[m].amount ? h.bonus[m] : null; };
/* how many times earn the full amount in the month of k */
const fullCount = (h, k) => {
  const b = bonusOn(h, k) || { pct: goalPct() }, times = cadence(h) === "daily" ? daysIn(k) : periodsIn(h, k.slice(0, 7)).length;
  return b.days || b.pct / 100 * times;
};
/* only the first check-off in a week, 2 weeks or month counts */
const counts = (h, k) => { if (!done(k, h.id)) return false; if (cadence(h) === "daily") return true; for (let d = add(k, -1); period(h, d) === period(h, k); d = add(d, -1)) if (done(d, h.id)) return false; return true; };
const countTo = (h, k, m = k.slice(0, 7)) => { let n = 0; for (let d = LENGTH[cadence(h)] ? add(m + "-01", -13) : m + "-01"; d <= k; d = add(d, 1)) if (counts(h, d) && home(h, d) === m) n++; return n; };
/* a month's last week can run into the next month, so the month's last day shows its final count */
const closing = k => +k.slice(8) === daysIn(k) ? add(k, 13) : k;
const monthCount = (h, k) => countTo(h, closing(k), k.slice(0, 7));
/* the monthly amount is a ceiling: once it is reached, more days add nothing */
const bonusTo = (h, k, n) => { const b = bonusOn(h, k); return b ? Math.min(b.amount, b.amount / fullCount(h, k) * n) : 0; };
const earnedOn = (h, k) => { if (!done(k, h.id)) return 0; const m = home(h, k), first = m + "-01", n = bonusOn(h, first) && counts(h, k) ? countTo(h, k, m) : 0; return valueOn(h, k) + (n ? bonusTo(h, first, n) - bonusTo(h, first, n - 1) : 0); };
const setBonus = (h, amount, unit, n) => {
  const old = bonusOn(h, today());
  if (old ? old.amount === amount && old[unit] === n : !amount) return;
  h.bonus = { ...h.bonus, [today().slice(0, 7)]: { amount, [unit]: n } };
};
/* the month's total is the sum of the active habits' own amounts */
const payable = () => habitsOn(today()).filter(h => !isOkr(h) && activeOn(h, today()));
const monthTotal = () => payable().reduce((t, h) => t + (bonusOn(h, today()) || { amount: 0 }).amount, 0);
const needsAmount = () => { const hs = payable(); return finance() && hs.length > 0 && !hs.some(h => bonusOn(h, today()) || h.value); };
/* a new total keeps each habit's share; the first one is split evenly. Rounding the running sum makes the parts add up to the cent. */
const setMonthTotal = total => {
  const all = payable(), had = all.filter(h => bonusOn(h, today())), hs = had.length ? had : all, old = monthTotal(), cents = Math.round(total * 100);
  let share = 0, paid = 0;
  hs.map(h => { share += had.length ? bonusOn(h, today()).amount / old : 1 / hs.length; const upTo = Math.round(cents * share + 1e-6), part = upTo - paid; paid = upTo; return part / 100; })
    .forEach((amount, i) => { const b = bonusOn(hs[i], today()) || { pct: goalPct() }; setBonus(hs[i], amount, b.days ? "days" : "pct", b.days || b.pct); });
};
/* a habit still on the old goal moves to the new one from this month on; one with its own goal keeps it */
const setTolerance = v => {
  const old = goalPct(); S.tolerance = v;
  S.habits.forEach(h => { const b = bonusOn(h, today()); if (b && b.pct === old) setBonus(h, b.amount, "pct", goalPct()); });
};
const monthStats = k => {
  const hs = S.habits.filter(h => !isOkr(h)); let got = 0;
  for (let d = k.slice(0, 8) + "01"; d <= k; d = add(d, 1)) hs.forEach(h => { if (done(d, h.id)) got += valueOn(h, d); });
  hs.forEach(h => { got += bonusTo(h, k, monthCount(h, k)); });
  return { got, pool: hs.reduce((t, h) => { const b = bonusOn(h, k); return t + (b && ((activeOn(h, k) && liveOn(h, k)) || monthCount(h, k)) ? b.amount : 0); }, 0),
    pace: hs.reduce((t, h) => t + (activeOn(h, k) && liveOn(h, k) ? bonusTo(h, k, expected(h, k)) : 0), 0) };
};
/* weeks, 2 weeks and months kept in the month of k, out of those that belong to it. A period is owed if the habit is active when it ends. */
const groupLive = (h, k) => liveOn(S.groups.find(g => g.id === h.groupId) || {}, k);
const keptStats = k => {
  const m = k.slice(0, 7), to = closing(k);
  let n = 0, of = 0;
  S.habits.filter(h => !isOkr(h) && !isDaily(h)).forEach(h => periodsIn(h, m).forEach(s => {
    const e = LENGTH[cadence(h)] ? add(s, LENGTH[cadence(h)] - 1) : m + "-" + daysIn(s); let hit = false;
    for (let d = s; d <= e && d <= to; d = add(d, 1)) if (done(d, h.id)) { hit = true; break; }
    if (hit) n++;
    if (hit || (activeOn(h, e) && liveOn(h, e) && groupLive(h, e))) of++;
  }));
  return { n, of };
};
/* active milestones; one finished in an earlier month drops out */
const projectStats = k => {
  const before = add(k.slice(0, 8) + "01", -1), hs = S.habits.filter(h => isOkr(h) && activeOn(h, k) && liveOn(h, k) && groupLive(h, k) && !complete(h, before)).map(h => taskCount(h, k));
  return { n: hs.reduce((t, x) => t + x.n, 0), of: hs.reduce((t, x) => t + x.of, 0) };
};
/* only daily habits are due every day. Anything else done that day, such as a weekly habit or work on an OKR, counts as a project. */
const isDaily = h => !isOkr(h) && cadence(h) === "daily";
const dayStats = k => {
  const hs = habitsOn(k), due = hs.filter(isDaily), n = due.filter(h => done(k, h.id)).length, got = hs.reduce((t, h) => t + earnedOn(h, k), 0);
  const left = () => due.filter(h => !done(k, h.id)).reduce((t, h) => { const c = countTo(h, k); return t + valueOn(h, k) + bonusTo(h, k, c + 1) - bonusTo(h, k, c); }, 0);
  return { got, get could() { return got + left(); }, n, of: due.length, projects: hs.filter(h => !isDaily(h) && done(k, h.id)).length };
};
/* 0 to 1, for shading a day; a day with only projects still shows */
const dayShare = s => Math.max(s.of ? s.n / s.of : 0, s.projects ? 0.2 : 0);
const earned = (id, to = today()) => Object.keys(S.log).filter(k => k <= to).reduce((t, k) => t + S.habits.filter(h => !id || h.id === id).reduce((a, h) => a + earnedOn(h, k), 0), 0);

/* ---------- status ---------- */
const report = (k, id) => ((S.reports || {})[k] || {})[id] || {};
const reportDays = id => Object.keys(S.reports || {}).filter(k => S.reports[k][id]).sort().reverse();
/* A project is done or not. h.finished is the day it was marked complete, or "" once reopened. Older data has percent reports instead, where 100 means complete. */
const complete = (h, k) => { if (h.finished !== undefined) return !!h.finished && h.finished <= k; const d = reportDays(h.id).find(x => x <= k && report(x, h.id).pct !== undefined); return !!d && report(d, h.id).pct >= 100; };
/* tasks as of day k. Each has the day it was added, and maybe the day it was done or removed. */
const tasksOn = (h, k) => (h.tasks || []).filter(t => t.from <= k && !(t.gone && t.gone <= k));
const taskDone = (t, k) => !!t.done && t.done <= k;
/* a project without tasks counts as one; a complete one counts in full */
const taskCount = (h, k) => { const a = tasksOn(h, k), of = a.length || 1; return { n: complete(h, k) ? of : a.filter(t => taskDone(t, k)).length, of }; };
const taskText = h => { const a = tasksOn(h, day); return a.length ? `${a.filter(t => taskDone(t, day)).length} of ${a.length}` : ""; };
const donePeriod = (h, k) => { for (let d = k; period(h, d) === period(h, k); d = add(d, -1)) if (done(d, h.id)) return d; return null; };
const STATUS = { on: "On track", risk: "At risk", late: "Off track", full: "Complete", open: "In progress", off: "Inactive" };
const byGap = gap => gap >= -5 ? "on" : gap >= -15 ? "risk" : "late";
/* full periods missed in a row before the current one */
const misses = (h, k) => {
  const from = activeFrom(h, k), list = [];
  for (let d = k; d >= from && list.length < 4; d = add(d, -1)) { let x = list[list.length - 1]; if (!x || x.p !== period(h, d)) list.push(x = { p: period(h, d) }); x.done = x.done || done(d, h.id); x.first = d; }
  if (!list.length || list[0].done) return 0;
  let n = 0;
  for (const x of list.slice(1)) { if (x.done || period(h, add(x.first, -1)) === x.p) break; n++; }
  return n;
};
/* counts needed by day k to stay on pace; the day itself is not held against you until it ends */
const expected = (h, k) => {
  const first = k.slice(0, 8) + "01", from = activeFrom(h, k) > first ? activeFrom(h, k) : first;
  return Math.max(0, dayNumber(k) - dayNumber(from) + (done(k, h.id) ? 1 : 0)) * fullCount(h, k) / daysIn(k);
};
const status = (h, k) => {
  if (!activeOn(h, k)) return "off";
  if (isOkr(h)) {
    if (complete(h, k)) return "full"; if (!h.due) return "open";
    return k > h.due ? "late" : daysLeft(h, k) <= 7 ? "risk" : "on";
  }
  if (cadence(h) !== "daily") return ["on", "risk"][misses(h, k)] || "late";
  return byGap((countTo(h, k) - expected(h, k)) / fullCount(h, k) * 100);
};
const groupStatus = hs => {
  const a = hs.map(h => ({ on: 2, full: 2, open: 2, risk: 1, late: 0 })[status(h, day)]).filter(x => x !== undefined), avg = a.reduce((t, x) => t + x, 0) / a.length;
  return !a.length ? "off" : avg >= 1.5 ? "on" : avg >= 0.75 ? "risk" : "late";
};
const streak = (id, k = today()) => { let n = 0; if (!(id ? done(k, id) : (S.log[k] || []).length)) k = add(k, -1); while (id ? done(k, id) : (S.log[k] || []).length) { n++; k = add(k, -1); } return n; };
const editable = () => day === today() || unlocked === day;

/* ---------- pieces ---------- */
/* a row of choices with one chosen */
const pick = (name, label, options, value) => `<div class="pick" role="group" aria-label="${label}">${options.map(([v, text]) => `<button type="button" data-pick="${name}" data-v="${v}" aria-pressed="${v === value}">${text}</button>`).join("")}</div>`;
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>';
const LEFT = '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>', RIGHT = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
const PENCIL = '<svg viewBox="0 0 24 24"><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M18.4 2.9a2 2 0 0 1 2.8 2.8L12.5 14.4 9 15l.6-3.5z"/></svg>';
const TO_TODAY = '<svg viewBox="0 0 24 24"><path d="M5 6l6 6-6 6M12 6l6 6-6 6M20 6v12"/></svg>';
const UP = '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>', DOWN = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
/* four levels: blank, then up to a third, up to two thirds, and more than that */
const lvl = r => r <= 0 ? "var(--line)" : `color-mix(in srgb, var(--acc) ${[35, 68, 100][Math.min(2, Math.ceil(r * 3 - 1e-9) - 1)]}%, var(--line))`;
/* the charts run in whole weeks up to this one: the past year is 53 of them, all time starts at the first check-off */
const YEAR = 53;
const weekStart = k => add(k, -parse(k).getDay());
const loggedDays = () => Object.keys(S.log).filter(k => k <= today() && S.log[k].length).sort();
const allWeeks = () => { const t = today(); return Math.max(17, (dayNumber(weekStart(t)) - dayNumber(weekStart(loggedDays()[0] || t))) / 7 + 1); }; /* 17 fill a phone */
const dayName = memo(k => fmt(k, { month: "short", day: "numeric", year: "numeric" }));
const heat = (id, sel, below, all) => {
  const weeks = all ? allWeeks() : YEAR;
  const t = today(), start = add(weekStart(t), -7 * (weeks - 1)); let h = "", months = "", lines = "";
  for (let i = 0; i < weeks * 7; i++) {
    const k = add(start, i), week = Math.floor(i / 7); let r = 0, tip;
    /* a month is named over the week its first day falls in, if there is room */
    if (+k.slice(8) === 1) lines += `<i style="grid-column:${week + 1}"></i>`;
    if (+k.slice(8) === 1 && week < weeks - 2) months += `<span style="grid-column:${week + 1}/span 3">${all && k.slice(5, 7) === "01" ? k.slice(0, 4) : fmt(k, { month: "short" })}</span>`;
    if (k > t) continue;
    if (id) { r = done(k, id) ? 1 : 0; tip = r ? "Done" : "Not done"; }
    else { const s = dayStats(k); r = dayShare(s); tip = `${s.n} of ${s.of} done${finance() ? `, ${money(s.got)}` : ""}`; }
    const label = `${dayName(k)}: ${tip}`;
    /* outline each month: a line on every side where the next square is another month, or there is none */
    const row = i % 7, n = +k.slice(8), edge = [row === 0 || n === 1 ? "et" : "", row === 6 || k === t ? "eb" : "", week === 0 || n <= 7 ? "el" : "", add(k, 7) > t ? "er" : "", sel && k === day ? "sel" : ""].filter(Boolean).join(" ");
    h += `<button type="button" data-day="${k}" class="${edge}" style="background:${lvl(r)}" title="${label}" aria-label="${label}"></button>`;
  }
  return `<div class="hms" style="--n:${weeks}"><div class="hm">${h}</div><div class="hmm">${months}</div>${below ? below(lines, weeks, all) : ""}</div>`;
};
/* what the line can show. Done counts habit check-offs; a project worked on is not done. */
const LINES = {
  done: ["Done", k => S.habits.filter(h => !isOkr(h) && done(k, h.id)).length, v => `${v} done`],
  earned: ["Earned", k => S.habits.reduce((t, h) => t + earnedOn(h, k), 0), money]
};
let line = pref("line") === "earned" ? "earned" : "done";
/* one amount per week, drawn under the squares: one point per column, in the same scroll. It starts at the first week with a check-off. */
const weekLine = (months, weeks, ever) => {
  const [name, count, text] = LINES[finance() ? line : "done"];
  const from = add(weekStart(today()), -7 * (weeks - 1)), first = dayNumber(from), sums = Array(weeks).fill(0), days = loggedDays().filter(k => k >= from);
  const col = k => Math.floor((dayNumber(k) - first) / 7), begin = days.length ? col(days[0]) : weeks - 1;
  days.forEach(k => { sums[col(k)] += count(k); });
  const top = Math.max(...sums) || 1, y = v => 100 - v / top * 100, all = `${text(sums.reduce((a, b) => a + b, 0))} ${ever ? "all time" : "past year"}`;
  const path = sums.slice(begin).map((v, i) => `${i ? "L" : "M"}${(begin + i) * 18 + 7.5} ${y(v)}`).join(""); /* 15 wide and 3 apart, stretched to fit */
  const points = sums.map((v, i) => { const k = add(from, i * 7), label = `${short(k)} to ${short(add(k, 6))}: ${text(v)}`; return `<button type="button" tabindex="-1" data-week="${label}" class="${i === weeks - 1 ? "now" : ""}" style="--y:${y(v)}%" title="${label}" aria-label="${label}"></button>`; }).join("");
  return `<div class="stick">${finance() ? pick("line", "Show", Object.entries(LINES).map(([k, x]) => [k, x[0]]), line) : ""}<div class="sh"><${ever ? "h3" : "h2"}>${name} by Week</${ever ? "h3" : "h2"}><span class="total" data-all="${all}">${all}</span></div></div>
  <div class="ln"><div class="lnm">${months}</div><svg viewBox="0 0 ${weeks * 18 - 3} 100" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg><div class="lnw">${points}</div></div>`;
};
/* pointing at or tapping a week shows its amount in the heading */
const readWeek = b => {
  const old = $("[data-week].at"), text = (x, all) => { const out = x.closest(".hms").querySelector(".total"); out.textContent = all ? out.dataset.all : x.dataset.week; };
  if (old) { old.classList.remove("at"); text(old, true); }
  if (b) { b.classList.add("at"); text(b); }
};

/* ---------- tree ---------- */
const ORDER = ["weekly", "biweekly", "monthly"];
const shape = (h, st, on, worked) => isOkr(h)
  ? `<svg viewBox="0 0 24 24"><path class="sh-${st}${on ? " fill" : ""}" d="M12 2L22 12L12 22L2 12Z"/>${on ? `<path class="ck" d="M8 12l3 3 5-6"/>` : worked ? `<path class="sh-${st} fill" d="M12 8.5L15.5 12L12 15.5L8.5 12Z"/>` : ""}</svg>`
  : `<svg viewBox="0 0 24 24"><circle class="sh-${st}${on ? " fill" : ""}" cx="12" cy="12" r="9.5"/>${on ? `<path class="ck" d="M8 12l3 3 5-6"/>` : ""}</svg>`;
const isSel = (type, id) => sel.type === type && sel.id === id;
/* a group's rows split by cadence, then milestones, then everything inactive */
const branches = list => {
  const live = h => activeOn(h, day) || done(day, h.id), on = list.filter(live);
  const count = hs => `${hs.filter(h => isOkr(h) ? complete(h, day) : donePeriod(h, day)).length} of ${hs.length}${wide.matches ? "" : " done"}`;
  return [...["daily", ...ORDER].map(c => [CADENCE[c][0], on.filter(h => !isOkr(h) && cadence(h) === c)]), ["Milestones", on.filter(isOkr)]].map(([name, hs]) => ({ name, hs, sub: count(hs) }))
    .concat({ name: "Inactive", hs: list.filter(h => !live(h)), sub: "" }).filter(b => b.hs.length);
};
/* what the tree shows; the last two also hide groups with nothing to show */
const FILTERS = {
  all: ["All", () => true],
  active: ["Active", h => activeOn(h, day) || done(day, h.id)],
  soon: ["Due Soon", h => activeOn(h, day) && nearDue(h, day), "Nothing is due soon."],
  late: ["Off Track", h => status(h, day) === "late", "Nothing is off track."]
};
const treeHtml = () => {
  const [, keep, none] = FILTERS[filter];
  const w = wide.matches, X = w ? [18, 120, 270, 370] : [16, 40, 64, 94], R = 9, all = shownOn(day), ed = editable();
  const parts = groups(true).map(g => { const hs = all.filter(h => h.groupId === g.id); return { g, hs, list: hs.filter(keep) }; })
    .filter(p => none ? p.list.length : p.hs.length || !p.g.archived);
  if (!parts.length && none && S.groups.length) return `<div class="empty"><p>${none}</p></div>`;
  if (!parts.length) return `<div class="empty"><p>No habits yet. What you add stays on this device.</p><div class="btns"><button class="btn" type="button" data-a="settings">Import Backup</button><button class="btn p" type="button" data-a="newhabit">Add Habit</button></div></div>`;
  /* wide: a parent sits on its first child's row with its label above, and the plan's name one line higher so a long one has room. narrow: a parent has its own row, children below. */
  let y = w ? 30 : 48, edges = "", nodes = "";
  const rootY = () => w ? parts[0].y : 24;
  parts.forEach(p => {
    y += w ? 34 : 0;
    if (!w) { p.y = y + 22; y += 44; }
    p.cads = branches(p.list).map((b, i) => {
      if (!w) { b.y = y + 14; y += 28; } else if (i) y += 28;
      b.rows = b.hs.map(h => { const tall = activeOn(h, day) || done(day, h.id) ? 44 : 32, row = { h, y: y + tall / 2, tall }; y += tall; return row; });
      if (w) b.y = b.rows[0].y;
      return b;
    });
    if (w) { if (p.cads.length) p.y = p.cads[0].y; else { p.y = y + 16; y += 32; } }
  });
  const link = (px, py, kids, cx) => {
    if (!kids.length) return;
    const tx = w ? px + 22 : px, last = kids[kids.length - 1].y;
    if (last > py) edges += `<path d="${w ? `M${px} ${py}H${tx - R}Q${tx} ${py} ${tx} ${py + R}` : `M${px} ${py}`}V${last - R}"/>`;
    kids.forEach(c => { edges += `<path d="${c.y === py ? `M${px} ${py}H${cx}` : `M${tx} ${c.y - R}Q${tx} ${c.y} ${tx + R} ${c.y}H${cx}`}"/>`; });
    const c = kids.find(k => k.sel);
    if (c) edges += `<path class="on" d="${c.y === py ? `M${px} ${py}H${cx}` : `M${px} ${py}${w ? `H${tx - R}Q${tx} ${py} ${tx} ${py + R}` : ""}V${c.y - R}Q${tx} ${c.y} ${tx + R} ${c.y}H${cx}`}"/>`;
  };
  parts.forEach(p => { p.cads.forEach(b => { b.rows.forEach(r => { r.sel = isSel("habit", r.h.id); }); b.sel = b.rows.some(r => r.sel); }); p.sel = isSel("group", p.g.id) || p.cads.some(b => b.sel); });
  link(X[0], rootY(), parts, X[1]);
  parts.forEach(p => { link(X[1], p.y, p.cads, X[2]); p.cads.forEach(b => link(X[2], b.y, b.rows, X[3])); });
  const parent = (x, py, attr, name, sub, st, on) => `<button type="button" class="pn${on ? " sel" : ""}" ${attr} style="left:${x - 7}px;top:${w ? py - (attr === "data-root" ? 59 : 37) : py - 20}px"><i class="pd bg-${st}"></i><span class="gn">${esc(name)}</span><span class="gc">${sub}</span></button>`;
  nodes += parent(X[0], rootY(), "data-root", planName(), "", groupStatus(all), sel.type === "root");
  parts.forEach(p => {
    nodes += parent(X[1], p.y, `data-g="${p.g.id}"`, p.g.name, `${p.hs.filter(h => activeOn(h, day)).length} of ${p.hs.length}${w ? "" : " active"}`, groupStatus(p.hs), isSel("group", p.g.id));
    p.cads.forEach(b => { nodes += `<div class="cn" style="left:${X[2] - 4}px;top:${w ? b.y - 31 : b.y - 14}px"><i></i><span>${b.name}</span><span class="gc">${b.sub}</span></div>`; });
    p.cads.flatMap(b => b.rows).forEach(({ h, y: hy, tall, sel: on }) => {
      const st = status(h, day), live = st !== "off" || done(day, h.id), okr = isOkr(h), hit = okr ? st === "full" : !!donePeriod(h, day) && live;
      const value = !live ? "" : okr ? taskText(h) : finance() && bonusOn(h, day) ? money(bonusTo(h, day, monthCount(h, day))) : "";
      const worked = done(day, h.id);
      nodes += `<div class="hn${live ? "" : " dim"}${on ? " sel" : ""}" style="left:${X[3] - 20}px;top:${hy - tall / 2}px;height:${tall}px"><button type="button" class="mk" ${live ? `data-t="${h.id}" aria-pressed="${okr ? worked : hit}" ${ed ? "" : `aria-disabled="true"`}` : `data-h="${h.id}" tabindex="-1"`} aria-label="${!live ? "Open" : okr ? "Worked on" : "Done"}: ${esc(h.name)}, ${STATUS[st]}">${shape(h, st, hit, worked)}</button><button type="button" class="nl" data-h="${h.id}"><span class="nm">${esc(h.name)}</span><span class="v">${value}</span></button></div>`;
    });
  });
  return `<div class="tree${w ? " w" : ""}" style="height:${y + 8}px"><svg class="edges" width="100%" height="${y + 8}" aria-hidden="true">${edges}</svg>${nodes}</div>`;
};
const KEY_HTML = `<div class="key"><span>${shape({}, "off")}KPI</span><span>${shape({ kind: "okr" }, "off")}OKR</span>${["on", "risk", "late"].map(k => `<span><i class="pd bg-${k}"></i>${STATUS[k]}</span>`).join("")}</div>`;

/* ---------- main screen ---------- */
/* money adds up in fractions of a cent, so full allows for rounding */
const FULL = 1 - 1e-6;
let cheer = []; /* bars that just filled, for one render */
const fullBars = () => { const s = dayStats(day), m = monthStats(day), c = keptStats(day), p = projectStats(day); return [["kept", c.n, c.of], ["projects", p.n, p.of], ["count", s.n, s.of], ...(finance() ? [["day", s.got, s.could], ["month", m.got, m.pool]] : [])].filter(([, a, b]) => b && a / b >= FULL).map(([k]) => k); };
/* cropped to the mark itself, so its bottom edge sits on the text's baseline */
const TICK = '<svg viewBox="3.5 5.5 18 13"><path d="M5 12l5 5L20 7"/></svg>';
/* one segment per thing to do, filled from the left; past 40 they are too thin to read, so the bar is plain */
const segments = (n, of) => of && of <= 40 ? `<div class="bar seg">${Array.from({ length: of }, (_, i) => `<i${i < n ? ' class="f"' : ""} style="--i:${i / of}"></i>`).join("")}</div>` : "";
const meter = (key, big, rest, share, side, pace, bar) => `<div class="mt${share >= FULL ? " full" : ""}${cheer.includes(key) ? " win" : ""}"><div class="mh"><b>${big}</b><span>${rest}</span>${share >= FULL ? TICK : ""}<span class="side">${side}</span></div>${bar || `<div class="bar"><i style="width:${Math.min(1, share) * 100}%"></i>${pace ? `<em style="left:${Math.min(1, pace) * 100}%" title="On pace"></em>` : ""}</div>`}</div>`;
/* active habits that are not due every day: longer cadences first, then OKRs */
/* whole days left after k: to the end of the week or month, or to an OKR's due date */
const daysLeft = (h, k) => { if (isOkr(h)) return h.due ? dayNumber(h.due) - dayNumber(k) : Infinity; let n = 0; for (let d = add(k, 1); period(h, d) === period(h, k); d = add(d, 1)) n++; return n; };
const SOON = { weekly: 2, biweekly: 3, monthly: 5 };
const closeTo = (h, k) => daysLeft(h, k) <= (isOkr(h) ? 7 : SOON[cadence(h)]);
const dueSoon = (h, k) => closeTo(h, k) && !(isOkr(h) ? complete(h, k) : donePeriod(h, k));
/* the same, but an item finished on day k stays in view, so a check can be undone */
const nearDue = (h, k) => { if (!closeTo(h, k)) return false; if (isOkr(h)) return !complete(h, add(k, -1)); const at = donePeriod(h, k); return !at || at === k; };
/* the Today card shows one kind of item at a time, named like the bars above it */
const KINDS = { day: ["Day", isDaily], month: ["Month", h => !isOkr(h) && !isDaily(h)], projects: ["Projects", isOkr] };
const todayHtml = () => {
  const on = habitsOn(day), hs = on.filter(KINDS[kind][1]);
  if (!on.length) return "";
  const list = groups(true).flatMap(g => branches(hs.filter(h => h.groupId === g.id)).flatMap(b => b.hs)); /* the tree's order */
  return `<section class="card" id="today"><h2>${kind === "projects" ? "Projects" : kind === "month" ? fmt(day, { month: "long" }) : day === today() ? "Today" : fmt(day, { weekday: "long" })}</h2>${pick("kind", "Show", Object.entries(KINDS).map(([k, x]) => [k, x[0]]), kind)}${list.length ? `<ul class="ml">${list.map(itemRow).join("")}</ul>` : `<p class="tip">Nothing active.</p>`}</section>`;
};
const othersOn = k => habitsOn(k).filter(h => !isDaily(h)).sort((a, b) => isOkr(a) - isOkr(b) || ORDER.indexOf(cadence(a)) - ORDER.indexOf(cadence(b)));
/* one item with its check mark, in the Today card */
const itemRow = h => {
  const ed = editable(); const at = isOkr(h) ? (done(day, h.id) ? day : null) : donePeriod(h, day), n = daysLeft(h, day), left = n < 0 ? "Overdue" : n ? `${n} ${n === 1 ? "day" : "days"} left` : "Last day", st = status(h, day);
    const sub = isOkr(h) ? [complete(h, day) ? "Complete" : taskText(h), dueSoon(h, day) ? left : "", at && !complete(h, day) ? "Worked on" : ""].filter(Boolean).map((x, i) => i ? x.toLowerCase() : x).join(", ") : isDaily(h) ? "" : at ? `Done ${at === day ? "on this day" : short(at)}` : left;
    return `<li><button type="button" class="mk" data-t="${h.id}" aria-pressed="${!!at}" ${ed ? "" : `aria-disabled="true"`} aria-label="${isOkr(h) ? "Worked on" : "Done"}: ${esc(h.name)}">${shape(h, st, isOkr(h) ? st === "full" : !!at, !!at)}</button><button type="button" class="kid" data-h="${h.id}"><span>${esc(h.name)}</span><span class="sub${dueSoon(h, day) ? " due" : ""}">${sub}</span></button></li>`; };
const render = () => {
  paintName();
  const s = dayStats(day), m = monthStats(day), ed = editable(), past = day !== today(), month = fmt(day, { month: "long" });
  /* the same rows show on every day, so the card never changes height */
  const kept = keptStats(day), proj = projectStats(day), ever = h => !h.spans || h.spans.length, repeats = S.habits.some(h => !isOkr(h) && !isDaily(h) && ever(h)), projects = S.habits.some(h => isOkr(h) && ever(h));
  const paid = finance() && S.habits.some(h => h.bonus || h.value), others = othersOn(day), waiting = others.filter(h => !isOkr(h) && !donePeriod(h, day)).length, soon = okr => others.filter(h => isOkr(h) === okr && dueSoon(h, day)).length;
  const link = (label, action, note) => `<button class="lk" type="button" data-a="${action}">${label}${note ? ` · ${note}` : ""}${RIGHT}</button>`;
  const grid = $(".col .hms"), at = grid ? grid.scrollLeft : 0;
  app.innerHTML = `<div class="col">
  ${starter ? `<section class="card"><p class="tip">${esc(starter.title || "Your plan")} is ready to replace the sample.</p><div class="btns"><button class="btn p" type="button" data-a="starter">Load ${esc(starter.title || "Plan")}</button></div></section>` : ""}
  ${needsAmount() ? `<section class="card" id="notice"><h2>Set a Monthly Amount</h2><p class="tip">Finance mode is on, but no habit has an amount for ${fmt(today(), { month: "long" })}.</p><div class="btns"><button class="btn" type="button" data-pick="finance" data-v="off">Turn Off</button><button class="btn p" type="button" data-a="amount">Set Amount</button></div></section>` : ""}
  <section class="card top-card">
    <div class="day"><button type="button" class="ib" data-go="-1" aria-label="Previous day">${LEFT}</button>
      ${past ? `<button type="button" class="ib${ed ? " on" : ""}" data-a="${ed ? "lock" : "unlock"}" aria-label="${ed ? "Done editing" : "Edit this day"}" title="${ed ? "Done editing" : "Edit this day"}">${ed ? CHECK : PENCIL}</button>` : `<span class="ib"></span>`}
      <button type="button" class="d" data-a="calendar" aria-label="Choose a day"><b>${past ? fmt(day, { weekday: "long" }) : "Today"}${DOWN}</b><span>${fmt(day, { month: "long", day: "numeric", year: "numeric" })}</span></button>
      ${past ? `<button type="button" class="ib" data-a="today" aria-label="Back to today" title="Back to today">${TO_TODAY}</button>` : `<span class="ib"></span>`}
      <button type="button" class="ib" data-go="1" aria-label="Next day" ${past ? "" : "disabled"}>${RIGHT}</button></div>
    ${meter("count", s.n, `of ${s.of}`, s.of ? s.n / s.of : 0, "<span>Day</span>", 0, segments(s.n, s.of))}
    ${paid ? meter("day", money(s.got), `of ${money(s.could)}`, s.could ? s.got / s.could : 0, "<span>Day</span>") : ""}
    ${repeats ? meter("kept", kept.n, `of ${kept.of}`, kept.of ? kept.n / kept.of : 0, link("Month", "month", soon(false) ? `${soon(false)} due soon` : waiting ? `${waiting} more open` : ""), 0, segments(kept.n, kept.of)) : ""}
    ${projects ? meter("projects", proj.n, `of ${proj.of}`, proj.of ? proj.n / proj.of : 0, link("Projects", "projects", soon(true) ? `${soon(true)} due soon` : ""), 0, segments(proj.n, proj.of)) : ""}
    ${paid ? meter("month", money(m.got), `of ${money(m.pool)}`, m.pool ? m.got / m.pool : 0, `<span>${month}</span>`, m.pool ? m.pace / m.pool : 0) : ""}
  </section>
  ${todayHtml()}
  ${S.groups.length ? `<section class="card"><div class="sh"><h2>Activity</h2><span>${streak()} day streak</span></div>${heat(null, true, weekLine)}<div class="more"><button class="lk" type="button" data-a="alltime">See All Time${RIGHT}</button></div></section>` : ""}
  <section class="card tc">${S.groups.length ? pick("filter", "Show", Object.entries(FILTERS).map(([k, f]) => [k, f[0]]), filter) : ""}${treeHtml()}${S.groups.length ? KEY_HTML : ""}</section></div>
  ${wide.matches && sel.type !== "root" ? `<aside class="card" id="panel">${panelHtml()}</aside>` : ""}`;
  if (at) $(".col .hms").scrollLeft = at;
};

/* ---------- node panel: beside the tree on a wide screen, a sheet on a phone ---------- */
const close = () => { sheet.hidden = scrim.hidden = true; open = null; };
const show = (html, keep) => { sheet.style.maxWidth = ""; const y = keep ? sheet.scrollTop : 0; if (sheet.hidden) { sheet.classList.remove("in"); void sheet.offsetWidth; sheet.classList.add("in"); } sheet.innerHTML = `${html}<div class="grab"></div>`; sheet.hidden = scrim.hidden = false; sheet.scrollTop = y; };
/* a phone keyboard covers the page without resizing it, so fit the sheet to the part still visible */
const view = window.visualViewport;
const fit = () => {
  if (view.scale > 1.01) return; /* zoomed in, not a keyboard */
  sheet.style.setProperty("--vt", `${view.offsetTop}px`); sheet.style.setProperty("--vh", `${view.height}px`);
  const f = document.activeElement; if (sheet.contains(f) && f.matches("input,select,textarea")) f.scrollIntoView({ block: "nearest" });
};
if (view) ["resize", "scroll"].forEach(x => view.addEventListener(x, fit));
const X_BTN = `<button class="ib" type="button" data-a="close" aria-label="Close">✕</button>`;
const kv = rows => { const r = rows.filter(Boolean); return r.length ? `<dl class="kv">${r.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""; };
const dot = st => `<i class="pd bg-${st}"></i>`;
const short = k => fmt(k, { month: "short", day: "numeric" });
const kids = list => `<ul class="ml">${list.map(([attr, name, sub, st]) => `<li><button class="kid" type="button" ${attr}>${dot(st)}<span>${esc(name)}</span><span class="sub">${sub}</span></button></li>`).join("")}</ul>`;
const rootPanel = () => {
  const all = shownOn(day);
  return `<div class="shd"><h2>${esc(planName())}</h2>${X_BTN}</div>${S.about ? `<p class="tip">${esc(S.about)}</p>` : ""}
  ${kids(groups().map(g => { const hs = all.filter(h => h.groupId === g.id); return [`data-g="${g.id}"`, g.name, `${hs.filter(h => activeOn(h, day)).length} of ${hs.length}`, groupStatus(hs)]; }))}`;
};
const groupPanel = g => `<div class="shd"><h2>${esc(g.name)}</h2>${X_BTN}</div>${g.about ? `<p class="tip">${esc(g.about)}</p>` : ""}
  ${kids(shownOn(day).filter(h => h.groupId === g.id).sort((a, b) => activeOn(b, day) - activeOn(a, day)).map(h => [`data-h="${h.id}"`, h.name, STATUS[status(h, day)], status(h, day)]))}
  ${g.areas ? `<div class="sec"><dl class="defs">${g.areas.map(a => `<dt>${esc(a.name)}</dt><dd>${esc(a.about || "")}</dd>`).join("")}</dl></div>` : ""}`;
const countsToward = h => `Counts toward ${fmt(home(h, day) + "-01", { month: "long" })}`;
let taskDraft = null;
const taskBlock = h => {
  const list = tasksOn(h, day), ed = editable(), full = complete(h, day), off = ed ? "" : `aria-disabled="true"`;
  return `<div class="sec tasks"><div class="sh"><h3>Tasks</h3><span>${taskText(h)}</span></div>
  ${list.length ? `<ul class="ml">${list.map(t => { const on = taskDone(t, day); return `<li><button type="button" class="mk" data-task="${t.id}" data-of="${h.id}" aria-pressed="${on}" ${off} aria-label="Done: ${esc(t.name)}">${shape({}, on ? "on" : "off", on)}</button><span class="tn">${esc(t.name)}</span>${ed ? `<button type="button" class="ib" data-untask="${t.id}" data-of="${h.id}" aria-label="Remove ${esc(t.name)}">✕</button>` : ""}</li>`; }).join("")}</ul>` : ""}
  ${ed ? `<form id="addtask" data-id="${h.id}"><input name="task" maxlength="120" autocomplete="off" placeholder="New task" aria-label="New task" value="${esc(taskDraft && taskDraft.id === h.id ? taskDraft.text : "")}"><button class="btn" type="submit">Add</button></form>` : ""}
  <button class="btn chk${full ? " p" : ""}" type="button" data-finish="${h.id}" aria-pressed="${full}" ${ed ? "" : "disabled"}>${full ? "Project Complete" : "Mark Project Complete"}</button></div>`;
};
const reportForm = (h, okr) => {
  const r = report(day, h.id), ed = editable(), at = donePeriod(h, day), here = done(day, h.id), d = draft && draft.id === h.id && draft.day === day ? draft : {};
  const when = day === today() ? "Today" : short(day), lock = ed ? "" : "disabled";
  return `<form id="report" class="sec" data-id="${h.id}"><div class="sh"><h3>Report</h3><span>${when}</span></div>
  ${okr ? `<button class="btn chk${here ? " p" : ""}" type="button" data-check="${h.id}" aria-pressed="${here}" ${lock}>${here ? "Worked on It" : "Mark Worked On"}</button>`
    : `<button class="btn chk${here ? " p" : ""}" type="button" data-check="${h.id}" aria-pressed="${here}" ${lock}>${here ? "Done" : "Mark Done"}</button>${at && !here ? `<p class="tip">Already done this ${CADENCE[cadence(h)][1]}, on ${short(at)}.</p>` : ""}${home(h, day) !== day.slice(0, 7) ? `<p class="tip">${countsToward(h)}, which has most of this ${CADENCE[cadence(h)][1]}.</p>` : ""}`}
  <label class="f">Note<textarea name="note" rows="2" maxlength="500" ${lock}>${esc(d.note ?? (r.note || ""))}</textarea></label>
  ${ed ? `<button class="btn" type="submit">Save Report</button>` : `<p class="tip">This day is locked. <button class="lk" type="button" data-a="unlock">Edit this day</button></p>`}</form>`;
};
/* progress this month: toward the amount, or as a plain count when finance mode is off */
const monthBlock = h => {
  const b = bonusOn(h, day), pay = finance(); if (pay ? !b : !activeOn(h, day)) return "";
  const n = monthCount(h, day), full = fullCount(h, day), goal = Math.ceil(full - 1e-9), got = bonusTo(h, day, n), share = pay ? got / b.amount : Math.min(1, n / goal);
  return `<div class="sec"><div class="sh"><h3>${fmt(day, { month: "long" })}</h3><span>${pay ? `${money(got)} of ${money(b.amount)}` : `${n} of ${goal}`}</span></div><div class="bar"><i style="width:${share * 100}%"></i></div>
  ${pay ? kv([["Done", `${n} of ${goal}`], ["Rate", `${money(b.amount / full)} per ${CADENCE[cadence(h)][1]}`]]) : ""}${pay && got >= b.amount ? `<p class="tip">Full amount reached.</p>` : ""}</div>`;
};
const habitPanel = h => {
  const g = S.groups.find(x => x.id === h.groupId), st = status(h, day), okr = isOkr(h), id = h.id, days = Object.keys(S.log).filter(k => k <= day && done(k, id)).length; /* the panel shows the item as of the day on screen */
  const past = reportDays(id).filter(k => k <= day && report(k, id).note), next = S.habits.find(x => x.follows === id), prev = S.habits.find(x => x.id === h.follows), on = openSpan(h);
  const lead = `<div class="shd"><h2>${esc(h.name)}</h2>${X_BTN}</div><p class="st">${dot(st)}${STATUS[st]}<span class="sub">${esc([h.code, g && g.name, h.area].filter(Boolean).join(" · "))}</span></p>${h.about ? `<p class="tip">${esc(h.about)}</p>` : ""}`;
  return `${lead}
  ${okr && st !== "off" ? taskBlock(h) : ""}
  ${st !== "off" || done(day, id) ? reportForm(h, okr) : ""}
  ${okr && st === "full" && next && !activeOn(next, today()) ? `<div class="sec"><p class="tip">Next: ${esc(next.name)}</p><button class="btn p" type="button" data-activate="${next.id}">Activate</button></div>` : ""}
  ${okr ? "" : monthBlock(h)}
  ${days ? `<div class="sec">${heat(id)}</div>` : ""}
  ${past.length ? `<div class="sec"><h3>Past Reports</h3><ul class="log">${past.slice(0, 30).map(k => { const r = report(k, id); return `<li><div class="sh"><span>${short(k)}</span></div>${r.note ? `<p>${esc(r.note)}</p>` : ""}</li>`; }).join("")}</ul></div>` : ""}
  <div class="sec">${kv([["Type", okr ? "OKR" : "KPI"], okr ? 0 : ["Cadence", h.spans && !h.cadence && st === "off" ? "Not set" : CADENCE[cadence(h)][0]], on ? [on.from > today() ? "Starts" : "Started", fmt(on.from, { month: "short", day: "numeric", year: "numeric" })] : 0, h.due ? ["Due", short(h.due)] : 0, days ? [okr ? "Days Worked" : "Days Done", days] : 0, !okr && days && cadence(h) === "daily" ? ["Streak", `${streak(id, day)} ${streak(id, day) === 1 ? "day" : "days"}`] : 0, finance() && earned(id, day) ? ["Earned", money(earned(id, day))] : 0, prev ? ["Follows", `<button class="lk" type="button" data-h="${prev.id}">${esc(prev.name)}</button>`] : 0, next ? ["Followed By", `<button class="lk" type="button" data-h="${next.id}">${esc(next.name)}</button>`] : 0])}</div>
  <div class="btns"><button class="btn" type="button" data-edit="${id}">Edit</button>${on ? `<button class="btn" type="button" data-pause="${id}">Pause</button>` : `<button class="btn p" type="button" data-activate="${id}">Activate</button>`}</div>`;
};
const panelHtml = () => {
  const x = sel.type === "habit" ? S.habits.find(h => h.id === sel.id) : sel.type === "group" ? S.groups.find(g => g.id === sel.id) : null;
  return !x ? rootPanel() : sel.type === "habit" ? habitPanel(x) : groupPanel(x);
};
/* redraw the screen, and the open node sheet if there is one */
const refresh = () => { const y = $("#panel") ? $("#panel").scrollTop : 0; render(); if ($("#panel")) $("#panel").scrollTop = y; if (open && open.type === "node") show(panelHtml(), true); };
const select = (type, id) => { sel = { type, id }; close(); if (!wide.matches) { open = { type: "node" }; show(panelHtml()); } render(); };

/* ---------- sheets ---------- */
const calendarSheet = first => {
  open = { type: "calendar", first };
  const t = today(), last = first.slice(0, 8) + String(daysIn(first)).padStart(2, "0"); let cells = "<i></i>".repeat(parse(first).getDay());
  for (let k = first; k <= last; k = add(k, 1)) {
    const s = dayStats(k), r = k > t ? 0 : dayShare(s), label = `${fmt(k, { weekday: "long", month: "long", day: "numeric" })}${k > t ? "" : `: ${s.n} of ${s.of} done`}`;
    cells += `<button type="button" data-day="${k}" class="${k === day ? "sel" : k === t ? "now" : ""}" ${k > t ? "" : `style="--r:${Math.round(r * 45)}%"`} ${k > t ? "disabled" : ""} aria-label="${label}">${+k.slice(8)}</button>`;
  }
  show(`<div class="shd"><button type="button" class="ib" data-month="-1" aria-label="Previous month">${LEFT}</button><h2>${fmt(first, { month: "long", year: "numeric" })}</h2><button type="button" class="ib" data-month="1" aria-label="Next month" ${last >= t ? "disabled" : ""}>${RIGHT}</button></div>
  <div class="cal">${[..."SMTWTFS"].map(x => `<span>${x}</span>`).join("")}${cells}</div>`);
};
const formSheet = (kind, id, activate) => {
  const isH = kind === "habit", x = id ? (isH ? S.habits : S.groups).find(o => o.id === id) : null;
  if (!groups().length && isH) return formSheet("group");
  open = { type: "form", kind, id, activate, back: open && open.type === "manage" ? "manage" : "node" };
  const b = x && isH ? bonusOn(x, today()) || {} : {}, opt = (v, label, on) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`;
  show(`<div class="shd"><h2>${activate ? "Activate" : x ? "Edit" : "New"} ${isH ? "Habit" : "Group"}</h2>${X_BTN}</div>
  <form id="f" data-kind="${x && x.kind || "kpi"}"><label class="f">Name<input name="name" required maxlength="60" value="${x ? esc(x.name) : ""}" autocomplete="off"></label>
  <label class="f">Description<input name="about" maxlength="300" value="${esc(x && x.about || "")}" autocomplete="off"></label>
  ${isH ? `<div class="two"><label class="f">Group<select name="groupId">${groups().map(g => opt(g.id, esc(g.name), x ? x.groupId === g.id : isSel("group", g.id))).join("")}</select></label>
  <label class="f">Area<input name="area" maxlength="60" value="${esc(x && x.area || "")}" autocomplete="off"></label></div>
  <div class="two"><label class="f">Type<select name="kind">${opt("kpi", "KPI", !x || !isOkr(x))}${opt("okr", "OKR", x && isOkr(x))}</select></label>
  <label class="f kpi">Cadence<select name="cadence">${Object.entries(CADENCE).map(([k, v]) => opt(k, v[0], x && cadence(x) === k)).join("")}</select></label>
  <label class="f okr">Due<input name="due" type="date" value="${x && x.due || ""}"></label></div>
  ${activate || !x || openSpan(x) ? `<label class="f">Start Date<input name="from" type="date" required value="${x && !activate ? openSpan(x).from : today()}"></label>` : ""}
  ${finance() ? `<div class="kpi"><label class="f">Amount per Month ($)<input name="amount" type="number" inputmode="decimal" min="0" step="any" value="${b.amount || ""}" placeholder="0"></label>
  <div class="two"><label class="f">Full Amount At<input name="full" type="number" inputmode="decimal" min="1" step="any" value="${b.days || b.pct || goalPct()}"></label>
  <label class="f">Measured In<select name="unit">${opt("pct", "% of the month", !b.days)}${opt("days", "Times done", b.days)}</select></label></div>
  <p class="tip">Applies from ${fmt(today(), { month: "long" })} on. Earlier months keep their amounts.</p></div>` : ""}
  ${finance() && x && (x.value || x.past) ? `<label class="f">Value per Day ($)<input name="value" type="number" inputmode="decimal" min="0" step="0.25" required value="${x.value}"></label>` : ""}` : ""}
  <div class="btns">${x && !activate ? `<button class="btn" type="button" data-${x.archived ? "unarch" : "arch"}="${x.id}" data-kind="${kind}">${x.archived ? "Restore" : "Archive"}</button>` : ""}<button class="btn p" type="submit">${activate ? "Activate" : "Save"}</button></div></form>`);
  if (!activate) sheet.querySelector("input").focus({ preventScroll: true });
};
const manageSheet = keep => {
  open = { type: "manage" };
  const gs = groups(true), live = gs.filter(g => !g.archived), arch = S.habits.filter(h => h.archived);
  const act = (kind, x, i, n) => `<span class="act">${reordering
    ? `<button class="ib" type="button" data-move="-1" data-kind="${kind}" data-id="${x.id}" aria-label="Move ${esc(x.name)} up" ${i ? "" : "disabled"}>${UP}</button><button class="ib" type="button" data-move="1" data-kind="${kind}" data-id="${x.id}" aria-label="Move ${esc(x.name)} down" ${i < n - 1 ? "" : "disabled"}>${DOWN}</button>`
    : `<button class="lk" type="button" data-${kind === "group" ? "gedit" : "edit"}="${x.id}">Edit</button>`}</span>`;
  show(`<div class="shd"><h2>Manage</h2><span class="act">${S.habits.length ? `<button class="lk" type="button" data-a="reorder">${reordering ? "Done" : "Reorder"}</button>` : ""}${X_BTN}</span></div>
  ${live.map((g, gi) => { const hs = S.habits.filter(h => h.groupId === g.id && !h.archived).sort((a, b) => a.order - b.order);
    return `<ul class="ml mg"><li><span class="g">${esc(g.name)}</span>${act("group", g, gi, live.length)}</li>${hs.map((h, i) => `<li><span>${esc(h.name)}${activeOn(h, today()) ? "" : ` <span class="sub">Inactive</span>`}</span>${act("habit", h, i, hs.length)}</li>`).join("")}</ul>`; }).join("")}
  ${reordering ? "" : `<div class="btns"><button class="btn" type="button" data-a="newgroup">Add Group</button><button class="btn p" type="button" data-a="newhabit">Add Habit</button></div>
  ${arch.length || gs.length > live.length ? `<div class="sec"><h2>Archived</h2><ul class="ml">${gs.filter(g => g.archived).map(g => `<li class="ar"><span>${esc(g.name)} <span class="sub">group</span></span><button class="lk" type="button" data-unarch="${g.id}" data-kind="group">Restore</button></li>`).join("")}${arch.map(h => `<li class="ar"><span>${esc(h.name)}</span><button class="lk" type="button" data-unarch="${h.id}" data-kind="habit">Restore</button></li>`).join("")}</ul></div>` : ""}`}`, keep);
};
const allTimeSheet = () => {
  open = { type: "alltime" }; const n = loggedDays().length;
  show(`<div class="shd"><h2>All Time</h2>${X_BTN}</div><div class="sh"><h3>Activity</h3><span>${n} ${n === 1 ? "day" : "days"} with a check-off</span></div>${heat(null, true, weekLine, true)}`);
  sheet.style.maxWidth = `${Math.min(1088, Math.max(520, allWeeks() * 18 + 40))}px`; /* on a computer, as wide as its weeks need */
};
const amountSheet = () => {
  const back = open && open.type === "settings", total = monthTotal(), n = payable().length; open = { type: "amount", back };
  show(`<div class="shd"><h2>Monthly Amount</h2>${X_BTN}</div>
  <form id="total"><label class="f">Amount per Month ($)<input name="total" type="number" inputmode="decimal" min="0.01" step="0.01" required value="${total ? total.toFixed(2) : ""}"></label>
  <p class="tip">${total ? "Each habit keeps its share of the total." : `Split evenly across ${n} active ${n === 1 ? "habit" : "habits"}.`} You can edit a habit to change its amount. Applies from ${fmt(today(), { month: "long" })} on.</p>
  <div class="btns"><button class="btn p" type="submit">Save</button></div></form>`);
  sheet.querySelector("input").focus({ preventScroll: true });
};
const settingsSheet = () => {
  open = { type: "settings" };
  show(`<div class="shd"><h2>Settings</h2>${X_BTN}</div>
  <label class="f">Plan Name<input name="plan" maxlength="40" value="${esc(S.title || "")}" placeholder="Habits" autocomplete="off" enterkeyhint="done"></label>
  <div class="sec"><h3>Finance Mode</h3>${pick("finance", "Finance Mode", [["on", "On"], ["off", "Off"]], finance() ? "on" : "off")}<p class="tip">Off hides every dollar amount. Nothing is deleted.</p>
  ${finance() && payable().length ? `<div class="btns"><button class="btn" type="button" data-a="amount">Monthly Amount: ${monthTotal() ? money(monthTotal()) : "Not Set"}</button></div>` : ""}</div>
  <div class="sec"><h3>Tolerance</h3>${pick("tolerance", "Tolerance", [0, 5, 10, 15, 20].map(n => [String(n), `${n}%`]), String(tolerance()))}<p class="tip">How much of a month you can miss and still ${finance() ? "earn the full amount" : "reach the goal"}. Habits with their own goal keep it. Earlier months keep their amounts.</p></div>
  <div class="sec"><h3>Backup</h3><p class="tip">Your data is stored only on this device. Send yourself a backup now and then.</p>
  ${canShare() ? `<div class="btns"><button class="btn p" type="button" data-a="share">Share Backup</button></div>` : ""}
  <div class="btns"><button class="btn" type="button" data-a="export">${framed ? "Copy Backup" : "Export Backup"}</button><button class="btn" type="button" data-a="import">Import Backup</button></div></div>
  <input type="file" id="imp" accept=".json,.txt,application/json,text/plain" hidden>
  ${localStorage.getItem(BAD) ? `<div class="sec"><p style="margin:0 0 var(--s2)">Some saved data could not be read. It was set aside, not erased.</p><div class="btns" style="margin-top:0"><button class="btn" type="button" data-a="getbad">Download Unreadable Data</button></div></div>` : ""}
  <div class="sec">${S.sample ? `<p style="margin:0 0 var(--s2)">The app started with sample habits and history.</p><div class="btns" style="margin-top:0"><button class="btn w" type="button" data-a="clearsample">Clear Sample Data</button></div>` : `<div class="btns" style="margin-top:0"><button class="btn w" type="button" data-a="reset">Erase All Data</button></div>`}</div>`);
};

/* ---------- actions ---------- */
const backup = () => JSON.stringify(S, null, 1);
/* shared as .txt because some phones refuse to share .json */
const shareFile = () => new File([backup()], `habits-${today()}.txt`, { type: "text/plain" });
const canShare = () => { try { return !framed && navigator.canShare({ files: [shareFile()] }); } catch (e) { return false; } };
const share = () => navigator.share({ files: [shareFile()], title: "Habit Tree Backup" }).catch(e => { if (e.name !== "AbortError") ask("This device could not share the backup. Use Export Backup instead."); });
const download = (text, name) => {
  if (framed) return navigator.clipboard.writeText(text).then(() => ask("Backup copied. Paste it into a text file to keep it."), () => ask("This preview could not copy the backup."));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click();
};
const replaceAll = x => { S = x; starter = null; draft = null; sel = { type: "root" }; save(); close(); render(); };
const erase = () => replaceAll(blank());
const toastBox = $("#toast"); let toastTimer = 0;
/* paper confetti: thrown up from each point, then it slows, flutters and falls. The day's win starts at the tapped circle, the month's at both bottom corners. */
let tapAt = [0, 0];
const confetti = (points, count) => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = document.createElement("canvas"), g = c.getContext("2d"), scale = devicePixelRatio || 1;
  c.className = "confetti"; c.width = innerWidth * scale; c.height = innerHeight * scale; g.scale(scale, scale); document.body.append(c);
  const probe = document.createElement("i"); document.body.append(probe);
  const colors = ["--on", "--risk", "--late", "--full"].map(v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; }); probe.remove();
  const bits = points.flatMap(([x, y]) => Array.from({ length: count }, (_, i) => {
    const lean = points.length > 1 ? (x ? -0.5 : 0.5) : (0.5 - x / innerWidth) * 0.7, a = -Math.PI / 2 + lean + (Math.random() - 0.5) * 1.9, v = (points.length > 1 ? 14 : 8) * (0.5 + Math.random() * 0.8);
    return { x, y, vx: Math.cos(a) * v * 1.5, vy: Math.sin(a) * v, w: 4 + Math.random() * 4, h: 7 + Math.random() * 5, turn: Math.random() * 6.3, spin: (Math.random() - 0.5) * 0.25, flip: Math.random() * 6.3, flap: 0.1 + Math.random() * 0.15, color: colors[i % colors.length] };
  }));
  const life = 2600; let begin = 0, last = 0;
  const frame = now => {
    if (!begin) begin = last = now;
    const dt = Math.min(3, (now - last) / 16.7), age = (now - begin) / life; last = now;
    if (age >= 1) return c.remove();
    g.clearRect(0, 0, c.width, c.height); g.globalAlpha = Math.min(1, (1 - age) * 3);
    bits.forEach(b => {
      const drag = Math.pow(0.965, dt);
      b.vx = b.vx * drag + Math.sin(b.flip) * 0.06 * dt; b.vy = b.vy * drag + 0.16 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.turn += b.spin * dt; b.flip += b.flap * dt;
      g.save(); g.translate(b.x, b.y); g.rotate(b.turn); g.scale(1, Math.cos(b.flip)); g.fillStyle = b.color; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore();
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};
const toast = (text, action, label) => { toastBox.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="lk" type="button" data-a="${action}">${esc(label)}</button>` : ""}`; toastBox.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastBox.hidden = true; }, 5000); };
const toggle = (id, again) => {
  if (!editable()) return toast("This day is locked.", "unlock", "Edit This Day");
  /* already done on another day of this week or month: show it rather than log it twice */
  const at = donePeriod(S.habits.find(h => h.id === id), day);
  if (at && at !== day && !again) return select("habit", id);
  const a = S.log[day] || (S.log[day] = []), i = a.indexOf(id); before = fullBars();
  i < 0 ? a.push(id) : a.splice(i, 1); if (!a.length) delete S.log[day]; save();
  cheer = fullBars().filter(k => !before.includes(k)); refresh();
  if (cheer.includes("month")) { confetti([[0, innerHeight], [innerWidth, innerHeight]], 70); toast(`Full ${money(monthStats(day).pool)} earned for ${fmt(day, { month: "long" })}`); }
  else if (cheer.includes("count")) confetti([tapAt], 45);
  const h = S.habits.find(x => x.id === id);
  if (i < 0 && !isOkr(h) && home(h, day) !== day.slice(0, 7)) toast(countsToward(h));
  cheer = [];
};
/* every change to a project goes through here, so a bar that fills gets its shine */
const change = (id, edit) => { if (!editable()) return toast("This day is locked.", "unlock", "Edit This Day"); const before = fullBars(); edit(S.habits.find(h => h.id === id)); save(); cheer = fullBars().filter(k => !before.includes(k)); refresh(); cheer = []; };
const toggleTask = (id, task) => change(id, h => { const t = h.tasks.find(x => x.id === task); if (taskDone(t, day)) delete t.done; else t.done = day; });
const removeTask = (id, task) => change(id, h => { const t = h.tasks.find(x => x.id === task); if (t.from === day) h.tasks = h.tasks.filter(x => x !== t); else t.gone = day; });
const addTask = form => { const name = form.task.value.trim(); if (!name) return; taskDraft = null; change(form.dataset.id, h => { h.tasks = [...(h.tasks || []), { id: uid(), name, from: day }]; }); const f = $("#addtask"); if (f) f.task.focus(); };
const finish = id => {
  const h = S.habits.find(x => x.id === id), left = tasksOn(h, day).filter(t => !taskDone(t, day)).length, set = v => change(id, x => { x.finished = v; });
  if (complete(h, day)) return set("");
  if (left) return ask(`${left} ${left === 1 ? "task is" : "tasks are"} still open. Mark this project complete anyway?`, "Mark Complete", () => set(day));
  set(day);
};
const setArch = (id, kind, v) => { const x = (kind === "group" ? S.groups : S.habits).find(o => o.id === id); x.archived = v; if (v) x.archivedOn = today(); else delete x.archivedOn; save(); render(); };
/* the current active span, which may start in the future */
const openSpan = h => (h.spans || [{ from: h.created }]).find(p => !p.to);
/* start or move the current span; it cannot overlap an earlier one */
const setStart = (h, from) => {
  const past = (h.spans || []).filter(p => p.to), last = past[past.length - 1];
  if (last && from <= last.to) from = add(last.to, 1);
  h.spans = last && last.to === add(from, -1) ? [...past.slice(0, -1), { from: last.from }] : [...past, { from }];
  if (from < h.created) h.created = from;
};
/* a paused habit stops counting today, unless it is already done today */
const pause = id => {
  const h = S.habits.find(x => x.id === id), to = done(today(), id) ? today() : add(today(), -1);
  h.spans = (h.spans || [{ from: h.created }]).map(p => p.to ? p : { ...p, to }).filter(p => p.from <= p.to); save(); refresh();
};
/* swap with the nearest item that is not archived, then renumber every sibling */
const move = (kind, id, by) => {
  const all = kind === "group" ? S.groups : S.habits, x = all.find(o => o.id === id);
  const list = all.filter(o => kind === "group" || o.groupId === x.groupId).sort((a, b) => a.order - b.order), live = list.filter(o => !o.archived), other = live[live.indexOf(x) + by];
  if (!other) return;
  const to = list.indexOf(other); list.splice(list.indexOf(x), 1); list.splice(to, 0, x);
  list.forEach((o, i) => { o.order = i; }); save(); render(); manageSheet(true);
  const find = d => sheet.querySelector(`[data-move="${d}"][data-id="${id}"]`), b = find(by); (b.disabled ? find(-by) : b).focus({ preventScroll: true });
};
document.addEventListener("click", e => {
  const b = e.target.closest("button,[data-day]"); if (!b) { if (e.target === scrim) close(); return; }
  const d = b.dataset;
  if (d.week) return readWeek(b);
  toastBox.hidden = true;
  const at = b.getBoundingClientRect(); tapAt = [at.left + at.width / 2, at.top + at.height / 2];
  if (d.pick === "finance") { if (d.v === "on") delete S.finance; else S.finance = false; save(); render(); return open ? settingsSheet() : undefined; }
  if (d.pick === "line") {
    line = d.v; pref("line", line); render(); if (!open) return;
    const at = sheet.querySelector(".hms").scrollLeft, y = sheet.scrollTop; allTimeSheet(); sheet.querySelector(".hms").scrollLeft = at; sheet.scrollTop = y; return;
  }
  if (d.pick === "tolerance") { setTolerance(+d.v); save(); render(); return settingsSheet(); }
  if (d.pick === "kind") { kind = d.v; return render(); }
  if (d.pick === "filter") { filter = d.v; return render(); }
  if (d.month) { const f = parse(open.first); f.setMonth(f.getMonth() + +d.month); return calendarSheet(dkey(f)); }
  if (d.t) return toggle(d.t);
  if (d.check) return toggle(d.check, true);
  if (d.task) return toggleTask(d.of, d.task);
  if (d.untask) return ask("Remove this task? Earlier days keep it.", "Remove", () => removeTask(d.of, d.untask));
  if (d.finish) return finish(d.finish);
  if (d.h) return select("habit", d.h);
  if (d.g) return select("group", d.g);
  if ("root" in d) return select("root");
  if (d.day) { day = d.day; unlocked = null; if (open) close(); render(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  if (d.go) { day = add(day, +d.go); if (day > today()) day = today(); unlocked = null; return render(); }
  if (d.move) return move(d.kind, d.id, +d.move);
  if (d.edit) return formSheet("habit", d.edit);
  if (d.gedit) return formSheet("group", d.gedit);
  if (d.activate) return formSheet("habit", d.activate, true);
  if (d.pause) return pause(d.pause);
  if (d.arch) { const kind = d.kind || "habit"; return ask(`Archive this ${kind}? Its history stays, and you can restore it from Manage.`, "Archive", () => { sel = { type: "root" }; setArch(d.arch, kind, true); manageSheet(); }); }
  if (d.unarch) { setArch(d.unarch, d.kind || "habit", false); const h = S.habits.find(x => x.id === d.unarch); if (h) { const g = S.groups.find(x => x.id === h.groupId); if (g && g.archived) setArch(g.id, "group", false); } return manageSheet(); }
  switch (d.a) {
    case "yes": { const f = onYes; onYes = null; dialog.close(); if (f) f(); return; }
    case "no": return dialog.close();
    case "close": return b.closest("#panel") ? select("root") : close();
    case "manage": reordering = false; return manageSheet();
    case "reorder": reordering = !reordering; return manageSheet();
    case "settings": return settingsSheet();
    case "amount": return amountSheet();
    case "alltime": return allTimeSheet();
    case "calendar": return calendarSheet(day.slice(0, 8) + "01");
    case "month": case "projects": { kind = d.a; render(); const card = $("#today"); if (card) card.scrollIntoView({ behavior: "smooth" }); return; }
    case "newhabit": return formSheet("habit");
    case "newgroup": return formSheet("group");
    case "theme": { const device = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", next = (root.dataset.theme || device) === "dark" ? "light" : "dark"; return setTheme(next === device ? "" : next); } /* back to the device's own look means following it again */
    case "unlock": unlocked = day; return refresh();
    case "lock": unlocked = null; return refresh();
    case "today": day = today(); unlocked = null; return render();
    case "share": return share();
    case "export": return download(backup(), `habits-${today()}.json`);
    case "getbad": return download(localStorage.getItem(BAD), `habits-unreadable-${today()}.json`);
    case "import": return $("#imp").click();
    case "starter": return ask("Replace the sample data? This also removes any habits you added and all check-offs.", "Replace", () => replaceAll(starter));
    case "clearsample": return ask("Remove the sample data? This also removes any habits you added and all check-offs.", "Clear", erase);
    case "reset": return ask("Erase every habit and all history on this device? Export a backup first if you want one.", "Erase", erase);
  }
});
/* a mouse cannot swipe and there is no scroll bar, so in the sheet its wheel moves the charts sideways */
sheet.addEventListener("wheel", e => { const x = e.target.closest(".hms"); if (x && x.scrollWidth > x.clientWidth && !e.deltaX) { x.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
document.addEventListener("pointerover", e => { if (e.pointerType !== "mouse") return; const b = e.target.closest("[data-week]"); if (b || $("[data-week].at")) readWeek(b); });
document.addEventListener("input", e => { const f = e.target.closest("#report"); if (f) draft = { id: f.dataset.id, day, note: f.note.value }; if (e.target.name === "task") taskDraft = { id: e.target.form.dataset.id, text: e.target.value }; });
document.addEventListener("change", e => {
  if (e.target.name === "kind") { e.target.form.dataset.kind = e.target.value; return; }
  if (e.target.name === "plan") { S.title = e.target.value.trim(); save(); return render(); } /* the sheet stays as it is, so a tap that ends the typing still lands */
  if (e.target.id !== "imp" || !e.target.files[0]) return;
  e.target.files[0].text().then(t => { const x = JSON.parse(t); if (!valid(x)) throw 0; ask("Replace the data on this device with this backup?", "Replace", () => replaceAll(x)); }).catch(() => ask("That file is not a Habit Tree backup. Your data was not changed."));
  e.target.value = "";
});
const saveReport = form => {
  if (!editable()) return;
  const id = form.dataset.id, note = form.note.value.trim(), r = {}, all = { ...S.reports }, on = { ...all[day] };
  if (note) r.note = note;
  const old = report(day, id).pct; if (old !== undefined) r.pct = old; /* kept from older versions */
  if (Object.keys(r).length) on[id] = r; else delete on[id];
  if (Object.keys(on).length) all[day] = on; else delete all[day];
  S.reports = all; draft = null; save(); refresh();
};
const saveHabit = (f, id, activate) => {
  const text = k => (f.get(k) || "").trim(), okr = f.get("kind") === "okr", gid = f.get("groupId");
  let h = S.habits.find(o => o.id === id);
  if (!h) S.habits.push(h = { id: uid(), value: 0, order: S.habits.length, archived: false, created: today(), spans: [{ from: today() }] });
  else if (h.groupId !== gid) h.order = S.habits.length;
  if (f.has("value")) setValue(h, Math.max(0, +f.get("value") || 0));
  Object.assign(h, { name: text("name"), groupId: gid });
  const set = (k, v) => { if (v) h[k] = v; else delete h[k]; };
  set("area", text("area")); set("about", text("about")); set("kind", okr && "okr"); set("due", okr && f.get("due"));
  if (!okr) { h.cadence = f.get("cadence"); const unit = f.get("unit"); if (f.has("amount")) setBonus(h, Math.max(0, +f.get("amount") || 0), unit, Math.min(unit === "pct" ? 100 : 31, Math.max(1, +f.get("full") || goalPct()))); }
  const from = f.get("from"), now = openSpan(h);
  if (from && (activate || (now && now.from !== from))) setStart(h, from);
  sel = { type: "habit", id: h.id };
};
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id === "report") return saveReport(e.target);
  if (e.target.id === "addtask") return addTask(e.target);
  if (e.target.id === "total") { const back = open.back; setMonthTotal(+e.target.total.value); save(); render(); return back ? settingsSheet() : close(); }
  if (e.target.id !== "f") return;
  const f = new FormData(e.target), { kind, id, activate, back } = open, name = f.get("name").trim(); if (!name) return;
  if (kind === "group") {
    let g = S.groups.find(x => x.id === id); if (!g) S.groups.push(g = { id: uid(), order: S.groups.length, archived: false });
    g.name = name; const about = f.get("about").trim(); if (about) g.about = about; else delete g.about;
  } else saveHabit(f, id, activate);
  save(); render();
  if (kind === "group" || back === "manage") manageSheet(); else select(sel.type, sel.id);
});
document.addEventListener("keydown", e => { if (e.key !== "Escape" || dialog.open) return; if (!sheet.hidden) close(); else if ($("#panel")) select("root"); });
/* move to the new day at midnight, or on return to the app. An unsaved note keeps its day open so it can still be saved. */
const newDay = () => {
  const t = today(); if (t === lastToday) return;
  if (day === lastToday) { if (draft && draft.day === day) unlocked = day; else { day = t; unlocked = null; } }
  lastToday = t; refresh();
};
const atMidnight = () => { const d = new Date(); setTimeout(() => { newDay(); atMidnight(); }, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d + 50); };
atMidnight();
["visibilitychange", "focus", "pageshow"].forEach(x => window.addEventListener(x, () => { if (!document.hidden) newDay(); }, true));

render();
wide.addEventListener("change", () => { close(); render(); });
/* an optional starter.json beside the app fills an empty first run; it holds personal data, so it is not in the repository */
if (fresh || S.sample) fetch("starter.json").then(r => r.ok ? r.json() : null).then(x => { if (!x || !valid(x)) return; if (fresh) { S = x; save(); } else starter = x; render(); }).catch(() => {});
if ("serviceWorker" in navigator && location.protocol === "https:" && !location.hostname.endsWith("claude.ai")) {
  /* an installed app can stay open for days, so look for an update on each return and reload once it is ready, but never while something is open or half typed */
  const sw = navigator.serviceWorker; let had = !!sw.controller, ready = false, reg;
  const swap = () => { if (ready && !draft && sheet.hidden && !dialog.open) location.reload(); };
  sw.addEventListener("controllerchange", () => { ready = had; had = true; swap(); });
  document.addEventListener("visibilitychange", () => { swap(); if (!document.hidden && reg) reg.update().catch(() => {}); });
  sw.register("sw.js").then(r => { reg = r; }).catch(() => {});
}
})();
