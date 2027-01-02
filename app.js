/* Habit Investor: all data lives in this browser's localStorage under one key. */
(() => {
const KEY = "habitTree.v1", VERSION = 37; /* the same number as in sw.js */
const $ = s => document.querySelector(s);
const app = $("#app"), dialog = $("#ask");
const framed = self !== top; /* a claude.ai preview blocks browser dialogs, and saves files its own way */
let saver = null;
if (framed && window.claude) claude.use("downloads").then(x => { saver = x; }, () => {});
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
const cadence = (h, k) => { const x = k && h.was && h.was.find(x => k.length === 7 ? k <= add(x.to, -14).slice(0, 7) : k <= x.to); return (x ? x.cadence : h.cadence) || "daily"; };
/* earlier months keep how often it was due then, so a change never moves what they earned */
const setCadence = (h, to) => { const end = add(thisMonth() + "-01", -1); if (to === cadence(h)) return; if (h.created <= end && !(h.was || []).some(x => x.to >= end)) { const n = LENGTH[cadence(h)], last = n ? add(periodsIn(h, end.slice(0, 7)).pop(), n - 1) : end; h.was = [...(h.was || []), { cadence: cadence(h), to: last > end ? last : end }]; } h.cadence = to; };
const dayNumber = memo(k => { const [y, m, d] = k.split("-").map(Number); return Date.UTC(y, m - 1, d) / 864e5; });
/* weeks start on Sunday; day number 3 (1970-01-04) was a Sunday */
const period = (h, k) => ({ daily: k, weekly: Math.floor((dayNumber(k) - 3) / 7), biweekly: Math.floor((dayNumber(k) - 3) / 14), monthly: k.slice(0, 7) })[cadence(h, k)];
/* a week or 2 weeks belongs to the month that holds most of its days; an even split goes to the month it ends in */
const LENGTH = { weekly: 7, biweekly: 14 };
const periodStart = (h, k) => { const n = LENGTH[cadence(h, k)]; return n ? add(k, -((dayNumber(k) - 3) % n)) : cadence(h, k) === "monthly" ? k.slice(0, 8) + "01" : k; };
const home = (h, k) => { const n = LENGTH[cadence(h, k)]; return (n ? add(periodStart(h, k), n >> 1) : k).slice(0, 7); };
/* first days of the periods that belong to month m */
const periodsIn = (x, m) => { const h = { cadence: cadence(x, m) }, n = LENGTH[cadence(h)], a = []; if (!n) return [m + "-01"]; for (let d = periodStart(h, m + "-01"); d.slice(0, 7) <= m; d = add(d, n)) if (home(h, d) === m) a.push(d); return a; };
const daysIn = memo(k => { const [y, m] = k.split("-").map(Number); return new Date(y, m, 0).getDate(); });

/* ---------- storage ---------- */
const blank = () => ({ v: 1, sample: false, groups: [], habits: [], log: {} });
const isObj = x => !!x && typeof x === "object" && !Array.isArray(x);
const isDay = k => /^\d{4}-\d{2}-\d{2}$/.test(k);
const isId = x => typeof x === "string" && /^\w+$/.test(x);
const isItem = x => isObj(x) && isId(x.id) && typeof x.name === "string";
const optional = (x, test) => x === undefined || test(x);
const isText = x => typeof x === "string";
const isBonus = b => isObj(b) && Object.entries(b).every(([m, x]) => /^\d{4}-\d{2}$/.test(m) && isObj(x) && x.amount >= 0 && Number.isFinite(x.amount) && [x.pct, x.days].every(n => n === undefined || (n > 0 && Number.isFinite(n))));
const isSpans = a => Array.isArray(a) && a.every(p => isObj(p) && isDay(p.from) && optional(p.to, isDay));
const isAreas = a => Array.isArray(a) && a.every(x => isObj(x) && isText(x.name) && optional(x.about, isText));
const isTasks = a => Array.isArray(a) && a.every(t => isItem(t) && isDay(t.from) && optional(t.done, isDay) && optional(t.gone, isDay));
/* An item's weight is how many parts of the month's total it gets. A boost adds half again, so all six settings pay differently. */
/* a weight of 0 tracks an item without paying for it */
const WEIGHTS = [1, 2, 4], CHOICES = [0, ...WEIGHTS], BOOST = 1.5, MAX_BOOSTS = 2;
const isBoosted = parts => !CHOICES.includes(parts);
const weightIn = parts => isBoosted(parts) ? parts / BOOST : parts;
const weightOf = h => h.priority ?? (isOkr(h) ? 4 : { daily: 1, weekly: 2 }[cadence(h)] ?? 4);
const isMonth = m => /^\d{4}-\d{2}$/.test(m);
const isParts = o => isObj(o) && Object.entries(o).every(([id, n]) => isId(id) && n >= 0 && Number.isFinite(n));
const isIds = a => Array.isArray(a) && a.every(isId);
/* how many times a month a daily habit, and a weekly one, can be missed at no cost. Anything less often has to be done every time. */
const MISSES = { daily: 5, weekly: 1 }, isMisses = x => isObj(x) && Object.keys(MISSES).every(k => Number.isInteger(x[k]) && x[k] >= 0 && x[k] <= MISSES[k]);
/* what each item had earned, and could still earn, when a locked month was changed */
const isSteps = a => Array.isArray(a) && a.every(x => isObj(x) && isDay(x.on) && isObj(x.items) && Object.entries(x.items).every(([id, y]) => isId(id) && isObj(y) && ["n", "paid", "cap", "need", "up"].every(k => Number.isFinite(y[k])) && optional(y.lost, Number.isFinite)));
const isPlans = o => isObj(o) && Object.entries(o).every(([m, x]) => isMonth(m) && isObj(x) && isParts(x.items) && isDay(x.on) && optional(x.amount, n => n > 0 && Number.isFinite(n)) && optional(x.tolerance, n => n >= 0 && n <= 50) && optional(x.misses, isMisses)
  && [x.from, x.until, x.fixed, x.changed].every(k => optional(k, isDay)) && optional(x.gone, isParts) && optional(x.spare, Number.isFinite) && optional(x.steps, isSteps) && optional(x.tasks, t => isObj(t) && Object.values(t).every(isIds)));
const isDrafts = o => isObj(o) && Object.entries(o).every(([m, x]) => isMonth(m) && isObj(x) && optional(x.parts, isParts) && optional(x.add, isIds) && optional(x.out, isIds) && optional(x.amount, n => n >= 0 && Number.isFinite(n)) && optional(x.tolerance, n => n >= 0 && n <= 50) && optional(x.misses, isMisses) && optional(x.fix, f => typeof f === "boolean") && optional(x.free, isIds) && optional(x.kept, k => isDrafts({ [m]: k })));
const isPaid = p => isObj(p) && Object.entries(p).every(([m, x]) => /^\d{4}-\d{2}$/.test(m) && isObj(x) && Number.isFinite(x.amount) && isDay(x.on));
const isReport = r => isObj(r) && optional(r.note, isText) && optional(r.pct, n => n >= 0 && n <= 100);
const valid = s => isObj(s) && s.v === 1 && isObj(s.log) && Array.isArray(s.groups) && Array.isArray(s.habits)
  && optional(s.title, isText) && optional(s.me, isText) && optional(s.about, isText) && optional(s.finance, x => typeof x === "boolean") && optional(s.tolerance, x => x >= 0 && x <= 50) && optional(s.paid, isPaid) && optional(s.plans, isPlans) && optional(s.scale, x => x === 2) && optional(s.drafts, isDrafts) && optional(s.budget, b => isObj(b) && b.amount > 0 && Number.isFinite(b.amount) && /^\d{4}-\d{2}$/.test(b.through))
  && s.groups.every(g => isItem(g) && optional(g.about, isText) && optional(g.parent, isText) && optional(g.areas, isAreas))
  && s.habits.every(h => isItem(h) && Number.isFinite(h.value) && isDay(h.created)
    && optional(h.past, a => Array.isArray(a) && a.every(p => isObj(p) && isDay(p.to) && Number.isFinite(p.value)))
    && optional(h.kind, x => x === "okr") && optional(h.cadence, x => x in CADENCE) && optional(h.spans, isSpans) && optional(h.tasks, isTasks) && optional(h.finished, x => x === "" || isDay(x)) && optional(h.bonus, isBonus) && optional(h.priority, x => [0, 1, 2, 3, 4].includes(x)) && optional(h.boost, x => isText(x) && /^\d{4}-\d\d$/.test(x))
    && [h.area, h.about, h.code].every(x => optional(x, isText)) && optional(h.was, a => Array.isArray(a) && a.every(x => isObj(x) && x.cadence in CADENCE && isDay(x.to))) && optional(h.next, x => isObj(x) && x.cadence in CADENCE && isDay(x.from)) && optional(h.due, isDay) && optional(h.follows, isId))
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
/* A question: a title, a gray note of two lines at most, and a button that names the action. It is red when nothing can undo it, and `wait` holds it for that many seconds. `also` is a second way to say yes, as [label, action], and stacks the buttons. With no action it only informs. */
let onYes = null, onAlso = null;
const ask = (title, note, label, yes, { bad, wait, also, no = "Cancel" } = {}) => {
  onYes = yes; onAlso = also && also[1]; const cancel = yes ? `<button class="btn" type="button" data-a="no">${no}</button>` : ""; dialog.className = "cheer";
  dialog.innerHTML = `<div class="stk"><h2>${esc(title)}</h2><p class="tip">${esc(note)}</p><div class="btns${also ? " tall" : ""}">${also ? "" : cancel}<button class="btn p${bad ? " bad" : ""}" type="button" data-a="yes">${label || "OK"}</button>${also ? `<button class="btn" type="button" data-a="also">${also[0]}</button>${cancel}` : ""}</div></div>`;
  if (!dialog.open) dialog.showModal();
  const b = dialog.querySelector(".p"), count = n => { b.disabled = n > 0; b.textContent = n ? `Wait ${n}` : label; if (n) setTimeout(() => { if (b.isConnected && dialog.open) count(n - 1); }, 1000); };
  if (wait) count(wait);
};
/* how this device shows the app. Kept apart from the habits, so a backup never carries it. index.html applies the theme before the first paint. */
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(`habitTree.${k}`); if (v) localStorage.setItem(`habitTree.${k}`, v); else localStorage.removeItem(`habitTree.${k}`); } catch (e) {} };
const root = document.documentElement, bars = [...document.querySelectorAll("meta[name=theme-color]")], barColors = bars.map(m => m.content);
const paintBars = () => bars.forEach((m, i) => { m.content = root.dataset.theme && pref("theme") ? barColors[+(root.dataset.theme === "dark")] : barColors[i]; });
const setTheme = v => { pref("theme", v); if (v) root.dataset.theme = v; else delete root.dataset.theme; paintBars(); };
paintBars();
const fresh = localStorage.getItem(KEY) === null;
let S = load();
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { ask("Your Change Was Not Saved", "This device could not store it. Export a backup to keep your data.", "Open Settings", () => goTab("settings"), { no: "Close" }); } };
store();
/* scale marks plans that use the weights 1, 2 and 4 */
const save = () => { if (S.plans || S.drafts) S.scale = 2; store(); };

/* ---------- view state (not saved) ---------- */
let day = today(), unlocked = null, open = null, lastToday = today();
let sel = {}, reordering = false, draft = null, starter = null;
let tab = "today", planMonth = null, view = pref("view");

/* ---------- queries ---------- */
/* A group may sit inside another, one level deep. A parent that is missing or itself inside a group is ignored. */
const parentOf = g => S.groups.find(x => g.parent && x.id === g.parent && x !== g && !x.parent);
const subsOf = g => S.groups.filter(x => parentOf(x) === g).sort((a, b) => a.order - b.order);
/* in the tree's order: each group, then the groups inside it */
const groups = all => S.groups.filter(g => !parentOf(g)).sort((a, b) => a.order - b.order).filter(g => all || !g.archived).flatMap(g => [g, ...subsOf(g).filter(x => all || !x.archived)]);
const topGroups = all => groups(all).filter(g => !parentOf(g));
const inGroup = (g, hs) => { const ids = [g, ...subsOf(g)].map(x => x.id); return hs.filter(h => ids.includes(h.groupId)); };
const groupLabel = g => { const p = parentOf(g); return p ? `${p.name} / ${g.name}` : g.name; };
const done = (k, id) => (S.log[k] || []).includes(id);
const liveOn = (x, k) => !x.archived || k < (x.archivedOn || "");
/* h.spans lists when a habit was active, as { from, to? }. Without it, the habit has been active since it was created. */
const activeOn = (h, k) => h.created <= k && (!h.spans || h.spans.some(p => p.from <= k && (!p.to || k <= p.to)));
const activeFrom = (h, k) => h.spans ? (h.spans.find(p => p.from <= k && (!p.to || k <= p.to)) || { from: k }).from : h.created;
/* everything the tree shows on a day, inactive habits included; a finished habit stays on its day even after it or its group is archived */
const shownOn = k => S.habits.filter(h => done(k, h.id) || (h.created <= k && liveOn(h, k) && groupLive(h, k))).sort((a, b) => a.order - b.order);
const habitsOn = k => shownOn(k).filter(h => done(k, h.id) || activeOn(h, k));
const isOkr = h => h.kind === "okr";
/* h.value is the current value; h.past holds earlier values as { to: last day it applied, value }, oldest first */
const valueOn = (h, k) => ((h.past || []).find(p => k <= p.to) || h).value;
/* ---------- bonuses ---------- */
/* finance mode off hides every amount and changes none of them */
const finance = () => S.finance !== false;
/* S.plans holds { "YYYY-MM": { amount?, misses, items: { habitId: parts }, on } }, one for each month committed to. Months before the first plan follow the amounts older versions stored. */
const thisMonth = () => today().slice(0, 7);
const nextMonth = () => add(thisMonth() + "-28", 7).slice(0, 7);
const monthName = m => fmt(m + "-01", { month: "long" });
const planOf = m => (S.plans || {})[m];
/* A plan is also { until, from?, tasks, gone?, steps?, fixed? }.
   until: the last day anything can change. from: the first day that counts, when the first commit came after the 3rd.
   tasks: the project tasks that pay. gone: items taken out later, which keep what they earned. steps: how what was left was split again, each time that happened. */
const GRACE = "-03", opensOn = m => add(m + "-01", -3), isLate = m => m === thisMonth() && today() > m + GRACE;
/* plans from older versions have no last day of their own */
const lastFree = m => planOf(m).until || m + GRACE;
const phase = m => {
  if (m < thisMonth()) return "over"; if (!committed(m)) return "new";
  const p = planOf(m); if (!p.amount || m > thisMonth() || today() <= lastFree(m)) return "free";
  return ((S.drafts || {})[m] || {}).fix ? "fix" : "locked";
};
/* The projects joining a locked month because the one before them was finished. Each comes in as a free fix: the month is recalculated, but only their own weights can change. What else was waiting is set aside in `kept`. */
const joining = m => ((S.drafts || {})[m] || {}).free;
/* the first day that counts, for a plan or for one about to be made */
const countsFrom = m => (planOf(m) || {}).from || (finance() && !committed(m) && isLate(m) ? today() : m + "-01");
const daysLeftIn = m => daysIn(m) - +countsFrom(m).slice(8) + 1;
/* a day counts from then on, and so does a week or month that was still open then */
const qualifies = (h, k, m = home(h, k)) => { const from = (planOf(m) || {}).from; if (h.was && cadence(h, k) !== cadence(h, m)) return false; return !from || k >= from || (cadence(h, k) !== "daily" && (!LENGTH[cadence(h, k)] || add(periodStart(h, k), LENGTH[cadence(h, k)] - 1) >= from)); };
/* misses allowed in month m: its plan's, or the plan's before it */
/* a late commit starts with fewer misses and a smaller total, in line with the days left, and the next month goes back to the usual */
const wholeMonth = (p, m, n) => p.from ? n * daysIn(m) / (daysIn(m) - +p.from.slice(8) + 1) : n;
const lastKey = (m, test) => Object.keys(S.plans || {}).filter(x => x < m && test(S.plans[x])).sort().pop();
const missesIn = m => {
  if ((planOf(m) || {}).misses) return planOf(m).misses;
  const k = lastKey(m, p => p.misses), was = k ? S.plans[k].misses : { daily: 3, weekly: 0 }, share = daysLeftIn(m) / daysIn(m);
  return Object.fromEntries(Object.keys(MISSES).map(c => [c, Math.min(MISSES[c], Math.round((k ? wholeMonth(S.plans[k], k, was[c]) : was[c]) * share))]));
};
const usualTotal = m => { const k = lastKey(m, p => p.amount), full = k ? wholeMonth(S.plans[k], k, S.plans[k].amount) : S.habits.filter(h => !isIdea(h) && !h.archived).reduce((t, h) => t + (goalOn(h, thisMonth() + "-01") || { amount: 0 }).amount, 0), n = daysLeftIn(m) / daysIn(m); return n < 1 || (k && S.plans[k].from) ? Math.round(full * n) : cents(full); };
/* h.bonus holds { "YYYY-MM": { amount } }. An entry applies from its month until the next entry. */
const goalOn = (h, k) => { const m = Object.keys(h.bonus || {}).filter(x => x <= k.slice(0, 7)).sort().pop(); return m ? h.bonus[m] : null; };
/* a month pays only what its plan holds. Until it is committed to, it pays nothing, and committing later counts what was already done. */
const partIn = (p, id) => p ? p.items[id] ?? (p.gone || {})[id] : undefined;
const bonusOn = (h, k) => { const b = goalOn(h, k), p = planOf(k.slice(0, 7)); return b && b.amount && p && p.amount && partIn(p, h.id) ? b : null; };
/* An item at 0 is only tracked in month m: it can be punched, but nothing waits on it. A month without a plan follows the item's own weight. */
const onlyTracked = (h, m) => finance() && (committed(m) ? partIn(planOf(m), h.id) || 0 : m >= thisMonth() ? weightOf(h) : 1) === 0;
/* how many times earn the full amount in the month of k */
const timesIn = (h, m) => { const from = countsFrom(m), n = LENGTH[cadence(h, m)]; return cadence(h, m) === "daily" ? daysLeftIn(m) - (h.was || []).reduce((n, x) => Math.max(n, x.to.slice(0, 7) === m && x.to < m + "-15" ? +x.to.slice(8) : n), 0) : periodsIn(h, m).filter(d => !n || add(d, n - 1) >= from).length; };
const fullCount = (h, k, misses = missesIn(k.slice(0, 7))) => Math.max(1, timesIn(h, k.slice(0, 7)) - (misses[cadence(h, k)] || 0));
/* only the first check-off in a week, 2 weeks or month counts */
const counts = (h, k) => { if (!done(k, h.id)) return false; if (cadence(h, k) === "daily") return true; for (let d = add(k, -1); period(h, d) === period(h, k); d = add(d, -1)) if (done(d, h.id)) return false; return true; };
const countTo = (h, k, m = k.slice(0, 7)) => { let n = 0; for (let d = LENGTH[cadence(h, m)] ? add(m + "-01", -13) : m + "-01"; d <= k; d = add(d, 1)) if (home(h, d) === m && qualifies(h, d, m) && counts(h, d)) n++; return n; };
/* a month's last week can run into the next month, so the month's last day shows its final count */
const closing = k => +k.slice(8) === daysIn(k) ? add(k, 13) : k;
const monthCount = (h, k) => countTo(h, closing(k), k.slice(0, 7));
/* The running total is rounded to the cent, and a check-off pays the difference. So payouts are whole cents, stay within a cent of each other, and add up to exactly the month's amount, never more. */
const cents = x => Math.round(x * 100) / 100;
/* a goal of less than one time, as with a monthly habit, still takes one */
const exactRate = (amount, full) => amount / Math.max(1, full);
const payRate = (amount, full) => cents(exactRate(amount, full));
const payTo = (amount, full, n) => n >= full - 1e-9 ? amount : cents(amount * n / full);
/* about marks a rate that is not a whole number of cents, since payouts then differ by a cent */
const about = (amount, full) => Math.abs(payRate(amount, full) - exactRate(amount, full)) > 1e-9;
const rate = (amount, full) => `${about(amount, full) ? "~" : ""}${money(payRate(amount, full))}`;
/* After an item is taken out, the others pay by a new step from there on. n is how often each was done by then, paid is what that earned, and cap is what the next need times can still earn. */
const stepsOf = (h, m) => ((planOf(m) || {}).steps || []).map(x => ({ on: x.on, ...x.items[h.id] })).filter(x => x.need);
const lastStep = (h, m) => stepsOf(h, m).pop();
const payAt = (h, m, n, first) => { const x = stepsOf(h, m).filter(x => n >= x.n).pop(); return x ? cents(x.paid + (n > x.n ? payTo(x.cap, x.need, n - x.n) : 0)) : first(n); };
const bonusTo = (h, k, n) => { const b = bonusOn(h, k); return b ? payAt(h, k.slice(0, 7), n, n => payTo(b.amount, fullCount(h, k), n)) : 0; };
/* the most it can pay this month, and how that is reached from here: how much over how many times */
const upTo = (h, m) => { const x = lastStep(h, m), b = bonusOn(h, m + "-01"); return x ? x.up : b ? b.amount : 0; };
const paceOf = (h, m, times) => { const x = lastStep(h, m); return x ? [x.cap, x.need] : [upTo(h, m), times]; };
/* A project's part of the month is split evenly over the tasks on its list that month, leaving out those finished earlier. Without tasks, marking it complete pays the whole part. */
const monthTasks = (h, m) => (h.tasks || []).filter(t => t.from.slice(0, 7) <= m && !(t.done && t.done < m + "-01") && (!t.gone || t.gone.slice(0, 7) > m || (t.done && t.done <= t.gone)))
  .sort((a, b) => (a.done || "9") < (b.done || "9") ? -1 : (a.done || "9") > (b.done || "9") ? 1 : 0);
const lastBefore = m => add(m + "-01", -1);
/* still something to do in month m: not complete before it, and not out of tasks */
const openIn = (h, m) => !complete(h, lastBefore(m)) && (monthTasks(h, m).length > 0 || !(h.tasks || []).some(t => !t.gone && t.from.slice(0, 7) <= m));
/* only the tasks on its list at the commit pay. Ones added later are tracked. */
const payTasks = (h, m) => { const p = planOf(m) || {}, ids = (p.tasks || {})[h.id]; return monthTasks(h, m).filter(t => !ids || ids.includes(t.id) || (t.from >= p.on && t.from <= p.until)); };
const tasksPay = (h, m, n) => { const b = bonusOn(h, m + "-01"), of = payTasks(h, m).length; return b ? payAt(h, m, n, n => of ? payTo(b.amount, of, n) : 0) : 0; };
const projectTo = (h, k) => {
  const b = bonusOn(h, k), m = k.slice(0, 7); if (!b || !openIn(h, m)) return 0;
  if (complete(h, k)) { const x = stepsOf(h, m).filter(x => x.on <= k).pop(); return x ? cents(x.paid + x.cap) : b.amount; }
  return tasksPay(h, m, payTasks(h, m).filter(t => taskDone(t, k)).length);
};
/* what one task pays, or paid */
const taskPay = (h, t) => {
  const m = day.slice(0, 7), list = payTasks(h, m), n = list.filter(x => taskDone(x, day)).length; if (!bonusOn(h, day) || !list.includes(t)) return null;
  const i = taskDone(t, day) ? list.indexOf(t) : n; if (i === n && complete(h, day)) return null;
  return cents(tasksPay(h, m, i + 1) - tasksPay(h, m, i));
};
const earnedOn = (h, k) => {
  if (isOkr(h)) return cents((done(k, h.id) ? valueOn(h, k) : 0) + (bonusOn(h, k) ? projectTo(h, k) - (k.slice(8) === "01" ? 0 : projectTo(h, add(k, -1))) : 0));
  if (!done(k, h.id)) return 0; const m = home(h, k), first = m + "-01", n = bonusOn(h, first) && qualifies(h, k, m) && counts(h, k) ? countTo(h, k, m) : 0; return cents(valueOn(h, k) + (n ? bonusTo(h, first, n) - bonusTo(h, first, n - 1) : 0));
};
/* a habit's own goal, from this month on. A month already planned ahead follows it too. */
/* who shares the month's total as of day k: whatever is active then or starts later that month, and anything already done that month */
const shares = (h, k) => {
  const m = k.slice(0, 7), here = liveOn(h, k) && groupLive(h, k) && (activeOn(h, k) || (h.spans || []).some(p => p.from > k && p.from.slice(0, 7) === m));
  return isOkr(h) ? openIn(h, m) && (here || complete(h, k) || monthTasks(h, m).some(t => taskDone(t, k))) : here || monthCount(h, k) > 0;
};
/* split a total by parts. Rounding the running sum makes the parts add up to the cent. */
const split = (total, parts) => {
  const all = parts.reduce((a, b) => a + b, 0), whole = Math.round(total * 100); let sum = 0, given = 0;
  return parts.map(p => { sum += p; const to = all ? Math.round(whole * sum / all) : 0, part = to - given; given = to; return part / 100; });
};
/* Older versions kept one total and split it again on every save. The last month it was split for becomes a plan, with its amounts as they are. */
const migrate = () => {
  const b = S.budget;
  if (b) {
    const items = Object.fromEntries(S.habits.filter(h => (goalOn(h, b.through + "-01") || {}).amount).map(h => [h.id, h.boost === b.through ? 4.5 : h.priority ?? 2]));
    delete S.budget; S.habits.forEach(h => { delete h.boost; });
    if (Object.keys(items).length) S.plans = { [b.through]: { amount: b.amount, items, on: today() }, ...S.plans };
    else S.drafts = { ...S.drafts, [b.through]: { amount: b.amount } }; /* a total that was never split */
  }
  /* They also had low, medium and high, as 1, 2 and 3 parts, and a boost of 4.5. High is now 4, and that boost is 4 boosted. Amounts already committed stay. */
  if (S.scale !== 2) {
    const up = o => { Object.keys(o || {}).forEach(id => { o[id] = { 3: 4, 4.5: 6 }[o[id]] ?? o[id]; }); };
    Object.values(S.plans || {}).forEach(p => up(p.items)); Object.values(S.drafts || {}).forEach(d => up(d.parts));
    S.habits.forEach(h => { if (h.priority === 3) h.priority = 4; });
  }
  /* The misses allowed were once a percent of the month, for the whole app and then for each plan. An item could also have a goal of its own, which is dropped. */
  const plans = S.plans || {}, old = m => { const k = Object.keys(plans).filter(x => x <= m && plans[x].tolerance !== undefined).sort().pop(); return k ? plans[k].tolerance : S.tolerance ?? 10; };
  const toMisses = pct => ({ daily: Math.min(MISSES.daily, Math.round(31 * pct / 100)), weekly: 0 });
  S.habits.forEach(h => Object.entries(h.bonus || {}).forEach(([m, x]) => { if (x.pct || x.days) h.bonus[m] = { amount: x.amount }; }));
  Object.entries(plans).map(([m, p]) => [p, p.misses || toMisses(old(m))]).forEach(([p, misses]) => { p.misses = misses; delete p.tolerance; });
  Object.values(S.drafts || {}).forEach(d => { if (d.tolerance !== undefined) d.misses = d.misses || toMisses(d.tolerance); delete d.tolerance; });
  delete S.tolerance;
  if (b && !(S.plans || {})[b.through] && candidates(b.through).length) { /* it already covered the whole month */ S.drafts[b.through].misses ??= { daily: 3, weekly: 0 }; commit(b.through, true); }
  /* Months once paid without a commitment. The finished ones become commitments, so what they earned stays. */
  if (!S.mixed) {
    const had = S.habits.flatMap(h => Object.keys(h.bonus || {})).sort()[0], first = Object.keys(S.plans || {}).sort()[0] || thisMonth();
    for (let m = had; m && m < first && m < thisMonth(); m = add(m + "-28", 7).slice(0, 7)) {
      const paid = S.habits.map(h => [h, (goalOn(h, m + "-01") || {}).amount]).filter(x => x[1] > 0);
      if (paid.length) S.plans = { ...S.plans, [m]: { amount: cents(paid.reduce((t, x) => t + x[1], 0)), misses: missesIn(m), items: Object.fromEntries(paid.map(([h]) => [h.id, h.priority || 2])), on: m + "-01" } };
    }
  }
  /* A group's items and its subgroups were once numbered apart. Number them together, items first. */
  if (!S.mixed) topGroups(true).forEach(g => [...inOrder(S.habits.filter(h => h.groupId === g.id)), ...subsOf(g)].forEach((x, i) => { x.order = i; }));
  S.mixed = true;
};

/* ---------- planning a month ---------- */
/* S.drafts holds { "YYYY-MM": { amount?, misses?, parts?, add?, out? } }: only what was changed since the plan, or since the month before. Nothing counts until it is committed. */
const asOf = m => m === thisMonth() ? today() : m > thisMonth() ? m + "-01" : `${m}-${daysIn(m)}`;
const candidates = m => S.habits.filter(h => shares(h, asOf(m)));
const committed = m => { const p = planOf(m); return !!p && (!finance() || !!p.amount); };
/* what could be planned: a finished month takes only what was active in it */
const plannable = (h, m) => shares(h, asOf(m)) || (m >= thisMonth() && !h.archived && groupLive(h, today()) && (!isOkr(h) || openIn(h, m)));
const treeOrder = hs => groups(true).flatMap(g => hs.filter(h => h.groupId === g.id).sort((a, b) => a.order - b.order));
const draftOf = (m, plain) => {
  const how = phase(m), shut = how === "locked", d = (planOpen(m) && (S.drafts || {})[m]) || {}, p = planOf(m), out = d.out || [], plus = d.add || [];
  /* a project finished before a late commit has nothing left to earn */
  const pool = candidates(m).filter(h => p || !isOkr(h) || !complete(h, add(countsFrom(m), -1)));
  const hs = treeOrder(S.habits.filter(h => !out.includes(h.id) && ((pool.includes(h) && (!p || h.id in p.items)) || (plus.includes(h.id) && plannable(h, m)))));
  /* once a month is locked, something new is only tracked, and something that was in it before gets its weight back */
  const parts = hs.map(h => (shut ? undefined : (d.parts || {})[h.id]) ?? partIn(p, h.id) ?? (shut ? 0 : weightOf(h)));
  const amount = (shut ? undefined : d.amount) ?? (p && p.amount) ?? usualTotal(m), gone = Object.keys((p && p.gone) || {}), kept = how === "fix" ? S.habits.filter(h => gone.includes(h.id) && !hs.includes(h)).reduce((t, h) => t + upTo(h, m), 0) : 0;
  const x = { m, p, how, free: joining(m), hs, parts, out, amount: cents(amount), misses: (shut ? undefined : d.misses) || missesIn(m), amounts: split(Math.max(0, amount - kept), parts), gone: S.habits.filter(h => gone.includes(h.id) && !hs.includes(h)), waiting: p ? pool.filter(h => !hs.includes(h) && !out.includes(h.id) && !gone.includes(h.id)) : [] };
  /* what was committed keeps its amounts */
  if (p && p.amount && !plain && (shut || !changed(x))) x.amounts = shut && changed(x) ? after(m, () => hs.map(h => upTo(h, m))) : hs.map(h => upTo(h, m));
  return x;
};
/* what something would be once this draft is committed, without committing it */
const after = (m, look) => { const real = S; S = JSON.parse(JSON.stringify(S)); try { commit(m); return look(); } finally { S = real; } };
const itemsOf = x => Object.fromEntries(x.hs.map((h, i) => [h.id, x.parts[i]]));
const changed = x => { const list = o => JSON.stringify(Object.entries(o).sort()); return !!x.p && (x.amount !== (x.p.amount || 0) || list(x.misses) !== list(missesIn(x.m)) || list(itemsOf(x)) !== list(x.p.items)); };
const dropDraft = m => { const all = { ...S.drafts }, kept = (all[m] || {}).kept; if (kept) all[m] = kept; else delete all[m]; if (Object.keys(all).length) S.drafts = all; else delete S.drafts; };
const setDraft = (m, patch) => { S.drafts = { ...S.drafts, [m]: { ...(S.drafts || {})[m], ...patch } }; const x = draftOf(m); if (x.p && !((S.drafts || {})[m] || {}).fix && !changed(x) && !x.out.length) dropDraft(m); save(); };
/* put an item in the draft, or take it out */
const stage = (m, id) => {
  const has = () => draftOf(m).hs.some(h => h.id === id), was = has(), d = (S.drafts || {})[m] || {}, rest = a => (a || []).filter(x => x !== id), out = rest(d.out), plus = rest(d.add);
  S.drafts = { ...S.drafts, [m]: { ...d, out, add: plus } };
  if (has() === was) (was ? out : plus).push(id);
  setDraft(m, { out, add: plus });
};
const commit = (m, whole) => {
  const x = draftOf(m, true), old = planOf(m), now = thisMonth(), first = x.how === "new", from = first ? (finance() && !whole && isLate(m) ? today() : undefined) : (old || {}).from;
  if (x.how === "locked") return revise(m, x);
  const set = ((S.drafts || {})[m] || {}).parts || {};
  x.hs.forEach((h, i) => {
    h.bonus = { ...h.bonus, [m]: { amount: x.amounts[i] } };
    if (weightIn(x.parts[i]) !== weightOf(h) && (weightIn(x.parts[i]) || h.id in set)) h.priority = weightIn(x.parts[i]); /* the weight carries over to the next month, a boost does not */
    /* an item put in belongs to the plan from its start, so earlier days can be filled in */
    if (!candidates(m).includes(h) || (old && !(h.id in old.items))) setStart(h, x.free ? today() : from || m + "-01");
  });
  /* what an earlier change took out keeps what it earned */
  const gone = Object.fromEntries(x.gone.map(h => [h.id, old.gone[h.id]])), held = Object.fromEntries(x.gone.map(h => { const paid = upTo(h, m); return [h.id, { n: 0, paid, cap: 0, need: 1, up: paid }]; }));
  if (m >= now) S.habits.filter(h => x.out.includes(h.id)).forEach(h => leave(h, m));
  S.plans = { ...S.plans, [m]: { ...(x.amount ? { amount: x.amount } : {}), misses: x.misses, items: itemsOf(x), on: (old && old.amount && old.on) || today(), until: first ? (isLate(m) ? today() : m + GRACE) : old.until,
    ...(from ? { from } : {}), ...(x.gone.length ? { gone, steps: [{ on: m + "-01", items: held }] } : {}), ...(x.how === "fix" && !x.free ? { fixed: today() } : old && old.fixed ? { fixed: old.fixed } : {}),
    tasks: Object.fromEntries(x.hs.filter(isOkr).map(h => [h.id, x.free && !x.free.includes(h.id) && (old.tasks || {})[h.id] || monthTasks(h, m).filter(t => !from || !t.done || t.done >= from).map(t => t.id)])) } };
  dropDraft(m);
};
/* one already in the next month's plan comes back on its first day */
const leave = (h, m) => { const ahead = nextMonth(); endSpan(h, m > thisMonth() ? lastBefore(m) : done(today(), h.id) ? today() : add(today(), -1)); if (m === thisMonth() && committed(ahead) && h.id in planOf(ahead).items) setStart(h, ahead + "-01"); };
/* chances left this month, counting today unless it is done */
const chances = (h, m) => {
  if (isOkr(h)) return complete(h, today()) ? 0 : payTasks(h, m).filter(t => !t.done).length || (payTasks(h, m).length ? 0 : 1);
  const n = LENGTH[cadence(h)], t = today();
  if (cadence(h) === "daily") return daysIn(m) - +t.slice(8) + (done(t, h.id) ? 0 : 1);
  return periodsIn(h, m).filter(d => { const end = n ? add(d, n - 1) : `${m}-${daysIn(m)}`; return end >= t && !donePeriod(h, d > t ? d : end < t ? end : t); }).length;
};
/* A change to a locked month. Something new is tracked at 0. Something taken out keeps what it earned, and what it could still have earned is split among the rest, by weight and by the chances each has left. */
const revise = (m, x) => {
  const p = planOf(m), t = today(), all = { ...p.gone, ...p.items }, items = itemsOf(x), pays = S.habits.filter(h => all[h.id] && (goalOn(h, m + "-01") || {}).amount), stays = h => h.id in items, was = h => h.id in p.items;
  const now = pays.map(h => {
    const left = chances(h, m), amount = goalOn(h, m + "-01").amount, done = isOkr(h) ? payTasks(h, m).filter(t => taskDone(t, today())).length : monthCount(h, t), full = isOkr(h) ? payTasks(h, m).length || 1 : fullCount(h, m + "-01");
    const pay = n => isOkr(h) ? tasksPay(h, m, n) : bonusTo(h, m + "-01", n), paid = isOkr(h) ? projectTo(h, t) : pay(done), up = upTo(h, m), taskless = isOkr(h) && !payTasks(h, m).length;
    return { h, n: done, paid, up, lost: was(h) ? 0 : (lastStep(h, m) || {}).lost || 0, open: !was(h) ? 0 : taskless ? cents((left ? up : paid) - paid) : cents(pay(done + left) - paid), hope: payTo(amount, full, Math.min(full, done + left)) - payTo(amount, full, Math.min(full, done)) || (taskless && left ? amount : 0), need: Math.max(1, Math.min(left, Math.max(0, full - done))) };
  });
  const moved = now.some(y => stays(y.h) !== was(y.h));
  const steps = [...(p.steps || [])];
  let spare = p.spare || 0;
  if (moved) {
    /* with nothing left to split it among, the money waits, and an item that comes back can earn only its own part of it */
    const rest = now.filter(y => stays(y.h)), back = cents(Math.min(spare, rest.filter(y => !was(y.h)).reduce((a, y) => a + y.hope, 0))), pot = cents(now.reduce((a, y) => a + y.open, back)), caps = split(pot, rest.map(y => y.hope));
    spare = rest.some(y => y.hope) ? cents(spare - back) : cents(spare + pot);
    steps.push({ on: t, items: Object.fromEntries(now.filter(y => stays(y.h) || was(y.h)).map(y => { const cap = stays(y.h) ? caps[rest.indexOf(y)] : 0; return [y.h.id, { n: y.n, paid: y.paid, cap, need: y.need, lost: stays(y.h) ? 0 : cents(y.up - y.paid - y.open), up: stays(y.h) ? cents(y.up + y.lost - y.open + cap) : y.paid }]; })) });
  }
  const gone = { ...p.gone }; Object.keys(p.items).filter(id => !(id in items)).forEach(id => { gone[id] = p.items[id]; }); Object.keys(items).forEach(id => { delete gone[id]; });
  x.hs.filter(h => !was(h)).forEach(h => { if (!(h.id in all)) h.bonus = { ...h.bonus, [m]: { amount: 0 } }; if (!openSpan(h) || openSpan(h).from > t) setStart(h, t); });
  S.habits.filter(h => was(h) && !stays(h)).forEach(h => leave(h, m));
  S.plans = { ...S.plans, [m]: { ...p, items, gone, steps, spare, changed: t } }; dropDraft(m);
};
/* archiving or pausing an item takes it out of this month's plan by the same rules, whatever else is waiting */
const takeOut = id => { unjoin(thisMonth(), id); [thisMonth(), nextMonth()].filter(m => committed(m) && id in planOf(m).items).forEach(m => { const kept = (S.drafts || {})[m]; S.drafts = { ...S.drafts, [m]: { out: [id] } }; commit(m); if (kept) S.drafts = { ...S.drafts, [m]: { ...kept, out: (kept.out || []).filter(x => x !== id), add: (kept.add || []).filter(x => x !== id) } }; }); };
/* a project that was joining stays out after all */
const unjoin = (m, id) => { const free = joining(m); if (!free || !free.includes(id)) return; const rest = free.filter(x => x !== id); if (rest.length) setDraft(m, { free: rest, add: rest }); else { dropDraft(m); save(); } };
/* ---------- projects that follow each other ---------- */
const nextOf = id => S.habits.find(y => y.follows === id), beforeOf = h => S.habits.find(y => y.id === h.follows);
/* what a project can come after: one still open that nothing else follows. Leaving out what already comes after it keeps the order a single line. */
const canFollow = x => { const later = []; for (let y = x.id && nextOf(x.id); y; y = nextOf(y.id)) later.push(y); return S.habits.filter(y => isOkr(y) && y !== x && (y.id === x.follows || (!y.archived && !complete(y, today()) && !later.includes(y) && !nextOf(y.id)))); };
/* the next project, if it's still waiting to start */
const readyNext = h => { const y = nextOf(h.id); return y && isIdea(y) && ![thisMonth(), nextMonth()].some(m => (((S.drafts || {})[m] || {}).add || []).includes(y.id)) ? y : null; };
const openPlan = () => { planMonth = thisMonth(); planView = "month"; goTab("month"); };
const join = id => { const m = thisMonth(), d = (S.drafts || {})[m], free = [...(joining(m) || []), id]; S.drafts = { ...S.drafts, [m]: joining(m) ? { ...d, free, add: free } : { fix: true, free, add: free, ...(d ? { kept: d } : {}) } }; save(); openPlan(); };
/* finishing a project offers the next one. Nothing starts by itself, because it changes what was committed to. */
const offerNext = h => {
  const y = readyNext(h), m = thisMonth(), ahead = nextMonth(); if (!y) return;
  if (!finance() || !(phase(m) === "locked" || joining(m))) return ask(`${h.name} Is Complete`, `${y.name} is next. Add it to ${monthName(m)}'s plan to start.`, "Add to Plan", () => { stage(m, y.id); openPlan(); }, { no: "Not Now" });
  ask(`${h.name} Is Complete`, `${y.name} is next. Starting it now doesn't use your plan fix.`, "Start Now", () => join(y.id), { no: "Not Now", also: [`Start in ${monthName(ahead)}`, () => { stage(ahead, y.id); render(); toast(committed(ahead) ? `Commit ${monthName(ahead)} again to keep it.` : `Added to ${monthName(ahead)}.`); }] });
};
const trial = m => after(m, () => cents(earnedIn(m)));
/* a finished month is history, even if nobody committed to it */
const planOpen = m => m >= thisMonth();
/* what checking off a habit pays on the day on screen, or paid */
const payFor = h => {
  if (isOkr(h)) { const b = bonusOn(h, day); return b && openIn(h, day.slice(0, 7)) ? upTo(h, day.slice(0, 7)) : null; }
  const at = donePeriod(h, day), m = home(h, day), first = m + "-01"; if ((!bonusOn(h, first) || !qualifies(h, day, m)) && !h.value) return null;
  if (at) return earnedOn(h, at);
  const n = countTo(h, day, m); return cents(valueOn(h, day) + bonusTo(h, first, n + 1) - bonusTo(h, first, n));
};
const monthStats = (k, all = S.habits) => {
  const hs = all.filter(h => !isOkr(h)); let got = 0;
  for (let d = k.slice(0, 8) + "01"; d <= k; d = add(d, 1)) hs.forEach(h => { if (done(d, h.id)) got += valueOn(h, d); });
  hs.forEach(h => { got += bonusTo(h, k, monthCount(h, k)); });
  const okrs = all.filter(h => isOkr(h) && bonusOn(h, k)); okrs.forEach(h => { got += projectTo(h, k); });
  return { got, pool: [...hs, ...okrs].reduce((t, h) => { const b = bonusOn(h, k); return t + (b && (shares(h, k) || h.id in (planOf(k.slice(0, 7)).gone || {})) ? upTo(h, k.slice(0, 7)) : 0); }, 0),
    pace: hs.reduce((t, h) => t + (activeOn(h, k) && liveOn(h, k) ? bonusTo(h, k, expected(h, k)) : 0), 0)
      + okrs.reduce((t, h) => { const first = k.slice(0, 8) + "01", from = activeFrom(h, k); return t + (shares(h, k) && activeOn(h, k) ? bonusOn(h, k).amount * (dayNumber(k) - dayNumber(from > first ? from : first)) / daysIn(k) : 0); }, 0) };
};
/* S.paid holds { "YYYY-MM": { amount, on } }. A paid month is history: nothing in it can be edited. One that was paid in an older version and earned more afterward still owes the difference. */
const paidOn = m => !!(S.paid || {})[m];
const earnedIn = m => monthStats(m === thisMonth() ? today() : `${m}-${daysIn(m)}`).got;
const owed = m => { const x = Math.round((earnedIn(m) - ((S.paid || {})[m] || { amount: 0 }).amount) * 100) / 100; return x > 0 ? x : 0; };
const payMonth = m => { const was = paidOn(m) ? S.paid[m] : undefined; S.paid = { ...S.paid, [m]: { amount: cents(earnedIn(m)), on: today(), ...(was ? { was } : {}) } }; save(); };
/* the last day a month can still earn: its last week, or 2 weeks, may run into the next month */
const closesOn = m => S.habits.filter(h => !isOkr(h) && LENGTH[cadence(h, m)] && bonusOn(h, m + "-01")).reduce((day, h) => { const s = periodsIn(h, m).pop(), e = add(s, LENGTH[cadence(h, m)] - 1); return e > day ? e : day; }, `${m}-${daysIn(m)}`);
const payable = m => today() > closesOn(m);
/* weeks, 2 weeks and months kept in the month of k, out of those that belong to it. A period is owed if the habit is active when it ends. */
const groupLive = (h, k) => { const g = S.groups.find(x => x.id === h.groupId) || {}; return liveOn(g, k) && liveOn(parentOf(g) || {}, k); };
const keptStats = k => {
  const m = k.slice(0, 7), to = closing(k);
  let n = 0, of = 0;
  S.habits.filter(h => !isOkr(h) && cadence(h, m) !== "daily" && !onlyTracked(h, m)).forEach(h => periodsIn(h, m).forEach(s => {
    const e = LENGTH[cadence(h, m)] ? add(s, LENGTH[cadence(h, m)] - 1) : m + "-" + daysIn(s); let hit = false;
    for (let d = s; d <= e && d <= to; d = add(d, 1)) if (done(d, h.id)) { hit = true; break; }
    if (hit) n++;
    if (hit || (activeOn(h, e) && liveOn(h, e) && groupLive(h, e))) of++;
  }));
  return { n, of };
};
/* active milestones; one finished in an earlier month drops out */
const projectStats = k => {
  const before = add(k.slice(0, 8) + "01", -1), hs = S.habits.filter(h => isOkr(h) && !onlyTracked(h, k.slice(0, 7)) && activeOn(h, k) && liveOn(h, k) && groupLive(h, k) && !complete(h, before)).map(h => taskCount(h, k));
  return { n: hs.reduce((t, x) => t + x.n, 0), of: hs.reduce((t, x) => t + x.of, 0) };
};
/* only daily habits are due every day. Anything else done that day, such as a weekly habit or work on a project, is counted apart. */
const isDaily = h => !isOkr(h) && cadence(h) === "daily";
const isDue = k => h => !isOkr(h) && cadence(h, k) === "daily" && !onlyTracked(h, k.slice(0, 7));
const dayStats = k => {
  const hs = habitsOn(k), due = hs.filter(isDue(k)), n = due.filter(h => done(k, h.id)).length, got = hs.reduce((t, h) => t + earnedOn(h, k), 0);
  const left = () => due.filter(h => !done(k, h.id)).reduce((t, h) => { const c = countTo(h, k); if (!qualifies(h, k)) return t; return t + valueOn(h, k) + bonusTo(h, k, c + 1) - bonusTo(h, k, c); }, 0);
  return { got, get could() { return got + left(); }, n, of: due.length, projects: hs.filter(h => !due.includes(h) && done(k, h.id)).length };
};
/* 0 to 1, for shading a day; a day with only projects still shows */
const dayShare = s => Math.max(s.of ? s.n / s.of : 0, s.projects ? 0.2 : 0);
const earnDays = (to = today()) => [...new Set([...Object.keys(S.log).filter(k => S.log[k].length), ...S.habits.filter(isOkr).flatMap(h => [h.finished, ...(h.tasks || []).map(t => t.done)])])].filter(k => k && k <= to).sort();
/* nothing exists before the first item or the first check-off, whichever is earlier */
const firstDay = () => [today(), ...S.habits.map(h => h.created), ...earnDays()].sort()[0];
const earned = (id, to = today()) => earnDays(to).reduce((t, k) => t + S.habits.filter(h => !id || h.id === id).reduce((a, h) => a + earnedOn(h, k), 0), 0);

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
  const first = countsFrom(k.slice(0, 7)), from = activeFrom(h, k) > first ? activeFrom(h, k) : first;
  return Math.max(0, dayNumber(k) - dayNumber(from) + (done(k, h.id) ? 1 : 0)) * fullCount(h, k) / daysLeftIn(k.slice(0, 7));
};
const status = (h, k) => {
  if (!activeOn(h, k)) return "off";
  if (isOkr(h)) {
    if (complete(h, k)) return "full"; if (!h.due) return "open";
    return k > dueEnd(h) ? "late" : daysLeft(h, k) <= 7 ? "risk" : "on";
  }
  return ["on", "risk"][misses(h, k)] || "late";
};
const groupStatus = hs => {
  const a = hs.map(h => ({ on: 2, full: 2, open: 2, risk: 1, late: 0 })[status(h, day)]).filter(x => x !== undefined), avg = a.reduce((t, x) => t + x, 0) / a.length;
  return !a.length ? "off" : avg >= 1.5 ? "on" : avg >= 0.75 ? "risk" : "late";
};
const streak = (id, k = today()) => { let n = 0; if (!(id ? done(k, id) : (S.log[k] || []).length)) k = add(k, -1); while (id ? done(k, id) : (S.log[k] || []).length) { n++; k = add(k, -1); } return n; };
const editable = () => !paidOn(day.slice(0, 7)) && (day === today() || unlocked === day);
const paidText = m => `${monthName(m)} is paid${undoUntil(m) ? ". You can unlock it in Payouts." : " and locked."}`;
const saysPaid = m => { undoUntil(m) ? ask(`${monthName(m)} Is Paid`, `You can unlock it through ${longDay(undoUntil(m))}.`, "Open Payouts", () => openDash("payouts")) : toast(paidText(m)); return true; };
/* true, with the reason on screen, when the day cannot be changed. A week at a month's edge can belong to a paid month. */
const refuse = h => {
  const m = [day.slice(0, 7), h && !isOkr(h) ? home(h, day) : ""].find(paidOn); if (m) return saysPaid(m);
  if (!editable()) { ask("Edit This Day?", `${longDay(day)} is locked because it has passed.`, "Edit Day", () => { unlocked = day; render(); }); return true; }
  return false;
};

/* ---------- pieces ---------- */
/* a row of choices with one chosen. A third value of true underlines one where something is due. */
const pick = (name, label, options, value) => `<div class="pick" role="group" aria-label="${label}">${options.map(([v, text, due]) => `<button type="button" data-pick="${name}" data-v="${v}" aria-pressed="${v === value}"${due ? ` aria-label="${text}, due soon"` : ""}>${due ? `<u>${text}</u>` : text}</button>`).join("")}</div>`;
const icon = d => `<svg viewBox="0 0 20 20"><path d="${d}"/></svg>`;
const LEFT = icon("M12 4l-6 6 6 6"), RIGHT = icon("M8 4l6 6-6 6"), DOWN = icon("M6 8l4 4 4-4");
const PENCIL = icon("M4 16l.8-3.6L13.4 3.8l2.8 2.8L7.6 15.2zM11.5 5.7l2.8 2.8"), CHECK = icon("M4 11l4 4.5L16 5"), LOCK = icon("M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9");
const X = icon("M5 5l10 10M15 5L5 15"), TO_NOW = icon("M5 4l6 6-6 6M11 4l6 6-6 6"), HOW = icon("M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M7.9 8.2a2.1 2.1 0 1 1 4.2 0c0 1.5-2.1 1.7-2.1 3.2M10 14v.1");
/* a hole to punch, and the small marks for days gone by */
const bx = on => `<span class="bx">${on ? '<svg viewBox="0 0 16 16"><path d="M3 9l3.5 4L13 3"/></svg>' : ""}</span>`;
const mark = (on, miss = 0) => `<span class="h${on ? "" : ` c${miss}`}"><svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="${on ? 5.6 : 4.7}"${on ? ' fill="currentColor" stroke="none"' : ""}/></svg></span>`;
/* four levels: blank, then up to a third, up to two thirds, and more than that */
const lvl = r => `var(--${r <= 0 ? "none" : ["b1", "b2", "blue"][Math.min(2, Math.ceil(r * 3 - 1e-9) - 1)]})`;
/* the charts run in whole weeks up to this one: the past year is 53 of them, all time starts at the first check-off */
const YEAR = 53;
const weekStart = k => add(k, -parse(k).getDay());
const loggedDays = () => Object.keys(S.log).filter(k => k <= today() && S.log[k].length).sort();
const allWeeks = () => { const t = today(); return Math.max(17, (dayNumber(weekStart(t)) - dayNumber(weekStart(earnDays()[0] || t))) / 7 + 1); }; /* 17 fill a phone */
const dayName = memo(k => fmt(k, { month: "short", day: "numeric", year: "numeric" }));
const heat = (id, sel, below, all) => {
  const weeks = all ? allWeeks() : YEAR, more = below ? roomFor() : 0;
  const t = today(), begin = firstDay(), start = add(weekStart(t), -7 * (weeks - 1)); let h = "", months = "", lines = "";
  for (let i = 0; i < (weeks + more) * 7; i++) {
    const k = add(start, i), week = Math.floor(i / 7); let r = 0, tip;
    /* a month is named over the week its first day falls in, if there is room */
    if (+k.slice(8) === 1) lines += `<i style="grid-column:${week + 1}"></i>`;
    if (+k.slice(8) === 1 && week < weeks + more - 2) months += `<span style="grid-column:${week + 1}/span 3">${all && k.slice(5, 7) === "01" ? k.slice(0, 4) : fmt(k, { month: "short" })}</span>`;
    if (k > t) continue;
    if (id) { r = done(k, id) ? 1 : 0; tip = r ? "Done" : "Not done"; }
    else { const s = dayStats(k); r = dayShare(s); tip = `${s.n} of ${s.of} done${finance() ? `, ${money(s.got)}` : ""}`; }
    const label = `${dayName(k)}: ${tip}`;
    /* outline each month: a line on every side where the next square is another month, or there is none */
    const row = i % 7, n = +k.slice(8), edge = [row && n === 1 ? "et" : "", week && n <= 7 ? "el" : "", sel && k === day ? "sel" : ""].filter(Boolean).join(" ");
    h += `<button type="button" data-day="${k}" class="${edge}" style="background:${lvl(r)}" title="${label}" aria-label="${label}" ${k < begin ? "disabled" : ""}></button>`;
  }
  return `<div class="hms" style="--n:${weeks + more}"><div class="hm">${h}</div><div class="hmm">${months}</div>${below ? below(lines, weeks, all) : ""}</div>`;
};
/* Pointing at a week shows it in the heading, and a tap holds it there until the same week, or anywhere else, is tapped. */
const readWeek = (b, hold) => {
  const old = $("[data-week].at"), out = x => x.closest(".hms").querySelector(".total"), again = hold && b.classList.contains("held");
  if (old) { old.classList.remove("at", "held"); out(old).textContent = out(old).dataset.all; }
  if (b && !again) { b.classList.add("at"); b.classList.toggle("held", !!hold); out(b).textContent = b.dataset.week; }
};

/* daily habits done and due on each day of the week, up to yesterday, because today is not over */
const weekdays = () => {
  const list = Array.from({ length: 7 }, () => ({ n: 0, of: 0 })), t = today();
  for (let k = loggedDays()[0] || t; k < t; k = add(k, 1)) { const x = list[parse(k).getDay()]; habitsOn(k).filter(isDue(k)).forEach(h => { x.of++; if (done(k, h.id)) x.n++; }); }
  return list;
};
/* ---------- lists as trees ---------- */
/* a group's items in the order they were put in */
const inOrder = list => [...list].sort((a, b) => a.order - b.order);
/* Each group is a tree: its items and the groups inside it, in the order they were put in. side() fills the right of a group's name, and row() draws an item. */
/* keep says which groups show although they hold none of these */
const trees = (hs, row, side = () => "", keep = () => false) => topGroups(true).map(g => {
  const all = inGroup(g, hs), own = inOrder(hs.filter(h => h.groupId === g.id)); if (!all.length && ![g, ...subsOf(g)].some(keep)) return "";
  const head = (x, list) => `<button type="button" data-g="${x.id}">${esc(x.name)}</button>${side(list)}`;
  const subs = subsOf(g).map(x => [x, hs.filter(h => h.groupId === x.id)]).filter(x => x[1].length || keep(x[0])).map(([x, list]) => [x.order, `<div class="branch"><div class="sg">${head(x, list)}</div><div class="kids">${inOrder(list).map(row).join("")}</div></div>`]);
  return `<div class="tree"><div class="g">${head(g, all)}</div><div class="kids">${[...own.map(h => [h.order, row(h)]), ...subs].sort((a, b) => a[0] - b[0]).map(x => x[1]).join("")}</div></div>`;
}).join("");
/* the amounts column is as wide as its longest amount */
const fitAmounts = list => { const top = Math.max(0, ...list); return finance() ? top >= 1000 ? 64 : top >= 100 ? 54 : 46 : 0; };
const arrows = (attr, back, next, middle, home) => `<div class="day"><button type="button" ${attr}="-1" aria-label="${back[0]}" ${back[1] ? "" : "disabled"}>${LEFT}</button>${middle}${home}<button type="button" ${attr}="1" aria-label="${next[0]}" ${next[1] ? "" : "disabled"}>${RIGHT}</button></div>`;

/* ---------- Punch Card: a day's holes ---------- */
/* money adds up in fractions of a cent, so full allows for rounding */
const FULL = 1 - 1e-6;
let cheer = []; /* bars that just filled, for one render */
const fullBars = () => { const s = dayStats(day), m = monthStats(day), c = keptStats(day), p = projectStats(day); return [["kept", c.n, c.of], ["projects", p.n, p.of], ["count", s.n, s.of], ...(finance() ? [["day", s.got, s.could], ["month", m.got, m.pool]] : [])].filter(([, a, b]) => b && a / b >= FULL).map(([k]) => k); };
/* One segment per thing to do, filled from the left; past 40 they are too thin to read, so the bar is plain. Items only tracked come last and fill from their own left. */
const segments = (n, of, extra = []) => of + extra.length && of + extra.length <= 40 ? `<div class="bar seg">${Array.from({ length: of }, (_, i) => `<i${i < n ? ' class="f"' : ""} style="--i:${i / of}"></i>`).join("")}${[...extra].sort((a, b) => b - a).map(on => `<i class="x${on ? " f" : ""}"></i>`).join("")}</div>` : "";
const meter = (key, big, of, side, share, bar, pace) => `<div class="mt${share >= FULL ? " full" : ""}${cheer.includes(key) ? " win" : ""}"><div class="mh"><b>${big}</b><span>${of}</span><span class="side">${side}</span></div>${bar || `<div class="bar"><i style="width:${Math.min(1, share) * 100}%"></i>${pace ? `<em style="left:${Math.min(1, pace) * 100}%" title="On pace"></em>` : ""}</div>`}</div>`;
/* whole days left after k: to the end of the week or month, or of the month a project is due */
/* a project is due by the end of a month */
const dueEnd = h => h.due.slice(0, 8) + daysIn(h.due);
const dueText = h => fmt(h.due, { month: "long", year: "numeric" });
const daysLeft = (h, k) => { if (isOkr(h)) return h.due ? dayNumber(dueEnd(h)) - dayNumber(k) : Infinity; let n = 0; for (let d = add(k, 1); period(h, d) === period(h, k); d = add(d, 1)) n++; return n; };
const SOON = { weekly: 2, biweekly: 3, monthly: 5 };
/* nothing depends on an item that is only tracked, so it is never due */
const dueSoon = (h, k) => !isDaily(h) && !onlyTracked(h, home(h, k)) && daysLeft(h, k) <= (isOkr(h) ? 7 : SOON[cadence(h)]) && !(isOkr(h) ? complete(h, k) : donePeriod(h, k));
/* the views of the day, each with the items it holds and what they are called */
const KINDS = { day: ["Daily", isDaily, "Daily Habits"], week: ["Weekly", h => !isOkr(h) && !isDaily(h), "Weekly Habits"], projects: ["Projects", isOkr, "Projects"], all: ["All", () => true, "Items"] };
/* a project's tasks as of the day on screen, without those finished in an earlier month */
const nodeTasks = h => tasksOn(h, day).filter(t => !(t.done && t.done < day.slice(0, 8) + "01"));
const onPunch = () => habitsOn(day).filter(h => !isOkr(h) || (activeOn(h, day) && !complete(h, lastBefore(day.slice(0, 7)))));
/* one true or false per hole: a habit, a project's tasks, or a project without tasks */
const holes = h => !isOkr(h) ? [!!donePeriod(h, day)] : tasksOn(h, day).length ? nodeTasks(h).map(t => taskDone(t, day)) : [complete(h, day)];
const taskMark = (h, t) => { const on = taskDone(t, day); return `<button type="button" class="mk" data-task="${t.id}" data-of="${h.id}" aria-pressed="${on}" ${editable() ? "" : `aria-disabled="true"`} aria-label="Done: ${esc(t.name)}">${bx(on)}</button>`; };
const leftText = (h, k) => { const n = daysLeft(h, k); return n < 0 ? "Overdue" : n ? `${n} ${n === 1 ? "day" : "days"} left` : isOkr(h) ? "Due today" : "Ends today"; };
/* what came before the hole: this week's days so far, or the 3 weeks before this one. A miss that still counts is colored. */
const earlier = (h, i, run) => {
  if (view === "day") {
    const k = add(weekStart(day), i); if (k > day) return "<i></i>";
    return done(k, h.id) ? mark(true) : activeOn(h, k) ? mark(false, k >= add(day, -run) ? Math.min(2, run) : 0) : "<i></i>";
  }
  const k = add(weekStart(day), 7 * (i - 3)), n = LENGTH[cadence(h)]; if (!n || periodStart(h, k) !== k || period(h, k) === period(h, day)) return "<i></i>";
  const end = add(k, n - 1); return donePeriod(h, end) ? mark(true) : activeOn(h, end) ? mark(false) : "<i></i>";
};
const punchRow = h => {
  const ed = editable() && !paidOn(home(h, day)), off = ed ? "" : `aria-disabled="true"`, soon = day === today() && dueSoon(h, day), amount = pay => finance() ? `<span class="amt">${pay === null ? "" : money(pay)}</span>` : "";
  const only = isExtra(h) ? " x" : "", line = (name, cells, button, tap, pay, more = "") => `<div class="r ${more}${only}">${name}${cells}<button type="button" class="mk" ${button} ${off}>${bx(button.includes('pressed="true"'))}</button>${pay ? `<button type="button" class="tap" tabindex="-1" aria-hidden="true" ${tap}>${pay}</button>` : "<i></i>"}</div>`;
  const between = view === "all";
  if (isOkr(h)) {
    const tasks = nodeTasks(h), all = holes(h), when = soon ? leftText(h, day) : h.due && !complete(h, day) ? `Due ${fmt(h.due, { month: "short", ...(h.due.slice(0, 4) === day.slice(0, 4) ? {} : { year: "numeric" }) })}` : complete(h, day) ? "Complete" : between ? "Project" : "", note = `<span class="m${soon ? " soon" : ""}">${when}</span>`;
    if (!tasksOn(h, day).length) return line(`<button type="button" class="nm" data-h="${h.id}">${esc(h.name)}${!between && when ? `<small class="${soon ? "soon" : ""}">${when}</small>` : ""}</button>`, between ? note : "", `data-finish="${h.id}" aria-pressed="${all[0]}" aria-label="Finished: ${esc(h.name)}"`, `data-finish="${h.id}"`, amount(payFor(h)), !between && when ? "W" : "");
    return `<div class="branch"><div class="sg"><button type="button" data-h="${h.id}">${esc(h.name)}</button>${note}<span class="m n">${all.length ? tally([h]) : ""}</span></div><div class="kids">${tasks.map(t => { const a = `data-task="${t.id}" data-of="${h.id}"`, pay = taskPay(h, t); return line(`<span class="nm">${esc(t.name)}</span>`, between ? "<i></i>" : "", `${a} aria-pressed="${taskDone(t, day)}" aria-label="Done: ${esc(t.name)}"`, a, amount(pay)); }).join("")}</div></div>`;
  }
  const at = donePeriod(h, day), run = view === "day" && !at ? misses(h, day) : 0, every = CADENCE[cadence(h)][0], text = soon ? cadence(h) === "weekly" ? leftText(h, day) : `${every}, ${leftText(h, day).toLowerCase()}` : every;
  const button = `data-t="${h.id}" aria-pressed="${!!at}" aria-label="Done: ${esc(h.name)}, ${STATUS[status(h, day)]}"`, name = small => `<button type="button" class="nm" data-h="${h.id}">${esc(h.name)}${small}</button>`, cells = n => Array.from({ length: n }, (_, i) => earlier(h, i, run));
  if (view === "day") { const dow = parse(day).getDay(), all = cells(7); return `<div class="r${only}">${name("")}${all.slice(0, dow).join("")}<button type="button" class="mk" ${button} ${off}>${bx(!!at)}</button>${all.slice(dow + 1).join("")}${finance() ? `<button type="button" class="tap" tabindex="-1" aria-hidden="true" data-tap="${h.id}">${amount(payFor(h))}</button>` : "<i></i>"}</div>`; }
  if (view === "week") return line(name(`<small class="${soon ? "soon" : ""}">${text}</small>`), cells(3).join(""), button, `data-tap="${h.id}"`, amount(payFor(h)), "W");
  return line(name(""), `<span class="m${soon ? " soon" : ""}">${soon ? leftText(h, day) : every}</span>`, button, `data-tap="${h.id}"`, amount(payFor(h)));
};
/* whether an item is only tracked in the month its day, week, or task belongs to */
const isExtra = h => onlyTracked(h, home(h, day)), counted = hs => hs.filter(h => !isExtra(h));
const tally = hs => { const all = hs.flatMap(holes); return `${all.filter(Boolean).length} of ${all.length}`; };
const hasMoney = () => finance() && S.habits.some(h => h.bonus || h.value);
/* the month that needs a plan: the next one from 3 days before it starts, or this one */
/* changes to this month that still need a commit. After the lock, ones to weights or the total are gone. */
const waitingOn = () => { const m = thisMonth(), how = phase(m); if (S.sample || !(S.drafts || {})[m] || !["free", "fix", "locked"].includes(how) || !committed(m)) return ""; const x = draftOf(m); return how === "fix" && !x.free ? "fix" : changed(x) || x.out.length ? "changes" : ""; };
const toPlan = () => { const now = thisMonth(), ahead = nextMonth(); return S.sample ? null : today() >= opensOn(ahead) && !committed(ahead) && candidates(ahead).length ? ahead : !committed(now) && candidates(now).length ? now : null; };
const planWhy = m => !finance() ? "Choose what you'll work on." : isLate(m) ? "Nothing you check off earns until you commit." : `Commit by ${longDay(m + GRACE)} to count the whole month.`;
const noPlan = () => { const m = toPlan(), w = waitingOn(); if (w) return `<div class="fl rv"><span>${w === "fix" ? `${monthName(thisMonth())}'s fix is not finished.` : `${monthName(thisMonth())} has changes to commit.`}<small>${w === "fix" ? "Nothing changes until you commit it." : phase(thisMonth()) === "free" && finance() ? `Commit them by ${lastFree(thisMonth()) === today() ? "midnight" : longDay(lastFree(thisMonth()))}.` : "Nothing changes until you commit them."}</small></span><button class="btn p" type="button" data-a="plan" data-m="${thisMonth()}">Open Plan</button></div>`; return m ? `<div class="fl rv"><span>${monthName(m)} is not committed.<small>${planWhy(m)}</small></span><button class="btn p" type="button" data-a="plan" data-m="${m}">Open Plan</button></div>` : ""; };
const punchTab = () => {
  const now = day === today(), on = onPunch(), [name, test, what] = KINDS[view], hs = on.filter(test), dow = parse(day).getDay(), all = counted(hs).flatMap(holes), n = all.filter(Boolean).length, month = day.slice(0, 7), extra = hs.filter(isExtra).flatMap(holes);
  const load = starter ? `<div class="none"><p>${esc(starter.title || "Your plan")} is ready to replace the sample.</p><button class="btn p" type="button" data-a="starter">Load ${esc(starter.title || "Plan")}</button></div>` : "";
  if (!S.habits.some(h => !h.archived) && !Object.keys(S.log).length) return `${load}<div class="none empty"><b>No Habits Yet</b><p>What you add stays on this device.</p><button class="btn p" type="button" data-a="newhabit">Add a Habit</button><button class="btn" type="button" data-a="import">Import Backup</button></div><input type="file" id="imp" accept=".json,.txt,application/json,text/plain" hidden>`;
  /* the money bar follows the view: today for daily habits, the month so far for the rest */
  const pays = view === "day" ? hs.map(h => ({ on: done(day, h.id), pay: payFor(h) || 0 })) : [], sum = list => list.reduce((t, x) => t + x.pay, 0), m = view === "day" ? 0 : monthStats(day, S.habits.filter(test));
  const got = m ? m.got : sum(pays.filter(x => x.on)), could = m ? m.pool : sum(pays);
  const flag = k => now && on.some(h => KINDS[k][1](h) && dueSoon(h, day)), year = day.slice(0, 4) === today().slice(0, 4) ? {} : { year: "numeric" };
  const date = fmt(day, { weekday: year.year ? "short" : "long", month: "long", day: "numeric", ...year });
  const heads = { day: () => `<span>${hs.length} ${hs.length === 1 ? "Item" : "Items"}</span>${[..."SMTWTFS"].map((d, i) => `<i class="${i === dow ? "now" : ""}">${d}</i>`).join("")}`, week: () => `<span>Week of</span>${[-3, -2, -1, 0].map(i => `<i class="${i ? "" : "now"}">${+add(weekStart(day), 7 * i).slice(8)}</i>`).join("")}`, projects: () => `<span>${hs.length} ${hs.length === 1 ? "Item" : "Items"}</span><i class="now"></i>`, all: () => `<span>${hs.length} ${hs.length === 1 ? "Item" : "Items"}</span><span></span><i class="now"></i>` }[view]();
  return `${load}${arrows("data-go", ["Day before", day > firstDay()], ["Day after", !now], `<button type="button" class="d" data-a="calendar" aria-label="${date}. Open the calendar"><b>${date}</b>${DOWN}</button>`, `<button type="button" class="back" data-a="today" aria-label="Back to today" ${now ? "disabled" : ""}>${TO_NOW}</button>`)}
  ${pick("view", "Show", Object.entries(KINDS).map(([k, x]) => [k, x[0], (k === "week" || k === "projects") && flag(k)]), view)}
  ${finance() ? meter(view === "day" ? "day" : view === "all" ? "month" : "", money(got), could ? `of ${money(could)}` : "", view === "day" ? "Earned" : `Earned in ${monthName(month)}`, could ? got / could : 0) : ""}
  ${all.length || !extra.length ? meter(view === "day" ? "count" : "", n, `of ${all.length}`, "Done", all.length ? n / all.length : 0, segments(n, all.length, extra)) : meter("", extra.filter(Boolean).length, `of ${extra.length}`, "Tracked", 0, segments(0, 0, extra))}
  ${hs.length ? `${hint(now ? "Tap a circle to mark it done. Use the date to go back." : paidOn(month) ? paidText(month) : editable() ? "Tap a circle to change this day." : "This day is locked. Tap the pencil to edit it.")}<div id="today" class="tb v-${view}${editable() ? "" : " shut"}" style="--dow:${dow};--c${dow}:28px;--aw:${fitAmounts(hs.map(h => payFor(h) || 0))}px"><div class="r hl"><i></i></div><div class="r cols">${heads}<span>${finance() ? "Pays" : ""}</span></div>${trees(hs, punchRow, list => `<span class="m n">${counted(list).length ? tally(counted(list)) : ""}</span>`)}</div>`
    : `<div id="today" class="none"><b>No ${what}${now ? " Yet" : " on This Day"}</b>${!now ? `<p>New ${what.toLowerCase()} are added from today.</p>` : `${view === "projects" ? "<p>A project is something you finish, split into small tasks.</p>" : ""}<button class="btn p" type="button" data-a="newhabit" ${view === "projects" ? 'data-k="okr"' : ""}>${view === "projects" ? "Add a Project" : "Add a Habit"}</button>`}</div>`}
`;
};

/* Text sits in a locked field with a pencil, so unlocking it moves nothing. A check, Enter, or any other tap locks it again. */
let typing = "";
/* the open menu of misses, "daily" or "weekly". The next tap picks from it, opens the other one, or closes it. */
let menu = "";
const openMenu = k => { menu = k; render(); const box = $(".choice .menu"), cur = box && box.querySelector("[aria-pressed=true]"); if (cur) box.scrollTop = cur.offsetTop - 88; ($(".menu [aria-pressed=true]") || $(".menu button")).focus({ preventScroll: true }); };
const closeMenu = () => { const k = menu; menu = ""; render(); $(`[data-drop=${k}]`).focus({ preventScroll: true }); };
const field = (name, value, label, more = "") => { const on = typing === name; return `<span class="ed"><input name="${name}" value="${esc(value)}" aria-label="${label}" autocomplete="off" ${more} ${on ? "" : `readonly tabindex="-1"`}><button type="button" ${on ? `data-a="typed" aria-label="Done"` : `data-field="${name}" aria-label="Edit ${label}"`}>${on ? CHECK : PENCIL}</button></span>`; };
/* an amount is changed from its dollars, so the cursor starts before the cents */
const typeIn = name => { typing = name; render(); const x = $(`[name=${name}]`), at = /\.\d\d$/.test(x.value) ? x.value.length - 3 : x.value.length; x.focus(); x.setSelectionRange(at, at); };
/* ---------- Plan: where a month is set up and committed to ---------- */
let planView = "month";
const weightText = parts => `${weightIn(parts)}×${isBoosted(parts) ? ", boosted" : ""}`;
/* a finished month: what was in it, and what each item earned */
const pastOf = m => {
  const k = `${m}-${daysIn(m)}`, p = planOf(m), got = h => cents(monthStats(k, [h]).got), gone = p ? S.habits.filter(h => h.id in (p.gone || {})) : [], hs = treeOrder(S.habits.filter(h => p ? h.id in p.items : got(h) > 0));
  return { m, p, how: "over", gone, hs, out: [], waiting: [], parts: hs.map(h => p ? p.items[h.id] : null), amounts: hs.map(got), amount: p ? p.amount || 0 : cents(monthStats(k).pool), misses: missesIn(m) };
};
/* waiting to start: nothing running and nothing planned, and not finished */
const isIdea = h => !h.archived && groupLive(h, today()) && !openSpan(h) && !(isOkr(h) && complete(h, today()));
const freq = h => isOkr(h) ? "Project" : CADENCE[cadence(h)][0];
/* a name in the plan, with how often it is due under it */
const planName = h => `<button type="button" class="nm" data-h="${h.id}">${esc(h.name)}<small>${freq(h)}${tab === "month" && planOpen(planMonth) ? (t => t ? ` <b class="new1${t === "Track Only" ? " trk" : ""}">${t}</b>` : "")(waitLabel({ m: planMonth, how: phase(planMonth), p: planOf(planMonth) }, h)) : ""}</small></button>`;
const ideaRow = x => h => { const on = x.hs.includes(h); return `<div class="r">${planName(h)}<button type="button" class="mk" data-stage="${h.id}" aria-pressed="${on}" aria-label="${esc(h.name)} in ${monthName(x.m)}">${bx(on)}</button></div>`; };
const NEW_BTN = '<button class="btn p" type="button" data-a="newhabit">Add an Item</button>';
/* ---------- All Items: find, add, edit, and reorder ---------- */
let find = "", shown = "all", often = "";
const SEARCH = icon("M13.5 13.5l4 4M15 9a6 6 0 1 1-12 0 6 6 0 0 1 12 0"), FUNNEL = icon("M3 5h14M5.5 10h9M8 15h4"), SORT = icon("M6.5 16V4M3.5 7l3-3 3 3M13.5 4v12M10.5 13l3 3 3-3");
const GRIP = '<svg class="dots" viewBox="0 0 20 20"><path d="M7.5 4.5v.01M12.5 4.5v.01M7.5 10v.01M12.5 10v.01M7.5 15.5v.01M12.5 15.5v.01"/></svg>';
const OFTEN = { "": "Any Cadence", ...Object.fromEntries(Object.values(CADENCE).map(c => [c[0], c[0]])), Project: "Projects" };
const textOf = h => { const g = S.groups.find(x => x.id === h.groupId), p = g && parentOf(g); return [h.name, freq(h), h.about, g && g.name, p && p.name].join(" ").toLowerCase(); };
/* an item is put away with its group */
const putAway = h => h.archived || !groupLive(h, today());
const inShown = { all: h => !putAway(h), month: (h, x) => x.hs.includes(h) || x.out.includes(h.id), ideas: h => isIdea(h), archived: putAway };
const cadCol = h => `<span class="sub">${freq(h).replace("Every ", "")}</span>`;
/* filled once committed. A blue outline is a change still waiting: with a check it goes in, empty it comes out. */
const isIn = (x, h) => !!x.p && h.id in x.p.items;
const markOf = (x, h, on) => on === isIn(x, h) ? (on && finance() && x.p.items[h.id] === 0 ? bx(on).replace('class="bx"', 'class="bx trk"') : bx(on)) : bx(on).replace('class="bx"', `class="bx wait1${on ? " go1" : ""}"`);
const reviewBar = x => `<div class="fl rv"><span>${waitText(x).text}</span><button type="button" class="btn" data-a="unstage">Undo</button><button class="btn p add" type="button" data-a="review">Review</button></div>`;
const hint = t => `<p class="hint">${t}</p>`;
const listed = x => { const words = find.toLowerCase().split(/\s+/).filter(Boolean); return S.habits.filter(h => inShown[shown](h, x) && (!often || freq(h) === often) && words.every(w => textOf(h).includes(w))); };
const howMany = n => { const one = n === 1 ? "" : "s"; return `${n} ${shown === "archived" ? "Archived " : ""}${often === "Project" ? `Project${one}` : shown === "ideas" ? `Idea${one}` : `Item${one}`}`; };
const menuOf = (name, attr, rows, now) => menu === name ? `<span class="menu" role="group">${rows.map(([k, t]) => `<button type="button" ${attr}="${k}"${now === undefined ? "" : ` aria-pressed="${k === now}"`}>${t}</button>`).join("")}</span>` : "";
const itemsHead = () => reordering ? `<div class="mt set srch">${pick("level", "Sort", LEVELS, level)}<button type="button" class="btn p add" data-a="order">Done</button></div>`
  : `<div class="mt set srch"><label class="find">${SEARCH}<input id="find" type="text" inputmode="search" enterkeyhint="search" value="${esc(find)}" placeholder="Search" aria-label="Search items" autocomplete="off"><button type="button" class="ib" data-a="clearfind" aria-label="Clear the search" ${find ? "" : "hidden"}>${X}</button></label>
  <span class="drop"><button type="button" class="rd${often ? " on" : ""}" data-drop="often" aria-haspopup="true" aria-expanded="${menu === "often"}" aria-label="How often: ${OFTEN[often]}">${FUNNEL}</button>${menuOf("often", "data-often", Object.entries(OFTEN), often)}</span>
  <button type="button" class="rd" data-a="order" aria-label="Reorder">${SORT}</button>
  <button type="button" class="btn p add" data-a="newhabit">Add</button></div>`;
const showPick = m => `<div class="mt set sift">${pick("show", "Filter", [["all", "All"], ["month", monthName(m)], ["ideas", "Ideas"], ["archived", "Archived"]], shown)}</div>`;
const grip = x => `<button type="button" class="grip" data-grip="${x.id}" aria-label="Move ${esc(x.name)}. Drag, or use the up and down arrow keys.">${GRIP}</button>`;
/* every group shows while reordering, even an empty one, so anything can be dropped into it. Only the level being sorted has dots. */
let level = "item";
const LEVELS = [["top", "Groups"], ["sub", "Subgroups"], ["item", "Items"]];
const orderList = () => {
  const live = S.habits.filter(h => !h.archived), dots = (x, kind) => kind === level ? grip(x) : "<span></span>";
  const item = h => `<div class="r" data-row="${h.id}" data-kind="item"><span class="nm">${esc(h.name)}</span><span></span>${level === "item" ? cadCol(h) : "<span></span>"}${dots(h, "item")}</div>`, its = g => live.filter(h => h.groupId === g.id);
  const sub = g => `<div class="branch" data-row="${g.id}" data-kind="sub"><div class="sg"><span>${esc(g.name)}</span>${dots(g, "sub")}</div><div class="kids" data-in="${g.id}">${inOrder(its(g)).map(item).join("")}</div></div>`;
  const all = topGroups(), n = level === "item" ? howMany(live.length) : (k => `${k} ${level === "top" ? "Group" : "Subgroup"}${k === 1 ? "" : "s"}`)(level === "top" ? all.length : groups().length - all.length);
  return `${hint("Drag the dots to move anything.")}<div class="tb ideas items moving at-${level}"><div class="r cols"><span id="where">${n}</span><span></span><span>${level === "item" ? "Cadence" : ""}</span><span></span></div>${all.map(g => `<div class="tree" data-row="${g.id}" data-kind="top"><div class="g"><span>${esc(g.name)}</span>${dots(g, "top")}</div><div class="kids" data-in="${g.id}">${[...its(g).map(h => [h.order, item(h)]), ...subsOf(g).filter(x => !x.archived).map(x => [x.order, sub(x)])].sort((a, b) => a[0] - b[0]).map(x => x[1]).join("")}</div></div>`).join("")}</div>`;
};
const waitsOn = h => { const y = beforeOf(h); return y && isIdea(h) && !y.archived && !complete(y, today()) ? `<small>After ${esc(y.name)}</small>` : ""; };
const itemsList = x => {
  if (reordering) return orderList();
  const can = planOpen(x.m), hs = listed(x), name = monthName(x.m), col = `<div class="r cols"><span>${howMany(hs.length)}</span><span>${shown === "archived" ? "" : "Since"}</span><span>Cadence</span><span>${shown === "archived" ? "" : fmt(x.m + "-01", { month: "short" })}</span></div>`;
  /* a group without items still has to be found, to edit, delete, or restore it */
  const bare = g => !find && !often && (shown === "all" ? !g.archived && emptyGroup(g) : shown === "archived" && !!g.archived);
  if (!hs.length && !S.groups.some(bare)) return `${hint(" ")}<div class="tb ideas items">${col}</div><div class="none"><b>${find || often ? "No Matches" : shown === "month" ? `Nothing in ${name}` : `No ${shown === "ideas" ? "Ideas" : "Archived Items"}`}</b><p>${find || often ? "Try a shorter search or a different filter." : shown === "archived" ? "Items you archive are kept here." : shown === "month" ? "Items you put in this month show here." : "Tap Add to save a habit or project."}</p></div>`;
  const row = h => { const on = x.hs.includes(h), at = openSpan(h);
    return `<div class="r"><button type="button" class="nm" data-edit="${h.id}">${esc(h.name)}${waitsOn(h)}</button><span class="sub">${at && shown !== "archived" ? short(at.from) : ""}</span>${cadCol(h)}${shown === "archived" ? `<button class="lk" type="button" data-unarch="${h.id}" data-kind="habit">Restore</button>` : can ? on || plannable(h, x.m) ? `<button type="button" class="mk" data-stage="${h.id}" aria-pressed="${on}" aria-label="${esc(h.name)} in ${name}">${markOf(x, h, on)}</button>` : "<span></span>" : on ? `<span class="mk" aria-pressed="true">${bx(true)}</span>` : "<span></span>"}</div>`; };
  return `${hint(`Tap a name to edit${!can || shown === "archived" ? "" : (x.how === "locked" || x.free) && finance() ? ". New items are only tracked" : x.how === "fix" ? ". Items you add now can earn" : " or a circle to plan"}.`)}<div class="tb ideas items${can ? "" : " shut"}">${col}${trees(hs, row, undefined, bare).replace(/data-g="/g, 'data-gedit="')}</div>`;
};
/* ---------- drag to reorder ---------- */
/* the order is read back from the page: the names in one list, with the moved one where its space is */
const keepOrder = (kind, id, list) => {
  const x = (kind === "item" ? S.habits : S.groups).find(o => o.id === id), into = list.dataset.in; if (kind === "item") x.groupId = into; else if (kind === "sub") x.parent = into;
  [...list.children].filter(e => !e.classList.contains("lift")).map(e => e.classList.contains("slot") ? id : e.dataset.row).filter(Boolean).forEach((k, i) => { (S.habits.find(h => h.id === k) || S.groups.find(g => g.id === k)).order = i; });
  save();
};
/* every place it could go, from top to bottom: a list, the row it would follow, and how far down that is */
const stops = kind => {
  const host = $(".moving"), base = e => e.getBoundingClientRect().bottom, kids = l => [...l.children].filter(e => e.dataset.row && !e.classList.contains("lift")), out = [];
  if (kind === "top") return [{ list: host, ref: null, y: base(host.querySelector(".cols")) }, ...kids(host).map(e => ({ list: host, ref: e, y: base(e) }))];
  const walk = (box, head) => {
    const list = box.querySelector(":scope>.kids"); out.push({ list, ref: null, y: base(head) });
    kids(list).forEach(e => {
      const inside = kind === "item" && e.dataset.kind === "sub"; if (inside) { walk(e, e.firstElementChild); out[out.length - 1].lean = -9; }
      out.push({ list, ref: e, y: base(e), lean: inside ? 9 : 0 }); /* the end of a subgroup and the place just after it share a spot, so each gets half */
    });
  };
  kids(host).forEach(t => walk(t, t.firstElementChild)); return out;
};
const putSlot = (slot, { list, ref }) => { if (ref) ref.after(slot); else if (list.dataset.in) list.prepend(slot); else list.querySelector(".cols").after(slot); };
/* the tree's lines follow what is on screen, not the row in hand */
const drawLines = () => document.querySelectorAll(".moving .kids").forEach(l => { const on = [...l.children].filter(e => !e.classList.contains("lift")); on.forEach((e, i) => { e.classList.toggle("a1", !i); e.classList.toggle("z1", i === on.length - 1); }); });
let drag = null;
const topOf = el => el.getBoundingClientRect().top;
const dragStart = (e, b) => {
  const row = b.closest("[data-row]"), kind = row.dataset.kind, id = row.dataset.row, head = kind === "item" ? row : row.firstElementChild, ghost = document.createElement("div"), slot = document.createElement("div"), h = S.habits.find(o => o.id === id);
  ghost.className = `ghost g-${kind}`; ghost.innerHTML = `<span>${head.querySelector("span").textContent}</span><small>${h ? cadCol(h) : ""}</small>${GRIP}`; slot.className = `slot g-${kind}`; slot.style.height = `${row.offsetHeight}px`; document.body.append(ghost);
  drag = { id, kind, row, ghost, slot, y: e.clientY, from: e.clientY, off: e.clientY - topOf(head), gap: topOf(head) - topOf(row), moved: false, says: $("#where").innerHTML }; row.before(slot); row.classList.add("lift"); document.documentElement.classList.add("dragging");
  b.setPointerCapture(e.pointerId); dragMove(); requestAnimationFrame(dragScroll);
};
const dragMove = () => {
  const { kind, y, off, gap, ghost, slot } = drag, top = y - off - gap; ghost.style.top = `${y - off}px`; drag.moved = drag.moved || Math.abs(y - drag.from) > 9;
  if (drag.moved) {
    /* measured as if the space were closed, so opening it never changes the answer */
    const open = topOf(slot), high = slot.offsetHeight, flat = v => v > open + 1 ? v - high : v;
    const to = stops(kind).map(p => ({ ...p, d: Math.abs(flat(p.y) + (p.lean || 0) - top) })).reduce((a, b) => b.d < a.d ? b : a); if (to.ref !== slot.previousElementSibling || to.list !== slot.parentNode) putSlot(slot, to);
  }
  drawLines();
  const box = slot.getBoundingClientRect(), step = kind === "top" ? 0 : 11, g = S.groups.find(o => o.id === slot.parentNode.dataset.in); ghost.style.left = `${box.left + step}px`; ghost.style.width = `${box.width - step}px`;
  if (g) $("#where").textContent = `In ${groupLabel(g)}`;
};
const dragScroll = () => {
  if (!drag) return;
  const low = innerHeight - 56 - 50, high = 200, by = drag.y < high ? (drag.y - high) / 7 : drag.y > low ? (drag.y - low) / 5 : 0;
  if (by && drag.moved) { window.scrollBy(0, Math.max(-14, Math.min(14, by))); dragMove(); }
  requestAnimationFrame(dragScroll);
};
const dragEnd = ok => {
  const { id, kind, slot, ghost, y, off, moved } = drag; drag = null; ghost.remove(); document.documentElement.classList.remove("dragging");
  if (ok && moved) keepOrder(kind, id, slot.parentNode);
  const was = topOf(slot); render(); const row = $(`[data-row="${id}"]`); if (ok && moved) { window.scrollBy(0, topOf(row) - was); (kind === "item" ? row : row.firstElementChild).classList.add("set-down"); }
};
document.addEventListener("pointerdown", e => { const b = e.target.closest(".grip"); if (!b || drag || e.button) return; e.preventDefault(); dragStart(e, b); });
document.addEventListener("pointermove", e => { if (drag) { drag.y = e.clientY; dragMove(); } });
document.addEventListener("pointerup", () => { if (drag) dragEnd(true); });
document.addEventListener("pointercancel", () => { if (drag) dragEnd(false); });
document.addEventListener("keydown", e => {
  const b = e.target.closest && e.target.closest(".grip"); if (!b || drag || !["ArrowUp", "ArrowDown"].includes(e.key)) return; e.preventDefault();
  const row = b.closest("[data-row]"), { row: id, kind } = row.dataset, back = row.previousElementSibling, prev = back && back.dataset.row ? back : null; row.classList.add("lift");
  const all = stops(kind), to = all[all.findIndex(p => p.list === row.parentNode && p.ref === prev) + (e.key === "ArrowUp" ? -1 : 1)], slot = document.createElement("div"); slot.className = "slot";
  if (to) { putSlot(slot, to); keepOrder(kind, id, to.list); } render(); $(`[data-grip="${id}"]`).scrollIntoView({ block: "nearest" });
});
const planList = x => {
  if (planView === "ideas") return itemsList(x);
  const can = planOpen(x.m), name = monthName(x.m), i = h => x.hs.indexOf(h), pay = finance();
  const row = h => { const parts = x.parts[i(h)], amount = x.amounts[i(h)], off = can && x.how !== "locked" && (!x.free || x.free.includes(h.id)) ? "" : "disabled", label = esc(h.name);
    return `<div class="r">${planName(h)}${pay ? `${CHOICES.map(w => `<button type="button" class="wt" data-wt="${h.id}" data-v="${w}" ${off} aria-pressed="${parts !== null && weightIn(parts) === w}" aria-label="${label}, weight ${w}"></button>`).join("")}${parts === 0 ? "<i></i>" : `<button type="button" class="wt bo" data-wt="${h.id}" data-v="boost" ${off} aria-pressed="${!!parts && isBoosted(parts)}" aria-label="Boost ${label}"></button>`}<span class="amt" data-amt="${h.id}">${parts !== 0 && (x.amount || !can) ? money(amount) : ""}</span>` : ""}</div>`; };
  const side = hs => pay && (x.amount || !can) ? `<span class="m n">${money(hs.reduce((t, h) => t + x.amounts[i(h)], 0))}</span>` : "";
  return `${hint(can ? x.free ? `Choose the new ${x.free.length > 1 ? "projects' weights" : "project's weight"}, then commit.` : x.how === "fix" ? `Fixing ${name}. Add or remove in <button type="button" data-pick="plan" data-v="ideas">All Items</button>.` : `${x.how === "locked" && pay ? "Weights are locked. Add or remove in" : "Add or remove items in"} <button type="button" data-pick="plan" data-v="ideas">All Items</button>.` : `${name} is ${paidOn(x.m) ? "paid" : "over"}, so it can't change.`)}${x.hs.length ? `<div class="tb ${pay ? "weights" : "plain"}${can && x.how !== "locked" ? "" : " shut"}" style="--aw:${fitAmounts(x.amounts)}px"><div class="r cols">${pay ? `<span>${x.hs.length} ${x.hs.length === 1 ? "Item" : "Items"}</span>${CHOICES.map(w => `<i>${w}×</i>`).join("")}<i class="bo">Boost</i><span>${can ? "Up To" : "Earned"}</span>` : `<span>${x.hs.length} ${x.hs.length === 1 ? "Item" : "Items"}</span>`}</div>${trees(x.hs, row, side)}</div>`
    : `<div class="none"><b>Nothing in ${name}${can ? " Yet" : ""}</b>${can ? `<p>Choose from All Items, or add something new.</p>${NEW_BTN}` : ""}</div>`}
  ${x.out.length ? `<div class="tb ideas wait"><div class="r cols"><span>${x.out.length} to Remove<em>Tap a circle to keep ${x.out.length === 1 ? "it" : "them"}.</em></span><span>${name.slice(0, 3)}</span></div>${trees(S.habits.filter(h => x.out.includes(h.id)), h => ideaRow(x)(h).replace('class="bx"', `class="bx${isIn(x, h) ? " wait1" : ""}"`))}</div>` : ""}
  ${(x.gone || []).length ? `<div class="tb gone"><div class="r cols"><span>${x.gone.length} Removed</span><span>${pay ? "Earned" : ""}</span></div>${trees(x.gone, h => `<div class="r">${planName(h)}<span class="amt">${pay ? money(upTo(h, x.m)) : ""}</span></div>`)}</div>` : ""}
  ${x.waiting.length ? `<div class="tb ideas wait"><div class="r cols"><span>Not in This Plan</span><span>In ${name}</span></div>${trees(x.waiting, ideaRow(x))}</div>` : ""}
  ${pay && can && !x.amount ? `<p class="tip">Not using money? <button class="lk" type="button" data-pick="finance" data-v="off">Turn Off Finance Mode</button></p>` : ""}`;
};
const longDay = k => fmt(k, { month: "long", day: "numeric" }), nextName = m => monthName(add(m + "-28", 7).slice(0, 7));
/* why an item is waiting: it will earn, it will only be tracked, or it is coming back */
const waitLabel = (x, h) => !((S.drafts || {})[x.m] || {}).add?.includes(h.id) ? "" : x.how !== "locked" || !finance() ? "New" : h.id in (x.p.gone || {}) ? "Back" : "Track Only";
const waitText = x => { const n = { New: 0, "Track Only": 0, Back: 0 }; x.hs.forEach(h => { const t = waitLabel(x, h); if (t) n[t]++; }); return { n, text: [n.New && `${n.New} to Add`, n.Back && `${n.Back} to Add Back`, n["Track Only"] && `${n["Track Only"]} to Track`, x.out.length && `${x.out.length} to Remove`].filter(Boolean).join(", ") }; };
/* what a commit would change, or when the month was settled */
const planFoot = x => {
  const { m, p, how } = x, name = monthName(m), pay = finance(), line = t => `<p>${t}</p>`, tip = (...t) => { const a = t.filter(Boolean); return a.length ? `<p class="tip">${a.map(t => `<span>${t}</span>`).join(" ")}</p>` : ""; };
  if (how === "over") { const paid = (S.paid || {})[m]; return paid ? line(`Paid on ${longDay(paid.on)}`) : !p ? line(`You didn't commit to ${name}`) : pay && owed(m) ? line("Not paid yet") : ""; }
  const last = how === "new" ? (isLate(m) ? today() : m + GRACE) : lastFree(m), open = pay ? last === today() ? "You can change anything until midnight." : `You can change anything through ${longDay(last)}.` : "";
  const moved = how !== "new" && (changed(x) || x.out.length), settled_ = p && (p.fixed ? `Fixed on ${longDay(p.fixed)}` : `Committed on ${longDay(p.on)}`);
  if (how === "free" && !moved) return `${line(settled_)}${tip(open)}`;
  if (how === "locked" && !moved) return `${line(settled_)}${pay && !p.fixed ? `${tip("Tracking something new doesn't use your fix.")}<button class="btn" type="button" data-a="fix">Fix This Plan</button>` : ""}`;
  if (!x.hs.length && how === "new") return "";
  const { n, text } = waitText(x), count = `<div class="fl"><span>${x.hs.length} ${x.hs.length === 1 ? "Item" : "Items"}${text ? `, ${text}` : ""}</span></div>`, two = (a, no, yes) => `<div class="two1"><button type="button" class="btn" data-a="discard">${no}</button>${yes ? `<button class="btn p" type="button" data-a="commit">${yes}</button>` : ""}</div>`;
  if (how === "new" && today() < opensOn(m)) return `${count}${tip(`You can commit to ${name} starting ${longDay(opensOn(m))}.`)}`;
  const was = pay && m <= thisMonth() && p && p.amount ? cents(earnedIn(m)) : 0, will = pay && m <= thisMonth() && x.amount ? trial(m) : 0, sure = pay && "Ensure all weights and values are set before committing.";
  if (how === "locked") return `${pay && x.out.length ? line(`Earned so far: ${money(was)}. This won't change.`) : ""}${pay ? tip(n["Track Only"] && `New items can earn starting in ${nextName(m)}.`, n["Track Only"] && !p.fixed && "This doesn't use your plan fix.") : ""}${count}${two(0, "Undo Changes", "Commit Changes")}`;
  if (how === "fix") return `${moved ? line(was === will ? `Earned so far: ${money(was)}. This won't change.` : `Earned so far: ${money(was)} becomes ${money(will)}`) : ""}${tip(x.free ? "This doesn't use your plan fix." : moved ? `This is your one fix for ${name}.` : "Change anything, then commit the fix.")}${moved ? count : ""}${x.free ? two(0, "Undo Changes", "Commit Changes") : two(0, "Cancel Fix", moved && "Commit Fix")}`;
  const money_ = was === will ? "" : p && p.amount ? `Earned so far: ${money(was)} becomes ${money(will)}` : isLate(m) ? `Already done this week and month: ${money(will)}` : `Done so far earns ${money(will)}`;
  return `${money_ ? line(money_) : ""}${tip(sure, open)}${count}${p && p.amount ? two(0, "Undo Changes", "Commit Changes") : `<button class="btn p" type="button" data-a="commit">Commit to ${name}</button>`}`;
};
const planData = () => planOpen(planMonth) ? draftOf(planMonth) : pastOf(planMonth);
/* a label at the left and its value at the right, as tall as a bar in Punch Card */
const set = (label, note, value) => `<div class="mt set"><span class="nm">${label}${note ? `<small>${note}</small>` : ""}</span>${value}</div>`;
const planningTab = () => {
  const now = thisMonth(), first = firstDay().slice(0, 7), last = nextMonth(); if (!planMonth || planMonth < first || planMonth > last) planMonth = now;
  const m = planMonth, x = planData(), open = planOpen(m), can = open && x.how !== "locked" && !x.free, late = open && finance() && x.how === "new" && isLate(m), d = (S.drafts || {})[m] || {}, left = daysLeftIn(m), days = daysIn(m + "-01"), got = open ? 0 : cents(earnedIn(m));
  return `${arrows("data-mo", ["Month before", m > first], ["Month after", m < last], `<button type="button" class="d" data-a="months" aria-label="${fmt(m + "-01", { month: "long", year: "numeric" })}. Choose a month"><b>${fmt(m + "-01", { month: "long", year: "numeric" })}</b>${DOWN}</button>`, `<button type="button" class="back${m > now ? " flip" : ""}" data-pm="${now}" aria-label="Back to this month" ${m === now ? "disabled" : ""}>${TO_NOW}</button>`)}
  ${pick("plan", "Show", [["month", "Commitment"], ["ideas", "All Items"]], planView)}
  ${planView === "ideas" ? `${showPick(m)}${itemsHead()}` : `${finance() ? set(open ? `Total for ${monthName(m)}` : `Earned in ${monthName(m)}`, late && d.amount === undefined && x.amount ? `Suggested for the ${left === 1 ? "day" : `${left} days`} left` : "", can ? field("total", x.amount ? money(x.amount) : "", `Total for ${monthName(m)}`, `inputmode="decimal" placeholder="$0.00"`) : open ? `<span>${money(x.amount)}</span>` : `<span>${money(got)}${x.amount ? ` <span class="m">of ${money(x.amount)}</span>` : ""}</span>`) : ""}
  ${set("Misses Allowed", "", `<span class="misses">${Object.keys(MISSES).map(k => { const text = `<span>${x.misses[k]} ${CADENCE[k][0]}</span>`; return can ? `<span class="drop"><button class="ed" type="button" data-drop="${k}" aria-haspopup="true" aria-expanded="${menu === k}" aria-label="Misses allowed, ${k} habits: ${x.misses[k]}">${text}${PENCIL}</button>${menu === k ? `<span class="menu" role="group" aria-label="Misses allowed, ${k} habits">${Array.from({ length: MISSES[k] + 1 }, (_, n) => `<button type="button" data-miss="${n}" aria-pressed="${n === x.misses[k]}">${n}</button>`).join("")}</span>` : ""}</span>` : text; }).join("")}</span>`)}`}
  <div id="plist">${planList(x)}</div>`;
};
/* while the total is being typed, everything around the field follows it */
const paintPlan = () => { const x = planData(); $("#plist").innerHTML = planList(x); paintFoot(x); };
/* All Items asks for a commit only when something was put in or taken out */
const waiting = () => { const d = (S.drafts || {})[planMonth] || {}; return !!((d.add || []).length || (d.out || []).length); };
const paintFoot = x => { const foot = $("#pfoot"), html = onForm() ? onPage.id ? "" : `<button class="btn p" type="button" data-a="additem">Add</button>` : tab === "today" ? noPlan() : tab === "month" && planView === "ideas" ? (!reordering && planOpen(planMonth) && waiting() ? reviewBar(x || planData()) : "") : tab === "month" ? planFoot(x || planData()) : ""; foot.innerHTML = html; foot.hidden = !html; document.body.style.setProperty("--foot", `${html ? foot.offsetHeight : 0}px`); };

/* ---------- Dashboard and Settings ---------- */
const row = (label, action, note = "") => `<button class="lnk" type="button" data-a="${action}"><span>${label}</span><span class="m">${note}</span>${RIGHT}</button>`;
/* ---------- Dashboard: one view for each question ---------- */
const DASH = { month: "Progress", trends: "Trends", payouts: "Payouts" };
let dash = "month", only = "all", dashMonth = null, allTime = false, unit = "percent", dashItem = null, dashAt = 0;
const percent = x => x.of ? `${Math.round(x.n / x.of * 100)}%` : "";
const outOf = x => `${x.n.toLocaleString("en-US")} of ${x.of.toLocaleString("en-US")}`;
const sumUp = list => list.reduce((t, x) => ({ n: t.n + x.n, of: t.of + x.of }), { n: 0, of: 0 });
/* how often a habit was done in month m, out of the times that have come up by day k. What is still open counts only once it is done. */
const doneBy = (h, k, m = k.slice(0, 7)) => {
  const out = { n: 0, of: 0 }, open = k === today(), to = closing(k), add1 = (hit, over, live) => { if (hit) { out.n++; out.of++; } else if (over && live) out.of++; }, live = d => activeOn(h, d) && liveOn(h, d) && groupLive(h, d);
  if (cadence(h, m) === "daily") for (let d = m + "-01"; d <= k; d = add(d, 1)) add1(done(d, h.id), d < k || !open, live(d));
  else periodsIn(h, m).forEach(s => {
    const n = LENGTH[cadence(h, m)], e = n ? add(s, n - 1) : `${m}-${daysIn(m + "-01")}`; let hit = false;
    for (let d = s; d <= e && d <= to && d <= today(); d = add(d, 1)) hit = hit || done(d, h.id);
    add1(hit, e < to || (e === to && !open), live(e));
  });
  return out;
};
const habitsIn = m => S.habits.filter(h => !isOkr(h) && !onlyTracked(h, m));
/* every daily habit on every day of the month, those still to come included */
const dailyStats = k => { const m = k.slice(0, 7); let n = 0, of = 0; for (let d = m + "-01"; d.slice(0, 7) === m; d = add(d, 1)) habitsOn(d).filter(isDue(d)).forEach(h => { of++; if (d <= k && done(d, h.id)) n++; }); return { n, of }; };

/* what the plan can still pay this month: every chance that is left, taken */
const stillOpen = m => {
  const items = (planOf(m) || {}).items || {}, t = today();
  return cents(S.habits.filter(h => h.id in items && (goalOn(h, m + "-01") || {}).amount).reduce((a, h) => {
    const left = chances(h, m), tasks = isOkr(h) ? payTasks(h, m) : [];
    if (isOkr(h)) return a + (tasks.length ? tasksPay(h, m, tasks.filter(x => taskDone(x, t)).length + left) : left ? upTo(h, m) : projectTo(h, t)) - projectTo(h, t);
    const n = monthCount(h, t); return a + bonusTo(h, m + "-01", n + left) - bonusTo(h, m + "-01", n);
  }, 0));
};
const barOf = x => `<span class="bar"><i style="width:${x.of ? x.n / x.of * 100 : 0}%"></i></span>`;
/* each bar is also the way to its items: tap one and the list below shows only those */
const unitSwitch = () => `<div class="unit" role="group" aria-label="Show">${[["percent", "%", "Percent"], ["money", "$", "Earned"]].map(([v, t, l]) => `<button type="button" data-unit="${v}" aria-pressed="${v === unit}" aria-label="${l}"><span>${t}</span></button>`).join("")}</div>`;
const monthView = (m, k) => {
  const x = monthStats(k), daily = dailyStats(k), kept = keptStats(k), proj = projectStats(k), share = (a, b) => b ? a / b : 0, cash = hasMoney() && x.pool, sum = sumUp([daily, kept, proj]);
  const bars = { all: cash ? meter("month", money(x.got), `of ${money(x.pool)}`, "Earned", share(x.got, x.pool)) : meter("", sum.n, `of ${sum.of}`, "Done", share(sum.n, sum.of)),
    daily: daily.of && meter("count", daily.n, `of ${daily.of}`, "Daily", share(daily.n, daily.of)),
    weekly: kept.of && meter("kept", kept.n, `of ${kept.of}`, "Weekly", share(kept.n, kept.of), segments(kept.n, kept.of)),
    projects: proj.of && meter("projects", proj.n, `of ${proj.of}`, "Projects", share(proj.n, proj.of), segments(proj.n, proj.of)) };
  const on = bars[only] ? only : "all", live = h => activeOn(h, k) && liveOn(h, k) && groupLive(h, k), before = add(m + "-01", -1), kindOf = h => isOkr(h) ? "projects" : cadence(h, m) === "daily" ? "daily" : "weekly";
  const list = S.habits.filter(h => on === "all" || kindOf(h) === on).filter(h => !isOkr(h) || (live(h) && !complete(h, before))).map(h => ({ h, x: isOkr(h) ? taskCount(h, k) : doneBy(h, k) })).filter(({ h, x }) => x.of || live(h));
  const rate = ({ x }) => x.n / x.of, dollars = cash && unit === "money", pays = new Map(cash ? S.habits.map(h => [h, monthStats(k, [h])]) : []);
  /* always highest percent first, so a row stays put when the last column switches */
  list.sort((a, b) => !a.x.of - !b.x.of || (a.x.of ? rate(b) - rate(a) || b.x.of - a.x.of : 0));
  const value = ({ h, x }) => dollars ? pays.get(h).pool ? `<b>${money(pays.get(h).got)}</b>` : "<span>Tracked</span>" : x.of ? `<b>${percent(x)}</b>` : "<span></span>";
  /* sized to the longest name on any list, so the bars start at one place whichever is shown */
  const nw = Math.ceil(Math.max(...S.habits.filter(h => !h.archived).map(h => nameWidth(h.name)), 90)) + 1, wide = `--nw:${nw}px;--vw:${Math.max(58, fitAmounts([...pays.values()].map(p => p.got)))}px`;
  return `${Object.entries(bars).filter(b => b[1]).map(([v, bar]) => bar.replace(/^<div/, `<button type="button" data-only="${v}" aria-pressed="${v === on}"`).replace(/<\/div>$/, "</button>")).join("")}
  ${list.length ? `<p class="hint">Tap a bar or an item to see more.</p>
  <div class="tb by list${cash ? " duo" : ""}${nw > 140 ? " long" : ""}" style="${wide}"><div class="r cols"><span>${list.length} ${list.length === 1 ? "Item" : "Items"}</span><span>Done</span>${cash ? unitSwitch() : "<span></span>"}</div>${list.map(({ h, x }) => `<div class="r"><button type="button" class="nm" data-h="${h.id}">${esc(h.name)}</button>${barOf(x)}<span class="m">${x.of ? outOf(x) : "None"}</span>${value({ h, x })}</div>`).join("")}</div>` : `<p class="hint">Nothing was active this month.</p>`}`;
};

/* The flame beside the bell: how long the streak is, and in By Day's shades, how much of today is done. Its outline is one shade past its fill, so the fill still reads. Any check-off today turns it blue, because any check-off keeps the streak. */
const paintFlame = () => {
  const b = $("#flame"), n = streak(), on = (S.log[today()] || []).length > 0, share = dayShare(dayStats(today()));
  b.hidden = !!PAGES[tab] || !!shownItem() || !(S.habits.length || loggedDays().length);
  b.classList.toggle("lit", on); b.style.setProperty("--fill", on ? lvl(Math.max(share, .01)) : "none"); b.style.setProperty("--line", lvl(Math.max(share, .01) + 1 / 3)); b.querySelector("span").textContent = n.toLocaleString("en-US");
  b.setAttribute("aria-label", `${n} day streak. ${on ? "Today counts" : "Nothing is checked off today"}. See your streak`);
};
const days = n => `${n.toLocaleString("en-US")} ${n === 1 ? "day" : "days"}`;
/* the seven days up to one, in By Day's shades */
const lastWeek = to => `<div class="wk7">${Array.from({ length: 7 }, (_, i) => add(to, i - 6)).map(k => { const d = dayStats(k); return `<div${k === to ? ' class="now"' : ""}><i style="background:${lvl(dayShare(d))}" role="img" aria-label="${d.n} of ${d.of} daily habits"></i>${k === today() ? "Today" : fmt(k, { weekday: "short" })}</div>`; }).join("")}</div>`;
/* One popover for the streak and for every goal. A tap on the flame opens it, and so does reaching a goal. Only the title and the note change. */
const streakBox = (title, note) => {
  const n = streak(), best = bestStreak(), s = dayStats(today());
  onYes = null; dialog.className = "cheer";
  dialog.innerHTML = `<div class="stk"><h2>${title || `${n.toLocaleString("en-US")} Day Streak`}</h2><p class="tip">${note}</p>${lastWeek(today())}${kv([s.of && ["Daily Habits Today", outOf(s)], ["Best Streak", !best ? "None yet" : n >= best ? "You're on it" : days(best)]])}<div class="btns"><button class="btn" type="button" data-a="trends">See Trends</button><button class="btn p" type="button" data-a="no">Close</button></div></div>`;
  if (!dialog.open) dialog.showModal();
};
const allDone = (s, when = "") => `${s.of === 1 ? "Your daily habit is" : `All ${s.of} daily habits are`} done${when}.`;
const streakSheet = () => { const s = dayStats(today()); streakBox("", s.of && s.n === s.of ? allDone(s) : (S.log[today()] || []).length ? "Today counts because you checked off an item." : "Today counts once you check off an item."); };
const celebrate = goals => {
  if (!cheers()) return false;
  const month = fmt(day, { month: "long" }), GOALS = {
    month: ["Full Amount Earned", `You earned all ${money(monthStats(day).pool)} for ${month}.`],
    projects: ["Projects Complete", "Every active project is finished."],
    kept: [`${month} Complete`, `Every weekly and monthly habit is done for ${month}.`],
    count: ["", allDone(dayStats(day), day === today() ? "" : ` for ${fmt(day, { weekday: "long" })}`)]
  };
  const seen = cheered(), mark = g => `${g}:${g === "count" ? day : day.slice(0, 7)}`, hit = Object.keys(GOALS).filter(g => goals.includes(g) && !seen.includes(mark(g))); if (!hit.length) return false;
  pref("cheered", [...seen, ...hit.map(mark)].slice(-100).join(" "));
  const [title, note] = GOALS[hit[0]]; streakBox(title, `${S.me ? `Nice work, ${esc(S.me)}. ` : ""}${note}`);
  return true;
};
/* the day and month pickers open in the middle too. They are both the same height, so going between them moves nothing. */
const pickBox = html => { dialog.className = "pickbox"; dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
dialog.addEventListener("click", e => { if (e.target === dialog && dialog.className === "pickbox") close(); });
dialog.addEventListener("cancel", () => { if (dialog.className === "pickbox") open = null; });
/* what came due in a week, and how much of it was done. Something due less often counts in the week it is done, or the week its time runs out. */
const weekDone = s => {
  const out = { n: 0, of: 0 }, t = today();
  for (let i = 0; i < 7; i++) { const k = add(s, i); if (k > t) break;
    habitsOn(k).filter(h => !isOkr(h) && !onlyTracked(h, k.slice(0, 7))).forEach(h => {
      if (cadence(h, k) === "daily") { if (done(k, h.id)) { out.n++; out.of++; } else if (k < t) out.of++; return; }
      if (counts(h, k)) { out.n++; out.of++; } else if (k < t && period(h, add(k, 1)) !== period(h, k) && !donePeriod(h, k)) out.of++;
    }); }
  return out;
};
/* Each chart's corner is one short phrase. It answers the chart's question until something is tapped, then it describes that. */
/* By Day: how often is anything checked off? Today joins in once it counts. */
const activeDays = weeks => {
  const t = today(), from = [firstDay(), add(weekStart(t), -7 * (weeks - 1))].sort()[1], n = loggedDays().filter(k => k >= from).length, of = dayNumber(t) - dayNumber(from) + ((S.log[t] || []).length ? 1 : 0);
  return of ? `Active ${outOf({ n, of })} ${of === 1 ? "day" : "days"}` : "";
};
/* By Week: is it going up or down? The last 4 finished weeks beside the 4 before them, because one week swings too much. */
const lately = list => {
  const ended = list.slice(0, -1).filter(x => x.of), now = ended.slice(-4), before = ended.slice(-8, -4), a = percent(sumUp(now)), b = percent(sumUp(before));
  if (now.length < 4) { const all = sumUp(list); return all.of ? `${percent(all)} done so far` : ""; }
  return before.length < 4 ? `${a} done in 4 weeks` : a === b ? `Steady at ${a} for 4 weeks` : `${parseInt(a, 10) > parseInt(b, 10) ? "Up" : "Down"} from ${b} to ${a} in 4 weeks`;
};
const rateLine = (months, weeks) => {
  const from = add(weekStart(today()), -7 * (weeks - 1)), list = Array.from({ length: weeks }, (_, i) => weekDone(add(from, i * 7))), said = x => x.of ? `${percent(x)}, ${outOf(x)}` : "Nothing due", all = lately(list), y = x => 100 - x.n / x.of * 100;
  const path = list.map((x, i) => x.of ? `${i * 18 + 7.5} ${y(x)}` : "").filter(Boolean).map((p, i) => `${i ? "L" : "M"}${p}`).join("");
  const points = list.map((x, i) => { const k = add(from, i * 7), dates = `${short(k)} to ${short(add(k, 6))}`, label = `${dates}: ${said(x)}`; return `<button type="button" tabindex="-1" data-week="${x.of ? `${percent(x)} done` : "Nothing due"} ${dates}" class="${i === weeks - 1 ? "now" : ""}" style="--y:${x.of ? y(x) : 100}%" title="${label}" aria-label="${label}"></button>`; }).join("");
  return `<div class="stick"><div class="sh"><h2>By Week</h2><span class="total" data-all="${all}">${all}</span></div></div>
  <div class="axis" aria-hidden="true"><span>100%</span><span>0%</span></div><div class="ln rate"><div class="lnm">${months}</div><svg viewBox="0 0 ${(weeks + roomFor()) * 18 - 3} 100" preserveAspectRatio="none" aria-hidden="true"><path d="${path}"/></svg><div class="lnw">${points}</div></div>${monthBars(weeks)}`;
};
/* Months are spaced evenly, one twelfth of a year apart, and start from where this month does. Real months differ by a day or two, so each pair of bars stays under its own month.
   MONTH and PAIR are in weeks: from one month to the next, and from a month's start to the end of its bars. */
const startOf = h => [h.created, ...Object.keys(S.log).filter(k => done(k, h.id))].sort()[0];
const MONTH = 365.25 / 12 / 7, PAIR = 3.85;
const shortBy = () => PAIR - (dayNumber(add(weekStart(today()), 7)) - dayNumber(thisMonth() + "-01")) / 7;
/* weeks left blank on the right while a month is too new to fit its bars. Under about half a week, the months move over instead. */
const roomFor = () => Math.max(0, Math.ceil(shortBy() - .6));
/* an upright bar with its figure above it. The gray behind it is everything there was. */
const upright = (kind, label, full, part) => `<span class="tk ${kind}"><span class="v">${label}</span><i style="height:${full * 120}px"><i style="height:${part * 100}%"></i></i></span>`;
const monthBars = (weeks, h) => {
  const from = add(weekStart(today()), -7 * (weeks - 1)), now = thisMonth(), cash = hasMoney(), all = weeks + roomFor(), list = [];
  const start = (dayNumber(now + "-01") - dayNumber(from)) / 7 - Math.max(0, shortBy() - roomFor());
  for (let m = now, at = start; m >= (h ? startOf(h) : firstDay()).slice(0, 7) && at > -.3; m = add(m + "-01", -1).slice(0, 7), at -= MONTH) {
    const k = m === now ? today() : `${m}-${daysIn(m + "-01")}`, x = sumUp((h ? [h] : habitsIn(m)).map(h => doneBy(h, k)));
    if (x.of) list.unshift({ m, at, x, e: cash ? h ? monthStats(k, [h]) : monthStats(k) : { got: 0, pool: 0 } });
  }
  if (!list.length) return "";
  const most = Math.max(...list.map(r => r.e.pool), 1), name = m => fmt(m + "-01", { month: "short" });
  const reads = ({ m, x, e }) => `${outOf(x)} done in ${name(m)}${e.pool ? ` for ${money(e.got)}` : ""}`, label = ({ m, x, e }) => `${name(m)}: ${outOf(x)}${e.pool ? `, ${money(e.got)}` : ""}`;
  return `<div class="stick"><div class="sh"><h2>By Month</h2><span class="reads">${reads(list.at(-1))}</span></div></div>
  <div class="up months${cash ? " both" : ""}">${list.map((r, i) => `<button type="button" data-bar="${reads(r)}" data-mon="${r.m}" aria-pressed="${i === list.length - 1}" aria-label="${label(r)}" style="left:${r.at / all * 100}%;width:${MONTH / all * 100}%"><span class="two">${upright("", cash ? percent(r.x).slice(0, -1) : percent(r.x), 1, r.x.n / r.x.of)}${cash ? upright("pay", r.e.pool ? Math.round(r.e.got).toLocaleString("en-US") : "", r.e.pool / most, r.e.pool ? r.e.got / r.e.pool : 0) : ""}</span>${cash ? `<span class="two signs"><span>%</span><span>$</span></span>` : ""}<span class="mname">${name(r.m)}</span></button>`).join("")}</div>`;
};
/* a tapped bar turns bold and fills the corner. Nothing, or the same bar again, brings back what the chart opened with. */
const readBar = (b, chart = b.closest(".up")) => {
  const head = chart.previousElementSibling.querySelector(".reads"), all = [...chart.querySelectorAll("button")];
  if (!chart.first) chart.first = { on: all.filter(x => x.getAttribute("aria-pressed") === "true"), text: head.textContent };
  chart.held = b === chart.held ? null : b;
  all.forEach(x => x.setAttribute("aria-pressed", chart.held ? x === b : chart.first.on.includes(x))); head.textContent = chart.held ? b.dataset.bar : chart.first.text;
};
/* a tap anywhere else lets go of whatever a chart is holding */
document.addEventListener("click", e => {
  const b = e.target.closest("[data-week],[data-bar]");
  if ($("[data-week].held") && !(b && b.dataset.week)) readWeek(null);
  document.querySelectorAll(".up").forEach(x => { if (x.held && !x.contains(b)) readBar(null, x); });
}, true);
app.addEventListener("click", () => {}); /* iPhones only send taps on plain text and blank space to something that listens for them */
const trendsView = () => {
  const list = weekdays(), rate = x => x.of ? x.n / x.of : 1, high = Math.max(...list.map(rate)), top = list.filter(x => rate(x) === high), dayOf = i => fmt(add("1970-01-04", i), { weekday: "long" }), all = list.every(x => x.of), most = all && top.length < 3, best = top.map(x => dayOf(list.indexOf(x)));
  return `<div class="sh"><h2>By Day</h2><span class="active">${activeDays(allTime ? allWeeks() : YEAR)}</span></div>${heat(null, false, rateLine, allTime)}
  ${S.habits.some(isDaily) ? `<div class="sh"><h2>By Weekday</h2><span class="reads">${most ? `Best on ${best.map(x => `${x}s`).join(" and ")}` : all ? "No clear best day" : "Fills in after a full week"}</span></div>
  <div class="up days">${list.map((x, i) => { const day3 = dayOf(i).slice(0, 3), said = `${day3}: ${x.of ? outOf(x) : "None due"}`; return `<button type="button" data-bar="${x.of ? `${outOf(x)} done` : "None due"} on ${dayOf(i)}s" aria-pressed="${most && top.includes(x)}" aria-label="${said}"><span class="two">${upright("", x.of ? percent(x) : "", 1, x.of ? x.n / x.of : 0)}</span><span class="mname">${day3}</span></button>`; }).join("")}</div>` : ""}`;
};

/* a month marked as paid can be unlocked for 3 days, in case it was a mistake. After that it never changes. */
const UNDO_PAID = 3;
const undoUntil = m => { const p = (S.paid || {})[m], last = p && add(p.on, UNDO_PAID); return last && today() <= last ? last : ""; };
const unpay = m => { const { was } = S.paid[m], rest = { ...S.paid }; if (was) rest[m] = was; else delete rest[m]; S.paid = rest; save(); };
/* the first check-off can count toward the month before it, so the list starts looking there */
const payMonths = () => { const now = thisMonth(), paid = S.paid || {}, out = []; for (let m = add(earnDays()[0] || today(), -14).slice(0, 7); m <= now; m = add(m + "-28", 7).slice(0, 7)) if (m === now || earnedIn(m) >= 0.005 || paid[m]) out.unshift(m); return out; };
const toPay = () => payMonths().filter(m => m !== thisMonth()).reduce((t, m) => t + owed(m), 0);
/* The newest 12 months show, and older ones open below them. They stay open while months in them are checked off. */
const PAY_ROWS = 12;
let olderOpen = false;
document.addEventListener("toggle", e => { if (e.target.matches(".pays details")) olderOpen = e.target.open; }, true);
const payoutsView = () => {
  const now = thisMonth(), months = payMonths(), paid = S.paid || {}, older = months.slice(PAY_ROWS);
  const state = m => { const left = owed(m), p = paid[m]; return m === now ? stillOpen(m) ? `Up to ${money(stillOpen(m))} more` : "So far" : !p ? payable(m) ? "Ready to pay" : `Ready ${short(add(closesOn(m), 1))}` : left ? `${money(left)} to pay` : undoUntil(m) ? `Locks after ${short(undoUntil(m))}` : `Paid ${short(p.on)}`; };
  const row = m => `<div class="r"><span>${fmt(m + "-01", { month: "short", year: "numeric" })}</span><span class="m">${state(m)}</span><b>${money(earnedIn(m))}</b>${m === now ? "<span></span>" : `<button type="button" class="mk" data-paid="${m}" aria-pressed="${!owed(m)}" aria-label="Paid: ${fmt(m + "-01", { month: "long", year: "numeric" })}">${bx(!owed(m))}</button>`}</div>`;
  return `<p class="hint">Check off a month once you've paid yourself.</p>
  <div class="tb pays"><div class="r cols"><span>${months.length} ${months.length === 1 ? "Month" : "Months"}</span><span></span><span>Earned</span><span>Paid</span></div>${months.slice(0, PAY_ROWS).map(row).join("")}
    ${older.length ? `<details class="info" ${olderOpen || older.some(owed) ? "open" : ""}><summary>${older.length} Earlier ${older.length === 1 ? "Month" : "Months"}${DOWN}</summary>${older.map(row).join("")}</details>` : ""}
    <div class="r sum"><span>Total</span><span></span><b>${money(months.reduce((t, m) => t + earnedIn(m), 0))}</b><span></span></div></div>`;
};

/* ---------- one item, to read and not to change ---------- */
/* each time it came up, oldest first: done, missed, or still open (null) */
const turns = (h, since = "") => {
  const t = today(), from = [[h.created, ...Object.keys(S.log).filter(k => done(k, h.id))].sort()[0], since].sort()[1], out = [], live = d => activeOn(h, d) && liveOn(h, d) && groupLive(h, d);
  for (let m = from.slice(0, 7); m <= t.slice(0, 7); m = add(m + "-28", 7).slice(0, 7)) {
    const n = LENGTH[cadence(h, m)];
    if (cadence(h, m) === "daily") { for (let d = m + "-01"; d.slice(0, 7) === m && d <= t; d = add(d, 1)) if (d >= from && (done(d, h.id) || live(d))) out.push(done(d, h.id) || (d === t ? null : false)); }
    else periodsIn(h, m).filter(s => s <= t && s >= since).forEach(s => { const e = n ? add(s, n - 1) : `${m}-${daysIn(m + "-01")}`; let hit = false; for (let d = s; d <= e && d <= t; d = add(d, 1)) hit = hit || done(d, h.id); if (hit || live(e > t ? t : e)) out.push(hit || (e >= t ? null : false)); });
  }
  return out;
};
const runOf = h => { let now = 0, best = 0; turns(h).forEach(x => { if (x) best = Math.max(best, ++now); else if (x === false) now = 0; }); return [now, best]; };
const UNIT = { daily: "day", weekly: "week", biweekly: "time", monthly: "month" };
/* One view for an item, whichever tab opened it. The top is what that tab is for: a day in Punch Card, a month's plan in Plan, and a month's progress in the Dashboard, which changes nothing. The history below is the same in all three. */
const factRows = rows => `<div class="tb facts">${rows.filter(Boolean).map(([a, b]) => `<div class="r"><span>${a}</span><span>${b}</span></div>`).join("")}</div>`;
/* In Plan: what the item can pay that month, and the button that adds or removes it. */
const planPart = h => {
  const m = planMonth, can = planOpen(m), x = can ? draftOf(m) : pastOf(m), i = x.hs.indexOf(h), amount = can && i >= 0 && finance() ? x.amounts[i] || 0 : 0, n = i < 0 ? 0 : isOkr(h) ? payTasks(h, m).length : fullCount(h, m + "-01", x.misses);
  const act = !can ? "" : i >= 0 ? `<button class="btn" type="button" data-stage="${h.id}">Remove</button>` : plannable(h, m) ? `<button class="btn p" type="button" data-stage="${h.id}">${x.how === "locked" ? "Track" : "Add"}</button>` : "";
  return { act, amount, part: i >= 0 && finance() ? x.parts[i] : undefined, pace: n ? can && x.how !== "locked" ? [amount, n] : paceOf(h, m, n) : null, note: i < 0 ? `This isn't in the plan for ${monthName(m)}.` : "" };
};
/* Notes are optional, so the box is one line until it's used. It sits with the day's buttons, and past notes come last, so a long history never pushes the charts down. */
const noteBox = h => `<div class="jot"><textarea name="note" data-id="${h.id}" rows="1" maxlength="500" placeholder="${editable() ? `Add a note for ${day === today() ? "today" : short(day)}` : "No note for this day"}" aria-label="Note" ${editable() ? "" : "disabled"}>${esc(report(day, h.id).note || "")}</textarea><span id="saved" role="status"></span></div>`;
const pastNotes = (h, writing, upTo) => {
  const past = reportDays(h.id).filter(k => (writing ? k < upTo : k <= upTo) && report(k, h.id).note), old = k => k < add(today(), -330), lines = list => list.map(k => `<div class="r"><span>${fmt(k, { month: "short", day: "numeric", ...(old(k) ? { year: "numeric" } : {}) })}</span><p>${esc(report(k, h.id).note)}</p></div>`).join("");
  return past.length ? `<div class="tb jots${past.some(old) ? " old" : ""}"><div class="r cols"><h2>Notes</h2></div>${lines(past.slice(0, 3))}${past.length > 3 ? `<details class="info"><summary>${past.length - 3} Earlier ${past.length === 4 ? "Note" : "Notes"}${DOWN}</summary>${lines(past.slice(3))}</details>` : ""}</div>` : "";
};
const markRow = h => {
  const okr = isOkr(h), here = done(day, h.id), at = donePeriod(h, day), word = CADENCE[cadence(h)][1], m = day.slice(0, 7);
  const note = !editable() ? paidOn(m) ? paidText(m) : `This day is locked. <button class="lk" type="button" data-a="unlock">Edit this day</button>` : !okr && at && !here ? `This was already done this ${word}, on ${short(at)}.` : !okr && home(h, day) !== m ? `${countsToward(h)}, which has most of this ${word}.` : "";
  return [`<button class="btn${here ? " p" : ""}" type="button" data-check="${h.id}" aria-pressed="${here}" ${editable() ? "" : "disabled"}>${okr ? here ? "Worked on It" : "Mark Worked On" : here ? "Done" : "Mark Done"}</button>`, note];
};
const itemView = (h, from = "progress") => {
  const now = thisMonth(), okr = isOkr(h), id = h.id, first = startOf(h).slice(0, 7), dashed = from === "progress", planning = from === "month"; if (dashed && dashMonth < first) dashMonth = first;
  const m = dashed ? dashMonth : planning ? planMonth : day.slice(0, 7), ahead = m > now, k = from === "today" ? day : m >= now ? today() : `${m}-${daysIn(m + "-01")}`, st = status(h, k), live = st !== "off" || done(day, id);
  const x = okr ? taskCount(h, k) : ahead ? { n: 0, of: timesIn(h, m) } : doneBy(h, k), p = ahead ? { got: 0, pool: 0 } : monthStats(k, [h]), plan = planOf(m), own = planning ? planPart(h) : { part: finance() && plan ? plan.items[id] : undefined, pace: okr ? payTasks(h, m).length ? paceOf(h, m, payTasks(h, m).length) : null : paceOf(h, m, fullCount(h, k)) };
  const pool = own.amount || (planning && planOpen(m) ? 0 : p.pool), cash = finance() && pool, out = planning && own.note, unit = n => `${n} ${UNIT[cadence(h)]}${n === 1 ? "" : "s"}`, [run, best] = okr ? [] : runOf(h);
  const past = okr ? [] : turns(h, add(weekStart(today()), -7 * (YEAR - 1))).filter(t => t !== null), worked = Object.keys(S.log).filter(d => done(d, id)).length, list = okr ? tasksOn(h, k) : [];
  const g = S.groups.find(y => y.id === h.groupId), next = nextOf(id), prev = beforeOf(h), link = y => `<button class="lk" type="button" data-h="${y.id}">${esc(y.name)}</button>`, [check, locked] = from === "today" && live ? markRow(h) : [], note = own.note || locked;
  const head = dashed ? arrows("data-dm", ["Month before", m > first], ["Month after", m < now], monthButton(m), nowButton(m)) : `<div class="day"><b class="d solo">${planning ? fmt(m + "-01", { month: "long", year: "numeric" }) : day === today() ? "Today" : fmt(day, { weekday: "long", month: "long", day: "numeric" })}</b></div>`;
  const table = (title, rows) => `<div class="tb"><div class="r cols"><h2>${title}</h2></div>${rows.filter(Boolean).map(([a, b]) => `<div class="r"><span>${a}</span><span>${b}</span></div>`).join("")}</div>`;
  const setup = [okr ? ["Due", h.due ? dueText(h) : "None"] : ["How Often", h.spans && !h.cadence && st === "off" ? "Not set" : CADENCE[cadence(h)][0]], own.part !== undefined && ["Weight", weightText(own.part)], own.part && cash && own.pace && [okr ? "Each Task" : "Each Time", rate(...own.pace)], g && ["Group", esc(g.name)], h.area && ["Area", esc(h.area)], ["Started", fmt(h.created, { month: "short", day: "numeric", year: "numeric" })]];
  const results = [["Status", STATUS[st]], !okr && ["Streak", unit(run)], !okr && ["Best Streak", unit(best)], okr && ["Worked On", days(worked)], finance() && ["Total Earned", money(earned(id))]];
  return `${head}${h.about ? `<p class="tip lead">${esc(h.about)}</p>` : ""}
  ${x.of && !out ? meter("item", x.n, `of ${x.of}`, okr ? "Tasks" : m === now ? "Done So Far" : "Done", x.n / x.of, segments(x.n, x.of)) : ""}${cash && !out ? meter("itempay", money(p.got), `of ${money(pool)}`, "Earned", p.got / pool) : ""}
  ${dashed ? "" : `<div class="btns"><button class="btn" type="button" data-edit="${id}">Edit</button>${own.act || check || ""}</div>${note ? `<p class="tip under">${note}</p>` : ""}${from === "today" && live ? noteBox(h) : ""}`}
  ${dashed ? list.length ? `<div class="sh"><h2>Tasks</h2></div>${factRows(list.map(t => [esc(t.name), taskDone(t, k) ? `Done ${short(t.done)}` : "Open"]))}` : "" : okr && (live || planning) ? taskBlock(h) : ""}
  ${from === "today" ? planNote(h) : ""}
  ${from === "today" && okr && st === "full" && readyNext(h) ? `<div class="sec"><p class="tip">${esc(next.name)} is next.</p><button class="btn p" type="button" data-a="next" data-id="${id}">Add to Plan</button></div>` : ""}
  ${worked ? `<div class="sh"><h2>By Day</h2><span>${okr ? `Worked on ${days(worked)}` : past.length ? `Done ${past.filter(Boolean).length} of ${unit(past.length)}` : ""}</span></div>${okr ? heat(id) : heat(id, false, (_, weeks) => monthBars(weeks, h))}` : ""}
  <div class="sides">${table("Setup", setup)}${table("Results", results)}</div>${prev || next ? factRows([prev && ["Comes After", link(prev)], next && ["Comes Before", link(next)]]) : ""}${pastNotes(h, from === "today" && live, planning ? today() : k)}`;
};
/* a group lists what is in it */
const groupView = g => {
  const subs = subsOf(g).filter(x => !x.archived), hs = shownOn(day).filter(h => h.groupId === g.id).sort((a, b) => activeOn(b, day) - activeOn(a, day)), n = subs.length + hs.length, row = (attr, name, text, st) => `<div class="r"><button type="button" class="nm" ${attr}>${esc(name)}</button><span class="stat">${dot(st)}${text}</span></div>`;
  return `${g.about ? `<p class="tip lead">${esc(g.about)}</p>` : ""}<div class="tb group"><div class="r cols"><span>${n} ${n === 1 ? "Item" : "Items"}</span><span>Status</span></div>${subs.map(x => { const all = inGroup(x, shownOn(day)); return row(`data-g="${x.id}"`, x.name, `${all.filter(h => activeOn(h, day)).length} of ${all.length} active`, groupStatus(all)); }).join("")}${hs.map(h => row(`data-h="${h.id}"`, h.name, STATUS[status(h, day)], status(h, day))).join("")}</div>
  ${g.areas ? `<div class="sh"><h2>Areas</h2></div>${factRows(g.areas.map(a => [esc(a.name), esc(a.about || "")]))}` : ""}`;
};
/* Views that open over a tab: an item, notifications, and How Money Is Split. The X goes back to the same place in the tab they came from. */
let cameFrom = { tab: "settings", y: 0, item: null };
const onItem = () => sel.type === "group" ? S.groups.find(g => g.id === sel.id) : S.habits.find(h => h.id === sel.id);
const itemTab = () => { const x = onItem(); return !x ? "" : sel.type === "group" ? groupView(x) : itemView(x, cameFrom.tab === "month" ? "month" : "today"); };
/* what happened, why it matters, and what to do. Bold until the page has been opened once. */
let unread = [];
const noticesTab = () => notices().map(x => `<button class="nt${unread.includes(x.id) ? " new" : ""}" type="button" data-level="${x.level}" id="note-${x.id}" ${x.go}><span>${x.title}<small>${x.text}</small></span><b>${x.act}</b>${RIGHT}</button>`).join("") || `<div class="none"><b>All Caught Up</b><p>Notifications show here when something needs you.</p></div>`;
/* How a month's total becomes what each check-off pays, in the order it happens, worked out from the month on screen in Plan. Each section is a table with its title in the header, like the Dashboard's. */
const splitPage = () => {
  const m = planMonth || thisMonth(), x = planOpen(m) ? draftOf(m) : pastOf(m), total = x.amount || 100, parts = x.parts.reduce((a, b) => a + b, 0), one = total / (parts || 1), exact = Math.abs(cents(one) - one) < 1e-9, name = monthName(m);
  const i = x.hs.findIndex((h, j) => isDaily(h) && x.parts[j]), h = x.hs[i], part = (kind, head, rows, text) => `<div class="tb ${kind}"><div class="r cols"><h2>${head[0]}</h2>${head.slice(1).map(c => `<span>${c}</span>`).join("")}</div>${rows.map(r => `<div class="r">${r.map(c => `<span>${c}</span>`).join("")}</div>`).join("")}</div><p>${text}</p>`;
  const pays = (label, by) => [label, ...WEIGHTS.map(w => money(one * w * by))], all = h ? timesIn(h, m) : 0, need = h ? fullCount(h, m + "-01", x.misses) : 1, amount = h ? one * x.parts[i] : 0;
  return `${part("two", ["Total", name], [["Most You Can Earn", money(total)]], x.amount ? "You choose the total, and it's split among the items in your plan." : "This total is only an example, because none is set yet.")}
  ${parts ? part("four", ["Weights", ...WEIGHTS.map(w => `${w}×`)], [pays("Pays Up To", 1), pays("With Boost", BOOST)], `The weights in ${name} add up to ${+parts.toFixed(1)}, so 1× pays ${money(total)} ÷ ${+parts.toFixed(1)}, ${exact ? "or" : "about"} ${money(one)}. Up to two items can have a boost. An item at 0× is tracked but not paid.`) : ""}
  ${part("three", ["Committing", "What Counts", "Change Until"], [["By the 3rd", "Whole month", "End of the 3rd"], ["After the 3rd", "Days left", "Midnight"]], "You can commit from 3 days before the month starts. After the 3rd, a week that's still open counts too.")}
  ${h ? part("two", ["Check-Offs", esc(h.name)], [["Pays Up To", money(amount)], ["Days Due", all], ["Misses Allowed", all - need], ["Each Day", rate(amount, need)]], `${money(amount)} is split over ${need} days.${about(amount, need) ? " The ~ means it's rounded to the cent, so a day can pay a cent more or less." : ""} Projects pay by task. What you miss isn't moved to other items.`) : ""}
  ${part("two", ["Later Changes", "What Happens"], [["Remove an Item", "Keeps what it earned"], ["Add an Item", "Tracked until next month"], ["Use Your Fix", "Recalculates the month"]], "What a removed item could still earn is split among the others. You get one fix a month.")}`;
};
const monthButton = m => `<button type="button" class="d" data-a="months" aria-label="${fmt(m + "-01", { month: "long", year: "numeric" })}. Choose a month"><b>${fmt(m + "-01", { month: "long", year: "numeric" })}</b>${DOWN}</button>`;
const nowButton = m => `<button type="button" class="back" data-dm="0" aria-label="Back to this month" ${m === thisMonth() ? "disabled" : ""}>${TO_NOW}</button>`;
const shownItem = () => tab === "progress" && dashItem && S.habits.find(h => h.id === dashItem);
const progressTab = () => {
  if (!S.habits.length) return `<div class="none"><b>No Progress Yet</b><p>Your progress shows here once you add a habit.</p></div>`;
  const now = thisMonth(), first = firstDay().slice(0, 7); if (!dashMonth || dashMonth > now || dashMonth < first) dashMonth = now; if (dash === "payouts" && !finance()) dash = "month"; if (shownItem()) return itemView(shownItem());
  const m = dashMonth, k = m === now ? today() : `${m}-${daysIn(m + "-01")}`, title = t => `<div class="day"><b class="d solo">${t}</b></div>`, due = dash === "payouts" ? toPay() : 0, long = firstDay() < add(weekStart(today()), -7 * (YEAR - 1));
  const head = dash === "trends" ? title(long ? "Trends" : "Past Year") : dash === "payouts" ? title(due ? `${money(due)} to Pay` : "All Paid")
    : arrows("data-dm", ["Month before", m > first], ["Month after", m < now], monthButton(m), nowButton(m));
  return `${head}${pick("dash", "Show", Object.entries(DASH).filter(([v]) => v !== "payouts" || finance()), dash)}
  ${dash === "month" ? monthView(m, k) : dash === "trends" ? (long ? pick("span", "Time", [["year", "Past Year"], ["all", "All Time"]], allTime ? "all" : "year") : "") + trendsView() : payoutsView()}`;
};
const closeItem = () => { dashItem = null; render(); window.scrollTo(0, dashAt); };
const openDash = v => { dash = v; dashMonth = null; goTab("progress"); };
/* names are measured to size their column, so measure again once the typeface has loaded */
document.fonts.load('17px "Archivo Narrow"').then(() => { if (tab === "progress") render(); });
/* a setting that is on or off */
const flip = (name, label, on, note = "") => `<button type="button" class="r two${note ? " W" : ""}" role="checkbox" aria-checked="${on}" data-flip="${name}"><span class="nm">${label}${note ? `<small>${note}</small>` : ""}</span>${bx(on)}</button>`;
/* the day each export or import was last used, kept on this device */
const markUse = action => pref(`last-${action}`, today());
const lastUse = action => { const k = pref(`last-${action}`); return k ? short(k) : ""; };
/* a section looks like a group in Punch Card, with lines down to its rows */
const section = (name, rows) => `<div class="tree"><div class="g"><h2>${name}</h2></div>${Array.isArray(rows) ? `<div class="kids">${rows.filter(Boolean).join("")}</div>` : rows}</div>`;
const settingsTab = () => {
  const old = undoable();
  return section("You", [`<div class="r two"><span>Preferred Name</span>${field("me", S.me || "", "Preferred Name", `maxlength="${NAME_MAX}" enterkeyhint="done"`)}</div>`])
    + section("Plan", [flip("finance", "Finance Mode", finance(), "Off hides every dollar amount. Nothing is deleted.")])
    + section("Appearance", pick("theme", "Appearance", [["light", "Light"], ["dark", "Dark"], ["auto", "Match Device"]], pref("theme") || "auto"))
    + section("Notifications", [...reminders().map(([id, label]) => flip(id, label, reminds(id))), flip("cheer", "Celebrations", cheers(), "Completing a day or month shows a message.")])
    + section("Help", [row("How It Works", "guide"), row("About", "about", `Version ${VERSION}`)])
    + section("Your Data", [
      canShare() && row("Share Backup", "share", lastUse("share")), row("Export Backup", "export", lastUse("export")),
      `<div class="branch">${row("Import Backup", "import", lastUse("import"))}${old ? `<div class="kids">${row("Undo Last Import", "undo", `Until ${short(add(old.on, UNDO_DAYS))}`)}</div>` : ""}</div>`,
      row("Export to Spreadsheet", "csv", lastUse("csv")),
      localStorage.getItem(BAD) && `<button class="lnk W" type="button" data-a="getbad"><span class="nm">Download Unreadable Data<small>Some saved data could not be read. It was set aside.</small></span></button>`,
      `<button class="lnk red" type="button" data-a="${S.sample ? "clearsample" : "reset"}">${S.sample ? "Clear Sample Data" : "Erase All Data"}</button>`
    ])
    + `<input type="file" id="imp" accept=".json,.txt,application/json,text/plain" hidden>`;
};
/* which reminders the bell shows, and whether goals are celebrated, kept on this device */
const reminders = () => [["plan", "Commit to a Month"], finance() && ["pay", "Pay Yourself"], ["backup", "Back Up"], ["news", "New Features"]].filter(Boolean);
const muted = () => (pref("muted") || "").split(" ").filter(Boolean);
const reminds = id => !muted().includes(id);
const cheers = () => pref("cheers") !== "off";
/* pages opened from Settings. They have no icon below, and close back to where Settings was. */
const guidePage = () => {
  const part = (name, text) => `<h3>${name}</h3><p>${text}</p>`;
  return `<div class="how">
  ${part("Punch a Hole", "Tap a hole when you finish something. Tap it again to undo.")}
  ${part("Daily, Weekly, and Projects", "A daily habit is due every day. A weekly one counts once, on any day of the week. A project is done one task at a time. An orange underline means something is due soon.")}
  ${part("Marks", "Small marks show the days or weeks before. Filled is done, and empty is a miss. The color turns orange after one miss and red after two in a row.")}
  ${part("Fix an Earlier Day", "Go back to the day and tap the pencil. Tap the check when you're finished.")}
  ${part("Plan a Month", "In Plan, All Items is where you find, add, and edit everything. Tap a circle to put an item in the month, then commit. Nothing changes until you do. Ideas are for what you want to start later.")}
  ${part("Your Streak", "The flame shows how many days in a row you've checked off at least one item. Any item counts. Tap the flame to see your week.")}
  ${part("See Your Progress", "In Dashboard, Progress shows one month, and Trends shows your past year. Tap a bar to see only those items, or tap an item to see its history.")}
  ${finance() ? `${part("Weights and Boosts", "Set a total for the month, then give each item a weight of 1×, 2×, or 4×. More weight pays more. Daily items start at 1×, weekly at 2×, and everything else at 4×. Up to two items a month can have a boost, which adds half again. A weight of 0× tracks an item without paying, and a day is complete without it.")}${row("How Money Is Split", "how")}
  ${part("Pay Yourself", "Once a month's last week is over, pay yourself, then check off the month in Payouts, in Dashboard. You can undo that for 3 days. After that, the month is locked.")}` : ""}</div>`;
};
const aboutPage = () => `<div class="how"><p>Habit Investor, version ${VERSION}</p>
  <h3>Your Data</h3><p>Everything you enter stays in this browser, on this device. Nothing is sent anywhere. Clearing the browser's data erases it, so keep a backup.</p>
  <h3>What's New</h3>${NEWS.map(x => `<p><b>${x.title}.</b> ${x.text}</p>`).join("")}
  <h3>Credits</h3><p>The font is Archivo Narrow, under the <a href="archivo-narrow-license.txt" target="_blank" rel="noopener">SIL Open Font License</a>. The tab icons are from <a href="https://github.com/tabler/tabler-icons" target="_blank" rel="noopener">Tabler Icons</a>, under the MIT License.</p></div>`;

const TABS = { today: punchTab, month: planningTab, progress: progressTab, settings: settingsTab, guide: guidePage, about: aboutPage, split: () => splitPage(), notices: () => noticesTab(), item: () => itemTab(), itemform: () => itemPage(), groupform: () => groupPage() };
const PAGES = { guide: "How It Works", about: "About", split: "How Money Is Split", notices: "Notifications", get item() { return (onItem() || {}).name || "Item"; },
  get itemform() { return onPage.id ? isOkr(onIt()) ? "Edit Project" : "Edit Habit" : isOkr(onIt()) ? "New Project" : "New Habit"; },
  get groupform() { return `${onPage.id ? "Edit" : "New"} ${onPage.id && parentOf(onIt()) ? "Subgroup" : "Group"}`; } };
/* the first button at the top right belongs to the screen: ? in Plan, and the pencil or lock on a past day */
const paintTool = () => {
  const b = $("#tool"), m = day.slice(0, 7), [a, label, svg] = PAGES[tab] ? ["back", "Close", X] : shownItem() ? ["itemback", "Close", X] : tab === "month" && finance() ? ["how", "How money is split", HOW] : tab !== "today" || day === today() ? [] : paidOn(m) ? ["paidday", `${monthName(m)} is paid`, LOCK] : editable() ? ["lock", "Done editing", CHECK] : ["unlock", "Edit this day", PENCIL];
  $(".tools").toggleAttribute("inert", tab === "month" && reordering);
  b.hidden = !a; if (a) { b.dataset.a = a; b.setAttribute("aria-label", label); b.title = label; b.innerHTML = svg; b.classList.toggle("on", a === "lock"); }
};
const render = () => {
  paintBell(); paintFlame(); paintTool();
  document.querySelectorAll("[data-tab]").forEach(b => { if (b.dataset.tab === (onForm() ? onPage.from : PAGES[tab] ? cameFrom.tab : tab)) { b.setAttribute("aria-current", "page"); $("h1").textContent = PAGES[tab] || (shownItem() || {}).name || b.textContent.trim(); } else b.removeAttribute("aria-current"); });
  /* the page is drawn anew, so put the charts and the focus back where they were */
  const grid = $(".col .hms"), at = grid ? grid.scrollLeft : 0, was = document.activeElement, same = was && app.contains(was) && was.matches("button") ? [...was.attributes].filter(x => x.name.startsWith("data-")).map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join("") : "";
  app.innerHTML = `<div class="col ${tab === "item" ? "item progress" : tab}">${TABS[tab]()}</div>`; if (tab === "month" && reordering) document.querySelectorAll(".col>.day,.col>.pick,.col>.sift").forEach(x => { x.inert = true; }); paintFoot(); growAbout();
  if (at && $(".col .hms")) $(".col .hms").scrollLeft = at;
  const back = same && app.querySelector(`button${same}`); if (back) back.focus({ preventScroll: true });
};
/* ---------- adding and editing: one page for both, laid out like Settings ---------- */
/* onPage is { kind, id, from, y, over, item }: what is open, where it was opened from, and, for something new, what has been entered so far.
   An edit is saved as it is made. Something new waits for Add. */
let onPage = null;
const onForm = () => tab === "itemform" || tab === "groupform";
const onIt = () => onPage.id ? (onPage.kind === "habit" ? S.habits : S.groups).find(x => x.id === onPage.id) : onPage.item;
const openItem = (kind, id, okr) => {
  onPage = { kind, id, from: tab === "item" ? cameFrom.tab : PAGES[tab] ? "month" : tab, y: window.scrollY, over: tab === "item" ? sel : null, back: cameFrom, newGroup: kind === "habit" && !id && !topGroups().length ? "group" : "", groupName: "",
    /* nothing required is filled in ahead, so nothing is chosen by accident */
    item: id ? null : { name: "", groupId: "", tasks: [], to: "", ...(okr ? { kind: "okr" } : {}) } };
  goTab(kind === "group" ? "groupform" : "itemform"); if (!id) typeIn("name");
};
/* the switch at the top of a new page. The name and description carry over. */
const kindNow = () => onPage.kind === "group" ? "group" : isOkr(onPage.item) ? "project" : "habit";
const setKind = v => {
  const x = onPage.item; if (v === "project") x.kind = "okr"; else delete x.kind;
  onPage.kind = v === "group" ? "group" : "habit"; onPage.newGroup = v !== "group" && !topGroups().length ? "group" : ""; tab = v === "group" ? "groupform" : "itemform";
  render(); if (!x.name.trim()) typeIn("name");
};
/* ---------- names: no two items share one, and no two groups or subgroups do. Capitals and extra spaces don't make a name different. ---------- */
const clean = t => t.trim().replace(/\s+/g, " "), sameName = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();
const taken = (kind, name, id) => clean(name) ? (kind === "group" ? S.groups : S.habits).find(x => x.id !== id && sameName(x.name, name)) : undefined;
const takenText = (kind, x) => { const what = kind === "group" ? parentOf(x) ? "subgroup" : "group" : isOkr(x) ? "project" : "habit"; return `${x.archived ? "An archived" : "A"} ${what} is already named ${x.name}.`; };
const leaveForm = then => onPage.id || !onPage.item.name.trim() ? then() : ask("Leave Without Adding It?", "What you entered will be lost.", "Leave", then);
const keepIt = () => { if (onPage.id) save(); };
/* typing is over: a name can't be left blank, and a new group is made once it has one */
const doneTyping = was => {
  if (!onForm()) return;
  if (was === "name") {
    const x = onIt(), typed = onPage.typed; onPage.typed = undefined; if (typed === undefined) return;
    if (!onPage.id) { x.name = clean(typed); return; }
    const other = taken(onPage.kind, typed, x.id); x.name = other || !clean(typed) ? onPage.was : clean(typed); save(); if (other) toast(takenText(onPage.kind, other));
  }
  if (was === "group") {
    const name = clean(onPage.groupName), sub = onPage.newGroup === "sub", head = sub ? headOf(onIt()) : undefined, other = taken("group", name);
    onPage.newGroup = topGroups().length || name && !other ? "" : "group"; onPage.groupName = "";
    /* a name that is already here picks that group instead of making a second one */
    if (other) { if (!other.archived && parentOf(other) === head) setOn(sub ? "sub" : "group", other.id); else toast(takenText("group", other)); }
    else if (name) { const g = { id: uid(), name, order: S.habits.length + S.groups.length, archived: false, ...(sub ? { parent: head.id } : {}) }; S.groups.push(g); setOn(sub ? "sub" : "group", g.id); save(); }
  }
};
/* the group an item is under, whether it is in the group itself or in one of its subgroups */
const headOf = x => { const g = S.groups.find(y => y.id === x.groupId); return g && (parentOf(g) || g); };
/* one choice from a menu */
const setOn = (k, v) => {
  const x = onIt();
  if (k === "group" || k === "sub") {
    if (v === "new") { onPage.newGroup = k; return typeIn("group"); }
    const top = headOf(x), to = k === "sub" ? v || top.id : top && top.id === v ? x.groupId : v; v = to;
    if (x.groupId !== v) { x.groupId = v; x.order = S.habits.length + S.groups.length; } }
  if (k === "follows") { if (v) x.follows = v; else delete x.follows; }
  if (k === "inside") { if (v) x.parent = v; else delete x.parent; x.order = S.habits.length + S.groups.length; }
  if (k === "cadence") {
    if (!onPage.id) x.cadence = v;
    else { delete x.next; if (v !== cadence(x) && setsPay(x)) x.next = { cadence: v, from: nextMonth() + "-01" }; else setCadence(x, v); }
  }
  keepIt(); render();
};
/* only something with no history can be deleted; anything else is archived */
const untouched = h => !Object.values(S.log).some(x => x.includes(h.id)) && !reportDays(h.id).length && !h.finished && !(h.tasks || []).some(t => t.done) && !Object.entries(S.plans || {}).some(([m, p]) => m < thisMonth() && (h.id in p.items || h.id in (p.gone || {})));
const emptyGroup = g => !S.habits.some(h => h.groupId === g.id) && !subsOf(g).length;
const erase1 = () => {
  const { kind, id } = onPage;
  if (kind === "group") S.groups = S.groups.filter(g => g.id !== id);
  else {
    takeOut(id); S.habits = S.habits.filter(h => h.id !== id); S.habits.forEach(h => { if (h.follows === id) delete h.follows; });
    Object.values(S.plans || {}).forEach(p => [p.items, p.gone, p.tasks, ...(p.steps || []).map(x => x.items)].forEach(o => { if (o) delete o[id]; }));
    Object.values(S.drafts || {}).forEach(d => { ["add", "out"].forEach(k => { if (d[k]) d[k] = d[k].filter(x => x !== id); }); if (d.parts) delete d.parts[id]; });
  }
  sel = {}; onPage.over = null; save(); closePage(); toast("Deleted.");
};
const addIt = () => {
  const { kind, item: x, from } = onPage, name = clean(x.name), other = taken(kind, name), okr = isOkr(x);
  if (!name) { toast("Give it a name first."); return typeIn("name"); }
  if (other) { toast(takenText(kind, other)); return typeIn("name"); }
  const order = S.habits.length + S.groups.length, about = x.about ? { about: x.about } : {};
  if (kind === "group") { S.groups.push({ id: uid(), name, order, archived: false, ...about, ...(x.parent ? { parent: x.parent } : {}) }); save(); closePage(); return toast("Added."); }
  if (!x.groupId) { toast("Choose a group first."); if (topGroups().length) return openMenu("group"); onPage.newGroup = "group"; return typeIn("group"); }
  if (!okr && !x.cadence) { toast("Choose how often first."); return openMenu("cadence"); }
  if (!x.to) { toast("Choose where to put it first."); return window.scrollTo(0, document.body.scrollHeight); }
  if (okr) addTask1(); const now = x.to === "now", m = thisMonth(), how = phase(m), h = { id: uid(), name, groupId: x.groupId, value: 0, order, archived: false, created: today(), spans: now ? [{ from: today() }] : [], ...about, ...(okr ? { kind: "okr" } : { cadence: x.cadence }) };
  if (okr && x.tasks.length) h.tasks = x.tasks; if (okr && x.due) h.due = x.due; if (okr && x.follows) h.follows = x.follows;
  S.habits.push(h); if (x.to === "next") stage(nextMonth(), h.id);
  if (now && (how === "locked" || joining(m))) { h.bonus = { [m]: { amount: 0 } }; S.plans[m].items[h.id] = 0; }
  if (now && ["free", "fix"].includes(how) && !joining(m) && finance()) stage(m, h.id);
  save(); goTab(from); added(h, x.to);
};
/* a task can be added again once the first one is done */
const openTask = (h, name) => (h.tasks || []).some(t => !t.gone && !t.done && sameName(t.name, name));
const addTask1 = () => { const x = onIt(), name = clean(onPage.task || "").slice(0, 120); onPage.task = ""; if (!name) return; if (openTask(x, name)) return toast("That task is already on the list."); x.tasks = [...(x.tasks || []), { id: uid(), name, from: today() }]; keepIt(); };
const dropTask1 = id => { const x = onIt(), t = x.tasks.find(t => t.id === id); if (!onPage.id || t.from === today()) x.tasks = x.tasks.filter(y => y !== t); else t.gone = today(); keepIt(); render(); };

/* ---------- what the two pages show ---------- */
const nameNote = (name, value) => { const other = name === "name" && taken(onPage.kind, value, onPage.id); return other ? "Already used" : typing === name ? `${nameLeft(value)} left` : ""; };
const typed1 = (name, label, value, more = "") => { const note = nameNote(name, value); return `<div class="r two"><span class="lab">${label} <small class="left${note === "Already used" ? " soon" : ""}">${note}</small></span>${field(name, value, label, `maxlength="${NAME_MAX}" enterkeyhint="done" placeholder="Required" ${more}`)}</div>`; };
const choose = (k, label, value, rows, now, note = "") => `<div class="r two${note ? " W" : ""}"><span class="nm">${label}${note ? `<small>${note}</small>` : ""}</span><span class="drop choice"><button class="ed" type="button" data-drop="${k}" aria-haspopup="true" aria-expanded="${menu === k}" aria-label="${label}: ${esc(value || "Required")}"><span${value ? "" : ` class="m"`}>${esc(value || "Required")}</span>${PENCIL}</button>${menu === k ? `<span class="menu" role="group" aria-label="${label}">${rows.map(([v, t, c]) => `<button type="button"${c ? ` class="${c}"` : ""} data-set="${v}" aria-pressed="${v === now}">${esc(t)}</button>`).join("")}</span>` : ""}</span></div>`;
const plain1 = (label, value) => `<div class="r two"><span>${label}</span><span class="m">${value}</span></div>`;
const date1 = (name, label, value) => `<div class="r two"><span>${label}</span><span class="choice"><button class="ed" type="button" data-cal="${name}" aria-haspopup="dialog" aria-label="${label}: ${value || "Optional"}"><span${value ? "" : ` class="m"`}>${value || "Optional"}</span>${PENCIL}</button></span></div>`;
/* the same calendar as the Punch Card, set up for one field: the month a project is due, or the day an item started */
const calFor = name => {
  const x = onIt();
  if (name === "due") { const min = x.to === "next" ? nextMonth() : thisMonth(), now = x.due ? x.due.slice(0, 7) : ""; return monthsSheet(+(now > min ? now : min).slice(0, 4), "", { name, min, max: `${+min.slice(0, 4) + 10}-12`, now }); }
  const on = openSpan(x), ended = (x.spans || []).filter(p => p.to).pop(), m = Object.keys(S.plans || {}).filter(k => x.id in S.plans[k].items).sort()[0], most = [m ? countsFrom(m) : today(), today()].sort()[0];
  /* a later start would take days out of a month it is committed to. Going back to the date the page opened with is always fine. */
  if (!onPage.began) onPage.began = on.from;
  calendarSheet(`${on.from.slice(0, 7)}-01`, { name, min: ended ? add(ended.to, 1) : "2000-01-01", max: [most, onPage.began].sort()[1], now: on.from });
};
const setDue = m => { const x = onIt(); if (m) x.due = `${m}-${daysIn(m + "-01")}`; else delete x.due; };
const calDone = (name, set) => { set(); keepIt(); close(); render(); $(`[data-cal=${name}]`).focus(); };
const about1 = x => { const on = typing === "about"; return `<div class="r abt"><span>Description</span><span class="ed"><button type="button" ${on ? `data-a="typed" aria-label="Done"` : `data-field="about" aria-label="Edit Description"`}>${on ? CHECK : PENCIL}</button></span><textarea name="about" rows="1" maxlength="300" placeholder="Optional" aria-label="Description" enterkeyhint="done" ${on ? "" : `readonly tabindex="-1"`}>${esc(x.about || "")}</textarea></div>`; };
const endButtons = (x, kind, gone) => !onPage.id ? "" : `<div class="btns">${gone ? `<button class="btn" type="button" data-a="delete">Delete</button>` : ""}<button class="btn" type="button" data-${x.archived ? "unarch" : "arch"}="${x.id}" data-kind="${kind}">${x.archived ? "Restore" : "Archive"}</button></div>`;
const formHint = () => hint(onPage.id ? "Changes are saved as you make them." : "Fill in everything marked Required.");
const kindPick = () => onPage.id ? "" : pick("kind", "What to add", [["habit", "Habit"], ["project", "Project"], ["group", "Group"]], kindNow());
const itemPage = () => {
  const x = onIt(), id = onPage.id, okr = isOkr(x), g = headOf(x), sub = S.groups.find(y => y.id === x.groupId && y !== g), on = id && openSpan(x), often = id ? x.next ? x.next.cadence : cadence(x) : x.cadence, m = thisMonth(), how = phase(m), starts = fmt(nextMonth() + "-01", { month: "long", day: "numeric" });
  const tasks = (x.tasks || []).filter(t => !t.gone);
  const note = !x.to ? "Required" : x.to === "ideas" ? "Start it whenever you're ready." : x.to === "next" ? `It's added to your plan for ${monthName(nextMonth())}.` : !finance() || how === "new" ? `It's added to your plan for ${monthName(m)}.` : how === "locked" || joining(m) ? `It's only tracked until ${monthName(nextMonth())}.` : "It can earn once you commit the change.";
  return `${formHint()}${kindPick()}<div class="settings">${section("Details", [
    typed1("name", "Name", x.name),
    onPage.newGroup === "group" ? typed1("group", "New Group", onPage.groupName) : choose("group", "Group", g && g.name, [...topGroups().map(y => [y.id, y.name]), ["new", "New Group"]], g && g.id),
    onPage.newGroup === "sub" ? typed1("group", "New Subgroup", onPage.groupName) : g && onPage.newGroup !== "group" ? choose("sub", "Subgroup", sub ? sub.name : "None", [["", "None"], ...subsOf(g).filter(y => !y.archived).map(y => [y.id, y.name]), ["new", "New Subgroup"]], sub ? sub.id : "") : plain1("Subgroup", "None"),
    !okr && choose("cadence", "How Often", often && CADENCE[often][0], Object.entries(CADENCE).map(([k, v]) => [k, v[0]]), often, id && setsPay(x) ? x.next ? `Starts ${starts}` : `A change starts ${starts}` : ""),
    okr && date1("due", "Due Month", x.due && dueText(x)),
    okr && (ps => ps.length ? choose("follows", "Comes After", (beforeOf(x) || { name: "None" }).name, [["", "None"], ...ps.map(y => [y.id, y.name])], x.follows || "") : plain1("Comes After", "None"))(canFollow(x)),
    on && !x.archived && (on.from > today() ? plain1("Starts", fmt(on.from, { month: "short", day: "numeric", year: "numeric" })) : date1("from", "Started", fmt(on.from, { month: "short", day: "numeric", year: "numeric" }))),
    about1(x)])}
  ${okr ? section("Tasks", [...tasks.map(t => `<div class="r two"><span class="nm">${esc(t.name)}</span>${t.done ? `<span class="m">Done</span>` : `<button type="button" class="ib" data-drop1="${t.id}" aria-label="Remove ${esc(t.name)}">✕</button>`}</div>`),
    `<form id="newtask" class="r two"><input name="newtask" maxlength="120" autocomplete="off" enterkeyhint="done" placeholder="New task" aria-label="New task" value="${esc(onPage.task || "")}"><button class="btn" type="submit">Add</button></form>`]) + (id && setsPay(x) ? `<p class="tip">New tasks don't earn until ${monthName(nextMonth())}.</p>` : "") : ""}
  ${id ? "" : section("Put It In", `${pick("putin", "Put it in", [["now", monthName(m)], ["next", monthName(nextMonth())], ["ideas", "Ideas"]], x.to)}<p class="tip">${note}</p>`)}</div>
  ${endButtons(x, "habit", id && untouched(x))}`;
};
const groupPage = () => {
  const x = onIt(), tops = topGroups().filter(g => g !== x), up = x.parent && S.groups.find(g => g.id === x.parent);
  return `${formHint()}${kindPick()}<div class="settings">${section("Details", [typed1("name", "Name", x.name), !(onPage.id && subsOf(x).length) && tops.length && choose("inside", "Inside", up ? up.name : "No Group", [["", "No Group"], ...tops.map(g => [g.id, g.name])], up ? up.id : ""), about1(x)])}</div>
  ${endButtons(x, "group", onPage.id && emptyGroup(x))}`;
};
const growAbout = () => { const t = $("[name=about]"); if (t) { t.style.height = "0"; t.style.height = `${t.scrollHeight}px`; } };
document.addEventListener("input", e => {
  const x = e.target; if (!onForm()) return; const it = onIt();
  if (x.name === "name") {
    if (onPage.typed === undefined) onPage.was = it.name; onPage.typed = x.value;
    if (!onPage.id) it.name = x.value; else if (clean(x.value) && !taken(onPage.kind, x.value, it.id)) { it.name = clean(x.value); save(); }
  }
  if (x.name === "group") onPage.groupName = x.value;
  if (x.name === "about") { const v = x.value.trim(); if (v) it.about = v; else delete it.about; growAbout(); keepIt(); }
  if (x.name === "newtask") onPage.task = x.value;
  if (["name", "group"].includes(x.name)) { const note = x.closest(".r").querySelector(".left"); note.textContent = nameNote(x.name, x.value); note.classList.toggle("soon", note.textContent === "Already used"); }
});
/* only one field is open at a time */
document.addEventListener("focusin", e => { if (!typing || e.target.name !== "newtask") return; const was = typing; typing = ""; doneTyping(was); render(); $("[name=newtask]").focus(); });
document.addEventListener("submit", e => { if (e.target.id !== "newtask") return; e.preventDefault(); addTask1(); render(); $("[name=newtask]").focus(); });
const openPage = t => { if (!PAGES[tab]) cameFrom = { tab, y: window.scrollY, item: dashItem }; goTab(t); };
const closePage = () => { if (onForm()) { const p = onPage; menu = typing = ""; goTab(p.from); window.scrollTo(0, p.y); if (p.over) { cameFrom = p.back; sel = p.over; goTab("item"); window.scrollTo(0, p.y); } return; } const { tab: t, y, item } = cameFrom; goTab(t); if (item) { dashItem = item; render(); } window.scrollTo(0, y); };
const goTab = t => { dashItem = null; tab = t; close(); reordering = false; render(); window.scrollTo(0, 0); };

/* ---------- pieces of an item's page ---------- */
const close = () => { open = null; draft = null; if (dialog.open && dialog.className === "pickbox") dialog.close(); };
const kv = rows => { const r = rows.filter(Boolean); return r.length ? `<dl class="kv">${r.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""; };
const dot = st => `<i class="pd bg-${st}"></i>`;
const short = k => fmt(k, { month: "short", day: "numeric" });
const countsToward = h => `Counts toward ${fmt(home(h, day) + "-01", { month: "long" })}`;
let taskDraft = null;
const taskBlock = h => {
  const list = tasksOn(h, day), ed = editable(), full = complete(h, day);
  return `<div class="sec tasks"><div class="sh"><h3>Tasks</h3><span>${taskText(h)}</span></div>
  ${list.length ? `<ul class="ml">${list.map(t => `<li>${taskMark(h, t)}<span class="tn">${esc(t.name)}</span>${ed ? `<button type="button" class="ib" data-untask="${t.id}" data-of="${h.id}" aria-label="Remove ${esc(t.name)}">✕</button>` : ""}</li>`).join("")}</ul>` : ""}
  ${ed ? `<form id="addtask" data-id="${h.id}"><input name="task" maxlength="120" autocomplete="off" placeholder="New task" aria-label="New task" value="${esc(taskDraft && taskDraft.id === h.id ? taskDraft.text : "")}"><button class="btn" type="submit">Add</button></form>` : ""}
  <button class="btn chk${full ? " p" : ""}" type="button" data-finish="${h.id}" aria-pressed="${full}" ${ed ? "" : "disabled"}>${full ? "Project Complete" : "Mark Project Complete"}</button></div>`;
};
/* active this month, but not in the plan it was committed to */
const planNote = h => { const m = thisMonth(); return day.slice(0, 7) === m && committed(m) && !(h.id in planOf(m).items) && candidates(m).includes(h) ? `<div class="sec"><p class="tip">Not in the ${monthName(m)} plan.</p><button class="btn chk" type="button" data-a="addplan" data-id="${h.id}">${phase(m) === "locked" ? "Track This Month" : "Add to Plan"}</button></div>` : ""; };
const select = (type, id) => { sel = { type, id }; close(); openPage("item"); };

/* ---------- pickers ---------- */
/* only the days, always six weeks tall. It stops at the first day, and at today. */
const calendarSheet = (first, pick) => {
  open = { type: "calendar", first, pick };
  const t = pick ? pick.max : today(), start = pick ? pick.min : firstDay(), now = pick ? pick.now : day, last = `${first.slice(0, 8)}${daysIn(first)}`; let cells = "<i></i>".repeat(parse(first).getDay());
  for (let k = first; k <= last; k = add(k, 1)) cells += `<button type="button" data-day="${k}" aria-pressed="${k === now}" ${k > t || k < start ? "disabled" : ""} aria-label="${fmt(k, { weekday: "long", month: "long", day: "numeric" })}">${+k.slice(8)}</button>`;
  pickBox(`<div class="mo"><button type="button" data-month="-1" aria-label="Month before" ${first <= start ? "disabled" : ""}>${LEFT}</button><h2><button type="button" data-a="calmonths" aria-label="${fmt(first, { month: "long", year: "numeric" })}. Choose a month">${fmt(first, { month: "long", year: "numeric" })}${DOWN}</button></h2><button type="button" data-month="1" aria-label="Month after" ${last >= t ? "disabled" : ""}>${RIGHT}</button></div>
  <div class="cal">${[..."SMTWTFS"].map(x => `<span>${x}</span>`).join("")}${cells}</div>`);
};
const monthsSheet = (year, cal, pick) => {
  open = { type: "months", year, cal, pick }; const first = (pick ? pick.min : firstDay()).slice(0, 7), last = pick ? pick.max.slice(0, 7) : cal || tab === "progress" ? thisMonth() : nextMonth(), due = pick && !cal;
  pickBox(`<div class="mo"><button type="button" data-year="${year - 1}" aria-label="Year before" ${year > +first.slice(0, 4) ? "" : "disabled"}>${LEFT}</button><h2>${year}</h2><button type="button" data-year="${year + 1}" aria-label="Year after" ${year < +last.slice(0, 4) ? "" : "disabled"}>${RIGHT}</button></div>
  <div class="yr">${Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).map(m => `<button type="button" data-${due ? "due" : cal ? "cm" : "pm"}="${m}" aria-pressed="${m === (due ? pick.now : cal || (tab === "progress" ? dashMonth : planMonth))}" ${m < first || m > last ? "disabled" : ""}>${monthName(m)}</button>`).join("")}</div>${due && pick.now ? `<div class="btns"><button class="btn" type="button" data-due="">Remove Due Month</button></div>` : ""}`);
};
/* Names stay on one line: 24 characters, and no wider than the narrowest list has room for. */
const NAME_MAX = 24, NAME_WIDTH = 165, pen = document.createElement("canvas").getContext("2d");
const nameWidth = t => { pen.font = '400 17px "Archivo Narrow","Arial Narrow",Arial,sans-serif'; return pen.measureText(t).width; };
const nameLeft = t => Math.max(0, Math.min(NAME_MAX - t.length, Math.floor((NAME_WIDTH - nameWidth(t)) / 6.5)));
/* A paid month locks after 3 days, so ask first, and only once its last week is over. Until then, asking again offers to unlock it. */
const askPay = m => {
  if (undoUntil(m)) return ask(`Unlock ${monthName(m)}?`, "You can mark it as paid again later.", "Unlock", () => { unpay(m); render(); });
  if (!owed(m)) return paidOn(m) ? saysPaid(m) : undefined;
  if (!payable(m)) return toast(`${monthName(m)}'s last week ends ${short(closesOn(m))}.`);
  ask(`Mark ${monthName(m)} as Paid?`, `${(S.paid || {})[m] ? `${money(owed(m))} is left to pay.` : `You earned ${money(owed(m))}.`} This locks after ${longDay(add(today(), UNDO_PAID))}.`, "Mark Paid", () => { payMonth(m); render(); });
};
/* ---------- notifications: each goes away once it is handled ---------- */
/* { id: first day it may show again }, kept on this device */
/* the day each notification was last seen. A new feature that was opened is seen for good. */
const seen = () => { try { return JSON.parse(pref("seen")) || {}; } catch (e) { return {}; } };
const see = (ids, on = today()) => pref("seen", JSON.stringify({ ...seen(), ...Object.fromEntries(ids.map(id => [id, on])) }));
const NEVER = "9999-12-31", NEWS_DAYS = 30;
/* any part of the app can be here. `on` is the day the version goes live: it shows for 30 days after that, and only to someone who was already using the app. */
const NEWS = [
  { id: "dashboard", on: "2027-01-02", title: "The Dashboard Has Changed", get text() { return finance() ? "Find your month, past year, and payouts." : "Find your month and past year."; }, go: "progress" }
];
/* the latest of these days that has come */
const latest = days => days.filter(k => k <= today()).sort().pop();
/* the same day every 7 days from k */
const weekly = k => add(k, Math.floor((dayNumber(today()) - dayNumber(k)) / 7) * 7);
/* Each stays until it is done. `since` is the day it last became new, which is when the bell shows its dot again. */
const notices = () => {
  const t = today(), list = [], first = loggedDays()[0], last = pref("backed"), last12 = Array.from({ length: 12 }, (_, i) => add(t.slice(0, 8) + "15", -30 * (i + 1)).slice(0, 7));
  /* a month that needs a commitment: this one, or the next one from 3 days before it starts */
  const due = toPlan(), late = due && finance() && isLate(due);
  if (due) list.push({ id: `plan-${due}`, kind: "plan", level: late ? "late" : "soon", title: `${monthName(due)} ${late ? "Is Not Committed" : t < due ? "Starts Soon" : "Has Started"}`, text: planWhy(due), act: "Commit", go: `data-a="plan" data-m="${due}"`,
    since: t > due + "-04" ? weekly(due + "-04") : latest([opensOn(due), due + "-01", due + GRACE, due + "-04"]) });
  /* every finished month that is still unpaid, for a year back. The money moves outside the app, and is only marked here. */
  const unpaid = finance() && !S.sample ? [...new Set(last12)].filter(payable).map(m => [m, owed(m)]).filter(x => x[1]) : [], one = unpaid.length === 1;
  if (unpaid.length) list.push({ id: "pay", kind: "pay", level: "soon", title: one ? `${monthName(unpaid[0][0])} Has Ended` : `${unpaid.length} Months Have Ended`, text: `Pay yourself the ${money(unpaid.reduce((a, x) => a + x[1], 0))} you earned.`, act: "Mark Paid", go: one ? `data-paid="${unpaid[0][0]}"` : `data-a="payouts"`,
    since: weekly(add(unpaid.map(x => closesOn(x[0])).sort().pop(), 1)) });
  /* once a month, after a month ends: first after a whole month of use, then whenever the last backup is from before the month ended and two weeks old */
  const whole = first && (first.slice(8) <= GRACE.slice(1) ? first.slice(0, 7) : add(first.slice(0, 7) + "-28", 7).slice(0, 7)), month1 = t.slice(0, 7) + "-01", again = last && (add(last, 14) > month1 ? add(last, 14) : month1);
  if (!S.sample && first && (last ? last < month1 && again <= t : whole < thisMonth())) list.push({ id: "backup", kind: "backup", level: "calm", title: last ? "Your Last Backup Is Old" : "You Have No Backup", text: last ? `You last backed up on ${longDay(last)}.` : "Your data is only on this device.", act: "Back Up", go: `data-a="${canShare() ? "share" : "export"}"`, since: again || month1 });
  NEWS.forEach(x => { if (first < x.on && x.on <= t && t <= add(x.on, NEWS_DAYS) && seen()[x.id] !== NEVER) list.push({ id: x.id, kind: "news", level: "calm", title: x.title, text: x.text, act: "See", go: `data-got="${x.id}" data-a="${x.go}"`, since: x.on }); });
  return list.filter(x => reminds(x.kind));
};
const unseen = () => { const was = seen(); return notices().filter(x => !(was[x.id] >= x.since)); };
/* the list runs from the most urgent down, so the first unseen one colors the dot */
const paintBell = () => { const list = unseen(), b = $(".bell"); b.hidden = !!PAGES[tab] || !!shownItem(); b.dataset.level = list.length ? list[0].level : ""; b.setAttribute("aria-label", list.length ? `Notifications: ${list.length} new` : "Notifications"); };
/* asks the browser not to clear the data when space runs low. Some browsers ask the person, so it asks once a month at most. */
const protect = () => { const m = thisMonth(); if (!navigator.storage || !navigator.storage.persist || !loggedDays().length || S.sample || pref("asked") === m) return; navigator.storage.persisted().then(x => x || navigator.storage.persist()).catch(() => {}); pref("asked", m); };
const backedUp = action => { markUse(action); pref("backed", today()); render(); };
/* ---------- actions ---------- */
const backup = () => JSON.stringify(S, null, 1);
/* shared as .txt because some phones refuse to share .json */
const shareFile = () => new File([backup()], `habits-${today()}.txt`, { type: "text/plain" });
const canShare = () => { try { return !framed && navigator.canShare({ files: [shareFile()] }); } catch (e) { return false; } };
const share = () => navigator.share({ files: [shareFile()], title: "Habit Backup" }).then(() => backedUp("share")).catch(e => { if (e.name !== "AbortError") ask("Your Backup Was Not Shared", "This device could not share it. Export it instead.", "Export Backup", exportBackup, { no: "Close" }); });
const download = (text, name, then = () => {}, what = "Backup", type = "application/json") => {
  const copy = () => navigator.clipboard.writeText(text).then(() => { then(); ask(`Your ${what} Was Copied`, "Files can't be saved here. Paste it into a text file to keep it."); }, () => ask(`Your ${what} Was Not Saved`, "This device could not save or copy it. Try another browser."));
  if (framed) return saver ? saver.save({ filename: name, data: text }).then(then, e => ["declined", "rate_limited"].includes(e.code) || copy()) : copy();
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); then();
};
const exportBackup = () => download(backup(), `habits-${today()}.json`, () => backedUp("export"));
const replaceAll = x => { pref("cheered", ""); S = x; migrate(); catchUp(); planMonth = null; tab = "today"; starter = null; draft = null; sel = {}; save(); close(); render(); };
const erase = () => { pref("undo", ""); replaceAll(blank()); };
/* One row for each time a habit was due, done or not, and one for each finished task. What is still open is left out. The Earned column adds up to everything earned. */
const spreadsheet = () => {
  const t = today(), rows = [], pay = finance(), first = firstDay();
  S.habits.forEach(h => {
    const g = S.groups.find(x => x.id === h.groupId), group = g ? groupLabel(g) : "", noted = new Set();
    const line = (k, item, type, often, yes, got) => { const note = noted.has(k) ? "" : report(k, h.id).note || ""; noted.add(k); rows.push([k, group, item, type, often, yes, got, note]); };
    if (isOkr(h)) {
      const list = (h.tasks || []).filter(x => x.done && x.done <= t), days = [...new Set([...list.map(x => x.done), h.finished, ...Object.keys(S.log).filter(k => done(k, h.id))])].filter(k => k && k <= t).sort();
      days.forEach(k => {
        const m = k.slice(0, 7), b = bonusOn(h, k), all = payTasks(h, m), paid = b && openIn(h, m) && !(k.slice(8) !== "01" && complete(h, add(k, -1))); let left = earnedOn(h, k);
        list.filter(x => x.done === k).forEach(x => { const i = all.indexOf(x), got = paid && i >= 0 ? cents(tasksPay(h, m, i + 1) - tasksPay(h, m, i)) : 0; left = cents(left - got); line(k, `${h.name} / ${x.name}`, "Task", "Once", "Yes", got); });
        if (h.finished === k || left || !noted.has(k)) line(k, h.name, "Project", "Once", h.finished === k ? "Yes" : "", left);
      });
    } else {
      const often = CADENCE[cadence(h)][0], due = k => activeOn(h, k) && liveOn(h, k) && groupLive(h, k);
      for (let s = periodStart(h, first); s <= t;) {
        let e = s, hit = false; for (;;) { if (e <= t && done(e, h.id)) { hit = true; line(e, h.name, "Habit", often, "Yes", earnedOn(h, e)); } const n = add(e, 1); if (period(h, n) !== period(h, s)) break; e = n; }
        if (!hit && e < t && due(e)) line(e, h.name, "Habit", often, "No", 0);
        s = add(e, 1);
      }
    }
    /* a note on a day without a row of its own */
    reportDays(h.id).filter(k => !noted.has(k) && report(k, h.id).note).forEach(k => line(k, h.name, isOkr(h) ? "Project" : "Habit", isOkr(h) ? "Once" : CADENCE[cadence(h)][0], "", 0));
  });
  /* text that starts like a formula is kept as text */
  const cell = x => { const v = typeof x === "number" ? x.toFixed(2) : /^[=+@\t-]/.test(x) ? `'${x}` : x; return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
  const all = [["Date", "Group", "Item", "Type", "How Often", "Done", "Earned", "Note"], ...rows.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)];
  return "\ufeff" + all.map(r => r.filter((_, i) => pay || i !== 6).map(cell).join(",")).join("\r\n") + "\r\n";
};
/* a phone opens its share menu, which is the sure way to save a file from an installed app */
const exportCsv = () => {
  const text = spreadsheet(), name = `habits-${today()}.csv`, file = new File([text], name, { type: "text/csv" }), used = () => { markUse("csv"); render(); }, save = () => download(text, name, used, "Spreadsheet", "text/csv"); let can = false;
  try { can = !framed && matchMedia("(pointer: coarse)").matches && navigator.canShare({ files: [file] }); } catch (e) {}
  return can ? navigator.share({ files: [file] }).then(used).catch(e => { if (e.name !== "AbortError") save(); }) : save();
};
/* What an import replaced is kept on this device for a few days. */
const UNDO_DAYS = 3;
const undoable = () => { try { const x = JSON.parse(pref("undo")); return x && today() <= add(x.on, UNDO_DAYS) && valid(x.data) ? x : null; } catch (e) { return null; } };
const importData = x => {
  const go = () => { pref("backed", today()); markUse("import"); replaceAll(x); }, some = S.habits.length || Object.keys(S.log).length;
  if (!some) return go();
  pref("undo", ""); pref("undo", JSON.stringify({ on: today(), backed: pref("backed"), imported: pref("last-import"), data: S }));
  if (!undoable()) return ask("Import Without Undo?", "There is no room to keep a copy of your current data.", "Import", go, { bad: true });
  go(); toast(`Imported. You can undo this in Settings until ${short(add(today(), UNDO_DAYS))}.`);
};
const undoImport = () => { const x = undoable(); if (!x) return render(); pref("undo", ""); pref("backed", x.backed || ""); pref("last-import", x.imported || ""); replaceAll(x.data); toast("Import undone."); };
const toastBox = $("#toast"); let toastTimer = 0;
/* Reaching a goal opens a short congratulations, once: per day for the daily goal, per month for the others. Unchecking and checking again stays quiet. */
const cheered = () => (pref("cheered") || "").split(" ").filter(Boolean);
const bestStreak = () => { let best = 0, n = 0, last = ""; loggedDays().forEach(k => { n = last && add(last, 1) === k ? n + 1 : 1; best = Math.max(best, n); last = k; }); return best; };
dialog.addEventListener("click", e => { if (e.target === dialog && dialog.className === "cheer") dialog.close(); }); /* a tap outside closes it */
const toast = (text, action, label) => { toastBox.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="lk" type="button" data-a="${action}">${esc(label)}</button>` : ""}`; toastBox.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastBox.hidden = true; }, 5000); };
const toggle = (id, again) => {
  if (refuse(S.habits.find(h => h.id === id))) return;
  /* already done on another day of this week or month: show it rather than log it twice */
  const at = donePeriod(S.habits.find(h => h.id === id), day);
  if (at && at !== day && !again) return select("habit", id);
  const a = S.log[day] || (S.log[day] = []), i = a.indexOf(id), before = fullBars();
  i < 0 ? a.push(id) : a.splice(i, 1); if (!a.length) delete S.log[day]; save();
  cheer = fullBars().filter(k => !before.includes(k)); render();
  const h = S.habits.find(x => x.id === id);
  if (!celebrate(cheer) && i < 0 && !isOkr(h) && home(h, day) !== day.slice(0, 7)) toast(countsToward(h));
  cheer = [];
};
/* every change to a project goes through here, so a bar that fills gets its shine */
const change = (id, edit) => { if (refuse()) return; const before = fullBars(); edit(S.habits.find(h => h.id === id)); save(); cheer = fullBars().filter(k => !before.includes(k)); render(); celebrate(cheer); cheer = []; };
/* a task or project finished in a paid month stays finished */
const settled = (k, on) => on && !!k && paidOn(k.slice(0, 7)) && saysPaid(k.slice(0, 7));
const toggleTask = (id, task) => { const t = S.habits.find(h => h.id === id).tasks.find(x => x.id === task); return settled(t.done, taskDone(t, day)) || change(id, h => { const t = h.tasks.find(x => x.id === task); if (taskDone(t, day)) delete t.done; else t.done = day; }); };
const removeTask = (id, task) => change(id, h => { const t = h.tasks.find(x => x.id === task); if (t.from === day) h.tasks = h.tasks.filter(x => x !== t); else t.gone = day; });
const addTask = form => { const name = clean(form.task.value); if (!name) return; if (openTask(S.habits.find(h => h.id === form.dataset.id), name)) return toast("That task is already on the list."); taskDraft = null; change(form.dataset.id, h => { h.tasks = [...(h.tasks || []), { id: uid(), name, from: day }]; }); const f = $("#addtask"); if (f) f.task.focus(); };
const finish = id => {
  if (refuse()) return;
  const h = S.habits.find(x => x.id === id), left = tasksOn(h, day).filter(t => !taskDone(t, day)).length, set = v => { change(id, x => { x.finished = v; }); if (v) offerNext(h); };
  if (complete(h, day)) return settled(h.finished, true) || set("");
  if (left) return ask("Mark Project as Complete?", `${left} ${left === 1 ? "task is" : "tasks are"} still open.`, "Mark Complete", () => set(day));
  set(day);
};
const setArch = (id, kind, v) => { if (v) S.habits.filter(h => kind === "group" ? inGroup(S.groups.find(g => g.id === id), [h]).length : h.id === id).forEach(h => takeOut(h.id)); const x = (kind === "group" ? S.groups : S.habits).find(o => o.id === id); x.archived = v; if (v) x.archivedOn = today(); else delete x.archivedOn; save(); render(); };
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
const endSpan = (h, to) => { h.spans = (h.spans || [{ from: h.created }]).map(p => p.to ? p : { ...p, to }).filter(p => p.from <= p.to); };
const flipFinance = on => { if (on) delete S.finance; else S.finance = false; save(); render(); };
document.addEventListener("click", e => {
  const b = e.target.closest("button,[data-day]");
  if (menu) {
    const { miss, drop } = b ? b.dataset : {}; if (drop && drop !== menu) return openMenu(drop);
    if (b && b.dataset.set !== undefined) { const k = menu; closeMenu(); return setOn(k, b.dataset.set); } if (b && b.dataset.often !== undefined) often = b.dataset.often; if (miss) setDraft(planMonth, { misses: { ...draftOf(planMonth).misses, [menu]: +miss } });
    return closeMenu();
  }
  if (!b) return;
  const d = b.dataset;
  if (d.week) return readWeek(b, true);
  if (typing) { const was = typing, task = e.target.closest("#newtask"), adds = task && e.target.closest("button"); typing = ""; doneTyping(was); if (adds) { e.preventDefault(); addTask1(); } render(); if (task) { $("[name=newtask]").focus(); return; } }
  if (onForm() && (d.tab || d.a === "back")) return leaveForm(() => d.tab ? goTab(d.tab) : closePage());
  if (d.pick === "kind") return setKind(d.v);
  if (d.pick === "putin") { const x = onPage.item, late = d.v === "next" && x.due && x.due.slice(0, 7) < nextMonth(); x.to = d.v; if (late) { setDue(nextMonth()); toast(`It's now due in ${monthName(nextMonth())}.`); } return render(); }
  if (d.cal) return calFor(d.cal);
  if (d.due !== undefined) return calDone("due", () => setDue(d.due));
  if (d.day && open && open.pick) return calDone("from", () => setStart(onIt(), d.day));
  if (d.drop1) { const t = onIt().tasks.find(t => t.id === d.drop1); return onPage.id && t.from !== today() ? ask("Remove This Task?", "Earlier days keep it.", "Remove", () => dropTask1(d.drop1)) : dropTask1(d.drop1); }
  if (d.field) return typeIn(d.field);
  if (d.drop) return openMenu(d.drop);
  toastBox.hidden = true;
  if (d.flip === "finance") return flipFinance(!finance());
  if (d.flip === "cheer") { pref("cheers", cheers() ? "off" : ""); return render(); }
  if (d.flip) { const all = muted(); pref("muted", (all.includes(d.flip) ? all.filter(x => x !== d.flip) : [...all, d.flip]).join(" ")); return render(); }
  if (d.pick === "dash") { dash = d.v; render(); return window.scrollTo(0, 0); }
  if (d.pick === "span") { allTime = d.v === "all"; return render(); }
  if (d.dm) { dashMonth = d.dm === "0" ? null : add(dashMonth + (d.dm > 0 ? "-28" : "-01"), d.dm > 0 ? 7 : -1).slice(0, 7); return render(); }
  if (d.tab) return goTab(d.tab);
  if (d.pick === "plan") { planView = d.v; reordering = false; return render(); }
  if (d.pick === "show") { shown = d.v; return render(); }
  if (d.pick === "level") { level = d.v; const top = $("#plist"), stuck = topOf(top) < 122; render(); if (stuck) window.scrollBy(0, topOf($("#plist")) - 122); return; }
  if (d.pick === "theme") return setTheme(d.v === "auto" ? "" : d.v), render();
  if (d.only) { only = d.only; return render(); }
  if (d.unit) { unit = d.unit; return render(); }
  if (d.bar) return readBar(b);
  if (d.pm && tab === "progress") { dashMonth = d.pm; close(); return render(); }
  if (d.pm) { planMonth = d.pm; close(); return render(); }
  if (d.year) return monthsSheet(+d.year, open.cal, open.pick);
  if (d.cm) return calendarSheet(`${d.cm}-01`, open.pick);
  if (d.pick === "view") { view = d.v; pref("view", view); return render(); }
  if (d.month) { const f = parse(open.first); f.setMonth(f.getMonth() + +d.month); return calendarSheet(dkey(f), open.pick); }
  if (d.t || d.tap) return toggle(d.t || d.tap);
  if (d.wt) {
    const x = draftOf(planMonth), was = x.parts[x.hs.findIndex(h => h.id === d.wt)], on = isBoosted(was);
    if (d.v === "boost" && !on && x.parts.filter(isBoosted).length >= MAX_BOOSTS) return toast("Two boosts a month. Turn one off first.");
    const v = d.v === "boost" ? on ? weightIn(was) : was * BOOST : +d.v * (on ? BOOST : 1);
    setDraft(planMonth, { parts: { ...((S.drafts || {})[planMonth] || {}).parts, [d.wt]: v } }); return render();
  }
  if (d.stage && joining(planMonth)) { if (!joining(planMonth).includes(d.stage)) return toast("Commit or undo this change first."); unjoin(planMonth, d.stage); return render(); }
  if (d.stage) { stage(planMonth, d.stage); return render(); }
  if (d.got) see([d.got], NEVER);
  if (d.paid) return askPay(d.paid);
  if (d.check) return toggle(d.check, true);
  if (d.task) return toggleTask(d.of, d.task);
  if (d.untask) return ask("Remove This Task?", "Earlier days keep it.", "Remove", () => removeTask(d.of, d.untask));
  if (d.finish) return finish(d.finish);
  if (d.h && tab === "progress") { dashItem = d.h; dashAt = window.scrollY; render(); return window.scrollTo(0, 0); }
  if (d.h) return select("habit", d.h);
  if (d.g) return select("group", d.g);
  if (d.day) { day = d.day; tab = "today"; unlocked = null; if (open) close(); render(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  if (d.mo) { planMonth = add(planMonth + (d.mo > 0 ? "-28" : "-01"), d.mo > 0 ? 7 : -1).slice(0, 7); return render(); }
  if (d.go) { day = add(day, +d.go); if (day > today()) day = today(); if (day < firstDay()) day = firstDay(); unlocked = null; return render(); }
  if (d.edit) return openItem("habit", d.edit);
  if (d.gedit) return openItem("group", d.gedit);
  if (d.arch) { const kind = d.kind || "habit"; return ask(`Archive ${(kind === "group" ? S.groups : S.habits).find(x => x.id === d.arch).name}?`, "Its history stays. You can restore it from All Items.", "Archive", () => { sel = {}; if (onForm()) onPage.over = null; setArch(d.arch, kind, true); if (onForm()) closePage(); else close(); toast("Archived."); }); }
  if (d.unarch) { setArch(d.unarch, d.kind || "habit", false); const h = S.habits.find(x => x.id === d.unarch); if (h) { const g = S.groups.find(x => x.id === h.groupId); if (g && g.archived) setArch(g.id, "group", false); }
    const g = S.groups.find(x => x.id === (h ? h.groupId : d.unarch)), p = g && parentOf(g); if (p && p.archived) setArch(p.id, "group", false); return close(); }
  switch (d.a) {
    case "yes": { const f = onYes; onYes = null; dialog.close(); if (f) f(); return; }
    case "also": { const f = onAlso; dialog.close(); return f(); }
    case "no": return dialog.close();
    case "clearfind": find = ""; render(); return $("#find").focus({ preventScroll: true });
    case "order": reordering = !reordering; if (reordering) { find = ""; often = ""; shown = "all"; level = "item"; } return render();
    case "settings": return goTab("settings");
    case "plan": planMonth = d.m || thisMonth(); planView = "month"; return goTab("month");
    case "next": return offerNext(S.habits.find(h => h.id === d.id));
    case "addplan": if (joining(thisMonth())) { openPlan(); return toast("Commit or undo this change first."); } planMonth = thisMonth(); stage(planMonth, d.id); planView = "month"; goTab("month"); return toast(phase(planMonth) === "locked" ? "Commit the change to track it." : "Added to the draft. Commit to keep it.");
    case "months": return monthsSheet(+(tab === "progress" ? dashMonth : planMonth).slice(0, 4));
    case "how": planMonth = planMonth || thisMonth(); return openPage("split");
    case "typed": return;
    case "additem": return addIt();
    case "delete": return ask(`Delete ${onIt().name}?`, "This can't be undone.", "Delete", erase1, { bad: true });
    case "guide": return openPage("guide");
    case "about": return openPage("about");
    case "back": return closePage();
    case "flame": return streakSheet();
    case "trends": dialog.close(); return openDash("trends");
    case "itemback": return closeItem();
    case "csv": return exportCsv();
    case "undo": return ask("Undo the Import?", `Your data goes back to ${longDay(undoable().on)}. Anything since then is removed.`, "Undo Import", undoImport);
    case "paidday": return saysPaid(day.slice(0, 7));
    case "unstage": if (joining(planMonth)) dropDraft(planMonth), save(); else setDraft(planMonth, { add: [], out: [] }); return render();
    case "review": { planView = "month"; render(); const x = $("#plist .new1"), to = x ? x.closest(".r") : $("#plist .wait"); if (to) { const b = to.getBoundingClientRect(), low = innerHeight - 56 - $("#pfoot").offsetHeight; window.scrollTo(0, b.bottom > low || b.top < 90 ? window.scrollY + b.top - innerHeight / 3 : window.scrollY); } return; }
    case "fix": return ask(`Fix ${monthName(planMonth)}'s Plan?`, "This unlocks the plan and recalculates the month. You get one fix a month.", "Start Fix", () => { S.drafts = { ...S.drafts, [planMonth]: { fix: true } }; planView = "month"; save(); render(); window.scrollTo(0, 0); });
    case "discard": dropDraft(planMonth); save(); return render();
    case "commit": {
      const x = draftOf(planMonth); if (!x.hs.length) return toast("Put at least one item in first.");
      if (finance() && !x.amount) { toast("Set a total first."); return typeIn("total"); }
      const fixed = x.how === "fix" && !x.free; if (x.how === "new" && today() < opensOn(planMonth)) return; commit(planMonth); save(); render(); if (fixed) toast(`${monthName(planMonth)} is fixed and locked again.`); if (x.free) toast(`Added to ${monthName(planMonth)}'s plan.`); return;
    }
    case "progress": dialog.close(); return openDash("month");
    case "payouts": return openDash("payouts");
    case "notices": unread = unseen().map(x => x.id); see(unread); return openPage("notices");
    case "calmonths": return monthsSheet(+open.first.slice(0, 4), open.first.slice(0, 7), open.pick);
    case "calendar": return calendarSheet(day.slice(0, 8) + "01");
    case "month": case "projects": view = d.a === "month" ? "week" : "projects"; pref("view", view); return goTab("today");
    case "newhabit": return openItem("habit", null, d.k === "okr");
    case "newgroup": return openItem("group");
    case "unlock": if (paidOn(day.slice(0, 7))) return saysPaid(day.slice(0, 7)); unlocked = day; return render();
    case "lock": unlocked = null; return render();
    case "today": day = today(); unlocked = null; return render();
    case "share": return share();
    case "export": return exportBackup();
    case "getbad": return download(localStorage.getItem(BAD), `habits-unreadable-${today()}.json`);
    case "import": return $("#imp").click();
    case "starter": return ask("Replace Sample Data?", "Anything you added to it is removed too.", "Replace", () => replaceAll(starter), { bad: true });
    case "clearsample": return ask("Clear Sample Data?", "Anything you added to it is removed too.", "Clear", erase, { bad: true });
    case "reset": return ask("Erase All Data?", "Every item and its history is removed. This can't be undone.", "Erase", erase, { bad: true, wait: 3 });
  }
});
/* The page behind a dialog or menu stays still. Hiding its scroll bar would shift the page, so scrolling is stopped instead. */
const holdPage = e => {
  if ((!dialog.open && !menu) || e.ctrlKey || (e.touches && e.touches.length > 1)) return; /* two fingers zoom */
  const list = menu && e.target.closest(".menu"); if (list && list.scrollHeight > list.clientHeight) return;
  e.preventDefault();
};
["wheel", "touchmove"].forEach(x => document.addEventListener(x, holdPage, { passive: false }));
document.addEventListener("pointerover", e => { if (e.pointerType !== "mouse" || $("[data-week].held")) return; const b = e.target.closest("[data-week]"); if (b || $("[data-week].at")) readWeek(b); });
document.addEventListener("input", e => {
  const x = e.target;
  if (x.id === "find") { find = x.value; $("[data-a=clearfind]").hidden = !find; return paintPlan(); }
  if (x.name === "name" || x.name === "group") {
    const old = x.dataset.was ?? x.defaultValue; if (nameWidth(x.value) > NAME_WIDTH && x.value.length > old.length) x.value = old;
    x.dataset.was = x.value; const left = x.parentNode.querySelector(".left"); if (left) left.textContent = `${nameLeft(x.value)} characters left`;
  }
  if (x.name === "me") { const v = x.value.trim(); if (v) S.me = v; else delete S.me; save(); }
  if (x.name === "total") { setDraft(planMonth, { amount: Math.max(0, cents(parseFloat(x.value.replace(/[$,]/g, "")) || 0)) }); paintPlan(); }
  if (x.name === "note") { draft = { day }; saveNote(x); }
  if (x.name === "task") taskDraft = { id: x.form.dataset.id, text: x.value };
});
document.addEventListener("change", e => {
  if (e.target.name === "note") { draft = null; return; } /* already saved */
  if (e.target.name === "total") { const x = planData(); e.target.value = x.amount ? money(x.amount) : ""; return; } /* not redrawn, so the tap that ends the typing still lands */
  if (e.target.id !== "imp" || !e.target.files[0]) return;
  e.target.files[0].text().then(t => { const x = JSON.parse(t); if (!valid(x)) throw 0; ask("Import This Backup?", "It replaces everything here. You can undo it for 3 days.", "Import", () => importData(x)); }).catch(() => ask("This File Was Not Imported", "It is not a backup from this app. Your data has not changed.", "Choose File", () => $("#imp").click(), { no: "Close" }));
  e.target.value = "";
});
const saveNote = box => {
  if (!editable()) return;
  const id = box.dataset.id, note = box.value.trim(), r = {}, all = { ...S.reports }, on = { ...all[day] };
  if (note) r.note = note;
  const old = report(day, id).pct; if (old !== undefined) r.pct = old; /* kept from older versions */
  if (Object.keys(r).length) on[id] = r; else delete on[id];
  if (Object.keys(on).length) all[day] = on; else delete all[day];
  S.reports = all; save(); $("#saved").textContent = "Saved";
};
const setsPay = h => ["locked", "fix"].includes(phase(thisMonth())) && [planOf(thisMonth()).items, planOf(thisMonth()).gone || {}].some(x => x[h.id]);
const catchUp = () => { const m = thisMonth(), d = (S.drafts || {})[m]; if (d && phase(m) === "locked" && (d.parts || d.amount !== undefined || d.misses)) { const { parts, amount, misses, ...keep } = d; S.drafts = { ...S.drafts, [m]: keep }; if (!(keep.add || []).length && !(keep.out || []).length) dropDraft(m); save(); } const due = S.habits.filter(h => h.next && h.next.from <= today()); due.forEach(h => { setCadence(h, h.next.cadence); delete h.next; }); if (due.length) save(); };
catchUp();
/* a new item shows where it went */
const added = (h, to) => {
  const m = thisMonth(), how = joining(m) ? "locked" : phase(m), late = to === "now" && committed(m), where = to === "ideas" ? "Ideas" : monthName(to === "next" ? nextMonth() : m);
  if (to === "now" && tab === "today" && !KINDS[view][1](h)) { view = Object.keys(KINDS).find(k => KINDS[k][1](h)); pref("view", view); }
  close(); render(); toast(late && finance() ? how === "locked" ? `Added to track. It can earn in ${monthName(nextMonth())}.` : "Added. Commit the change to earn from it." : `Added to ${where}.`, late && finance() && how !== "locked" && tab === "today" ? "plan" : "", "Open Plan");
};
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id === "addtask") return addTask(e.target);
});
/* a tap never outlines the button it lands on; moving by keyboard still does */
document.addEventListener("pointerdown", () => { document.documentElement.dataset.tap = ""; }, true);
document.addEventListener("keydown", e => { if (e.key === "Tab" || e.key.startsWith("Arrow")) delete document.documentElement.dataset.tap; }, true);
document.addEventListener("keydown", e => {
  if (typing && e.target.name === typing && ["Enter", "Escape"].includes(e.key)) { const was = typing; e.preventDefault(); typing = ""; doneTyping(was); render(); if (was === "group") return; return $(`[data-field=${was}]`).focus(); }
  if (menu && e.key === "Escape") return closeMenu();
  if (menu && ["ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); const x = document.activeElement, to = e.key === "ArrowDown" ? x.nextElementSibling : x.previousElementSibling; if (to && x.dataset.miss) to.focus(); return; }
  if (e.key !== "Escape" || dialog.open) return; if (onForm()) { e.preventDefault(); leaveForm(closePage); } else if (PAGES[tab]) closePage(); else if (shownItem()) closeItem(); });
/* move to the new day at midnight, or on return to the app. A note being typed keeps its day open. */
const newDay = () => {
  const t = today(); if (t === lastToday) return;
  if (day === lastToday) { if (draft && draft.day === day) unlocked = day; else { day = t; unlocked = null; } }
  lastToday = t; catchUp(); save(); render();
};
const atMidnight = () => { const d = new Date(); setTimeout(() => { newDay(); atMidnight(); }, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d + 50); };
atMidnight();
["visibilitychange", "focus", "pageshow"].forEach(x => window.addEventListener(x, () => { if (!document.hidden) newDay(); }, true));

if (!undoable()) pref("undo", ""); /* its days are over */
pref("notices", ""); /* from when a notification could be put off */
if (!KINDS[view]) view = "day";
migrate(); save(); render(); protect();
/* an optional starter.json beside the app fills an empty first run; it holds personal data, so it is not in the repository */
if (fresh || S.sample) fetch("starter.json").then(r => r.ok ? r.json() : null).then(x => { if (!x || !valid(x)) return; if (fresh) { S = x; migrate(); save(); } else starter = x; render(); }).catch(() => {});
if ("serviceWorker" in navigator && location.protocol === "https:" && !location.hostname.endsWith("claude.ai")) {
  /* an installed app can stay open for days, so look for an update on each return and reload once it is ready, but never while something is open or half typed */
  const sw = navigator.serviceWorker; let had = !!sw.controller, ready = false, reg;
  const swap = () => { if (ready && !draft && !PAGES[tab] && !dialog.open) location.reload(); };
  sw.addEventListener("controllerchange", () => { ready = had; had = true; swap(); });
  document.addEventListener("visibilitychange", () => { swap(); if (!document.hidden && reg) reg.update().catch(() => {}); });
  sw.register("sw.js").then(r => { reg = r; }).catch(() => {});
}
})();
