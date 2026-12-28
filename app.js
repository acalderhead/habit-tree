/* Habit Investor: all data lives in this browser's localStorage under one key. */
(() => {
const KEY = "habitTree.v1", VERSION = 35; /* the same number as in sw.js */
const $ = s => document.querySelector(s);
const app = $("#app"), sheet = $("#sheet"), scrim = $("#scrim"), dialog = $("#ask");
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
const isBonus = b => isObj(b) && Object.entries(b).every(([m, x]) => /^\d{4}-\d{2}$/.test(m) && isObj(x) && x.amount >= 0 && Number.isFinite(x.amount) && [x.pct, x.days].every(n => n === undefined || (n > 0 && Number.isFinite(n))));
const isSpans = a => Array.isArray(a) && a.every(p => isObj(p) && isDay(p.from) && optional(p.to, isDay));
const isAreas = a => Array.isArray(a) && a.every(x => isObj(x) && isText(x.name) && optional(x.about, isText));
const isTasks = a => Array.isArray(a) && a.every(t => isItem(t) && isDay(t.from) && optional(t.done, isDay) && optional(t.gone, isDay));
/* An item's weight is how many parts of the month's total it gets. A boost adds half again, so all six settings pay differently. */
/* a weight of 0 tracks an item without paying for it */
const WEIGHTS = [1, 2, 4], CHOICES = [0, ...WEIGHTS], BOOST = 1.5, MAX_BOOSTS = 2;
const isBoosted = parts => !CHOICES.includes(parts);
const weightIn = parts => isBoosted(parts) ? parts / BOOST : parts;
const weightOf = h => h.priority ?? 2;
const isMonth = m => /^\d{4}-\d{2}$/.test(m);
const isParts = o => isObj(o) && Object.entries(o).every(([id, n]) => isId(id) && n >= 0 && Number.isFinite(n));
const isIds = a => Array.isArray(a) && a.every(isId);
/* how many times a month a daily habit, and a weekly one, can be missed at no cost. Anything less often has to be done every time. */
const MISSES = { daily: 5, weekly: 1 }, isMisses = x => isObj(x) && Object.keys(MISSES).every(k => Number.isInteger(x[k]) && x[k] >= 0 && x[k] <= MISSES[k]);
const isPlans = o => isObj(o) && Object.entries(o).every(([m, x]) => isMonth(m) && isObj(x) && isParts(x.items) && isDay(x.on) && optional(x.amount, n => n > 0 && Number.isFinite(n)) && optional(x.tolerance, n => n >= 0 && n <= 50) && optional(x.misses, isMisses));
const isDrafts = o => isObj(o) && Object.entries(o).every(([m, x]) => isMonth(m) && isObj(x) && optional(x.parts, isParts) && optional(x.add, isIds) && optional(x.out, isIds) && optional(x.amount, n => n >= 0 && Number.isFinite(n)) && optional(x.tolerance, n => n >= 0 && n <= 50) && optional(x.misses, isMisses));
const isPaid = p => isObj(p) && Object.entries(p).every(([m, x]) => /^\d{4}-\d{2}$/.test(m) && isObj(x) && Number.isFinite(x.amount) && isDay(x.on));
const isReport = r => isObj(r) && optional(r.note, isText) && optional(r.pct, n => n >= 0 && n <= 100);
const valid = s => isObj(s) && s.v === 1 && isObj(s.log) && Array.isArray(s.groups) && Array.isArray(s.habits)
  && optional(s.title, isText) && optional(s.me, isText) && optional(s.about, isText) && optional(s.finance, x => typeof x === "boolean") && optional(s.tolerance, x => x >= 0 && x <= 50) && optional(s.paid, isPaid) && optional(s.plans, isPlans) && optional(s.scale, x => x === 2) && optional(s.drafts, isDrafts) && optional(s.budget, b => isObj(b) && b.amount > 0 && Number.isFinite(b.amount) && /^\d{4}-\d{2}$/.test(b.through))
  && s.groups.every(g => isItem(g) && optional(g.about, isText) && optional(g.parent, isText) && optional(g.areas, isAreas))
  && s.habits.every(h => isItem(h) && Number.isFinite(h.value) && isDay(h.created)
    && optional(h.past, a => Array.isArray(a) && a.every(p => isObj(p) && isDay(p.to) && Number.isFinite(p.value)))
    && optional(h.kind, x => x === "okr") && optional(h.cadence, x => x in CADENCE) && optional(h.spans, isSpans) && optional(h.tasks, isTasks) && optional(h.finished, x => x === "" || isDay(x)) && optional(h.bonus, isBonus) && optional(h.priority, x => [0, 1, 2, 3, 4].includes(x)) && optional(h.boost, x => isText(x) && /^\d{4}-\d\d$/.test(x))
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
const ask = (text, label, yes, danger) => {
  onYes = yes; dialog.className = "";
  dialog.innerHTML = `<p>${esc(text)}</p><div class="btns">${yes ? `<button class="btn" type="button" data-a="no">Cancel</button>` : ""}<button class="btn p${danger ? " bad" : ""}" type="button" data-a="yes">${esc(label || "OK")}</button></div>`;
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
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { ask("This change could not be saved. Export a backup from Settings."); } };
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
const setValue = (h, v) => {
  const y = add(today(), -1), past = h.past || [];
  if (v !== h.value && h.created <= y && !past.some(p => p.to === y)) h.past = [...past, { to: y, value: h.value }];
  h.value = v;
};
/* ---------- bonuses ---------- */
/* finance mode off hides every amount and changes none of them */
const finance = () => S.finance !== false;
/* S.plans holds { "YYYY-MM": { amount?, misses, items: { habitId: parts }, on } }, one for each month committed to. Months before the first plan follow the amounts older versions stored. */
const thisMonth = () => today().slice(0, 7);
const nextMonth = () => add(thisMonth() + "-28", 7).slice(0, 7);
const monthName = m => fmt(m + "-01", { month: "long" });
const planOf = m => (S.plans || {})[m];
const firstPlan = () => Object.keys(S.plans || {}).sort()[0] || "9999-99";
const lastPlan = (m, test = () => true) => { const k = Object.keys(S.plans || {}).filter(x => x < m && test(S.plans[x])).sort().pop(); return k && S.plans[k]; };
/* misses allowed in month m: its plan's, or the plan's before it */
const missesIn = m => ((planOf(m) || {}).misses ? planOf(m) : lastPlan(m, p => p.misses) || {}).misses || { daily: 3, weekly: 0 };
/* h.bonus holds { "YYYY-MM": { amount } }. An entry applies from its month until the next entry. */
const goalOn = (h, k) => { const m = Object.keys(h.bonus || {}).filter(x => x <= k.slice(0, 7)).sort().pop(); return m ? h.bonus[m] : null; };
/* a month pays only what its plan holds. Until it is committed to, it pays nothing, and committing later counts what was already done. */
const bonusOn = (h, k) => {
  const b = goalOn(h, k), m = k.slice(0, 7); if (!b || !b.amount) return null;
  const p = planOf(m); return m < firstPlan() || (p && p.amount && h.id in p.items) ? b : null;
};
/* An item at 0 is only tracked in month m: it can be punched, but nothing waits on it. A month without a plan follows the item's own weight. */
const onlyTracked = (h, m) => finance() && (planOf(m) ? planOf(m).items[h.id] : m >= thisMonth() ? weightOf(h) : 1) === 0;
/* how many times earn the full amount in the month of k */
const timesIn = (h, m) => cadence(h) === "daily" ? daysIn(m + "-01") : periodsIn(h, m).length;
const fullCount = (h, k, misses = missesIn(k.slice(0, 7))) => Math.max(1, timesIn(h, k.slice(0, 7)) - (misses[cadence(h)] || 0));
/* only the first check-off in a week, 2 weeks or month counts */
const counts = (h, k) => { if (!done(k, h.id)) return false; if (cadence(h) === "daily") return true; for (let d = add(k, -1); period(h, d) === period(h, k); d = add(d, -1)) if (done(d, h.id)) return false; return true; };
const countTo = (h, k, m = k.slice(0, 7)) => { let n = 0; for (let d = LENGTH[cadence(h)] ? add(m + "-01", -13) : m + "-01"; d <= k; d = add(d, 1)) if (counts(h, d) && home(h, d) === m) n++; return n; };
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
const bonusTo = (h, k, n) => { const b = bonusOn(h, k); return b ? payTo(b.amount, fullCount(h, k), n) : 0; };
/* A project's part of the month is split evenly over the tasks on its list that month, leaving out those finished earlier. Without tasks, marking it complete pays the whole part. */
const monthTasks = (h, m) => (h.tasks || []).filter(t => t.from.slice(0, 7) <= m && !(t.done && t.done < m + "-01") && (!t.gone || t.gone.slice(0, 7) > m || (t.done && t.done <= t.gone)))
  .sort((a, b) => (a.done || "9") < (b.done || "9") ? -1 : (a.done || "9") > (b.done || "9") ? 1 : 0);
const lastBefore = m => add(m + "-01", -1);
/* still something to do in month m: not complete before it, and not out of tasks */
const openIn = (h, m) => !complete(h, lastBefore(m)) && (monthTasks(h, m).length > 0 || !(h.tasks || []).some(t => !t.gone));
const projectTo = (h, k) => {
  const b = bonusOn(h, k), m = k.slice(0, 7); if (!b || !openIn(h, m)) return 0;
  if (complete(h, k)) return b.amount;
  const list = monthTasks(h, m); return list.length ? payTo(b.amount, list.length, list.filter(t => taskDone(t, k)).length) : 0;
};
/* what one task pays, or paid */
const taskPay = (h, t) => {
  const b = bonusOn(h, day), list = monthTasks(h, day.slice(0, 7)), n = list.filter(x => taskDone(x, day)).length; if (!b || !list.includes(t)) return null;
  const i = taskDone(t, day) ? list.indexOf(t) : n; if (i === n && complete(h, day)) return null;
  return cents(payTo(b.amount, list.length, i + 1) - payTo(b.amount, list.length, i));
};
const earnedOn = (h, k) => {
  if (isOkr(h)) return cents((done(k, h.id) ? valueOn(h, k) : 0) + (bonusOn(h, k) ? projectTo(h, k) - (k.slice(8) === "01" ? 0 : projectTo(h, add(k, -1))) : 0));
  if (!done(k, h.id)) return 0; const m = home(h, k), first = m + "-01", n = bonusOn(h, first) && counts(h, k) ? countTo(h, k, m) : 0; return cents(valueOn(h, k) + (n ? bonusTo(h, first, n) - bonusTo(h, first, n - 1) : 0));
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
    const items = Object.fromEntries(S.habits.filter(h => (goalOn(h, b.through + "-01") || {}).amount).map(h => [h.id, h.boost === b.through ? 4.5 : weightOf(h)]));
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
  if (b && !(S.plans || {})[b.through] && candidates(b.through).length) commit(b.through);
};

/* ---------- planning a month ---------- */
/* S.drafts holds { "YYYY-MM": { amount?, misses?, parts?, add?, out? } }: only what was changed since the plan, or since the month before. Nothing counts until it is committed. */
const asOf = m => m === thisMonth() ? today() : m > thisMonth() ? m + "-01" : `${m}-${daysIn(m)}`;
const candidates = m => S.habits.filter(h => shares(h, asOf(m)));
const committed = m => { const p = planOf(m); return !!p && (!finance() || !!p.amount); };
/* what could be planned: a finished month takes only what was active in it */
const plannable = (h, m) => shares(h, asOf(m)) || (m >= thisMonth() && !h.archived && groupLive(h, today()) && (!isOkr(h) || openIn(h, m)));
const treeOrder = hs => groups(true).flatMap(g => hs.filter(h => h.groupId === g.id).sort((a, b) => a.order - b.order));
const draftOf = m => {
  const d = (planOpen(m) && (S.drafts || {})[m]) || {}, p = planOf(m), pool = candidates(m), out = d.out || [], plus = d.add || [];
  const hs = treeOrder(S.habits.filter(h => !out.includes(h.id) && ((pool.includes(h) && (!p || h.id in p.items)) || (plus.includes(h.id) && plannable(h, m)))));
  const parts = hs.map(h => (d.parts || {})[h.id] ?? (p ? p.items[h.id] : undefined) ?? weightOf(h));
  const before = lastPlan(m, x => x.amount), amount = d.amount ?? (p && p.amount) ?? (before ? before.amount : candidates(thisMonth()).reduce((t, h) => t + (bonusOn(h, today()) || { amount: 0 }).amount, 0));
  const x = { m, p, hs, parts, out, amount: cents(amount), misses: d.misses || missesIn(m), amounts: split(amount, parts), waiting: p ? pool.filter(h => !hs.includes(h) && !out.includes(h.id)) : [] };
  /* what was committed keeps its amounts, even if they were split by an older method */
  if (p && !changed(x)) x.amounts = hs.map(h => (goalOn(h, m + "-01") || { amount: 0 }).amount);
  return x;
};
const itemsOf = x => Object.fromEntries(x.hs.map((h, i) => [h.id, x.parts[i]]));
const changed = x => { const list = o => JSON.stringify(Object.entries(o).sort()); return !!x.p && (x.amount !== (x.p.amount || 0) || list(x.misses) !== list(missesIn(x.m)) || list(itemsOf(x)) !== list(x.p.items)); };
const dropDraft = m => { const all = { ...S.drafts }; delete all[m]; if (Object.keys(all).length) S.drafts = all; else delete S.drafts; };
const setDraft = (m, patch) => { S.drafts = { ...S.drafts, [m]: { ...(S.drafts || {})[m], ...patch } }; const x = draftOf(m); if (x.p && !changed(x) && !x.out.length) dropDraft(m); save(); };
/* put an item in the draft, or take it out */
const stage = (m, id) => {
  const has = () => draftOf(m).hs.some(h => h.id === id), was = has(), d = (S.drafts || {})[m] || {}, rest = a => (a || []).filter(x => x !== id), out = rest(d.out), plus = rest(d.add);
  S.drafts = { ...S.drafts, [m]: { ...d, out, add: plus } };
  if (has() === was) (was ? out : plus).push(id);
  setDraft(m, { out, add: plus });
};
const commit = m => {
  const x = draftOf(m), now = thisMonth(), pool = candidates(m);
  x.hs.forEach((h, i) => {
    h.bonus = { ...h.bonus, [m]: { amount: x.amounts[i] } };
    if (weightIn(x.parts[i]) !== weightOf(h)) h.priority = weightIn(x.parts[i]); /* the weight carries over to the next month, a boost does not */
    if (!pool.includes(h)) setStart(h, m === now ? today() : m + "-01");
  });
  /* items taken out are paused when the month starts, or now */
  if (m >= now) S.habits.filter(h => x.out.includes(h.id)).forEach(h => endSpan(h, m > now ? lastBefore(m) : done(today(), h.id) ? today() : add(today(), -1)));
  S.plans = { ...S.plans, [m]: { ...(x.amount ? { amount: x.amount } : {}), misses: x.misses, items: itemsOf(x), on: today() } };
  dropDraft(m);
};
/* what the month would have earned so far if the draft were committed */
const trial = m => { const real = S; S = JSON.parse(JSON.stringify(S)); try { commit(m); return cents(earnedIn(m)); } finally { S = real; } };
/* finished months with check-offs and no plan, after planning began */
const missed = () => { const now = thisMonth(), first = firstPlan(); return [...new Set(Object.keys(S.log).filter(k => S.log[k].length).map(k => k.slice(0, 7)))].filter(m => m > first && m < now && !committed(m) && !paidOn(m)).sort(); };
/* a finished month is history, unless it was used without a plan and is not paid yet */
const planOpen = m => m >= thisMonth() || missed().includes(m);
/* what checking off a habit pays on the day on screen, or paid */
const payFor = h => {
  if (isOkr(h)) { const b = bonusOn(h, day); return b && openIn(h, day.slice(0, 7)) ? b.amount : null; }
  const at = donePeriod(h, day), m = home(h, day), first = m + "-01"; if (!bonusOn(h, first) && !h.value) return null;
  if (at) return earnedOn(h, at);
  const n = countTo(h, day, m); return cents(valueOn(h, day) + bonusTo(h, first, n + 1) - bonusTo(h, first, n));
};
const monthStats = (k, all = S.habits) => {
  const hs = all.filter(h => !isOkr(h)); let got = 0;
  for (let d = k.slice(0, 8) + "01"; d <= k; d = add(d, 1)) hs.forEach(h => { if (done(d, h.id)) got += valueOn(h, d); });
  hs.forEach(h => { got += bonusTo(h, k, monthCount(h, k)); });
  const okrs = all.filter(h => isOkr(h) && bonusOn(h, k)); okrs.forEach(h => { got += projectTo(h, k); });
  return { got, pool: [...hs, ...okrs].reduce((t, h) => { const b = bonusOn(h, k); return t + (b && shares(h, k) ? b.amount : 0); }, 0),
    pace: hs.reduce((t, h) => t + (activeOn(h, k) && liveOn(h, k) ? bonusTo(h, k, expected(h, k)) : 0), 0)
      + okrs.reduce((t, h) => { const first = k.slice(0, 8) + "01", from = activeFrom(h, k); return t + (shares(h, k) && activeOn(h, k) ? bonusOn(h, k).amount * (dayNumber(k) - dayNumber(from > first ? from : first)) / daysIn(k) : 0); }, 0) };
};
/* S.paid holds { "YYYY-MM": { amount, on } }. A paid month is history: nothing in it can be edited. One that was paid in an older version and earned more afterward still owes the difference. */
const paidOn = m => !!(S.paid || {})[m];
const earnedIn = m => monthStats(m === thisMonth() ? today() : `${m}-${daysIn(m)}`).got;
const owed = m => { const x = Math.round((earnedIn(m) - ((S.paid || {})[m] || { amount: 0 }).amount) * 100) / 100; return x > 0 ? x : 0; };
const payMonth = m => { S.paid = { ...S.paid, [m]: { amount: cents(earnedIn(m)), on: today() } }; save(); };
/* the last day a month can still earn: its last week, or 2 weeks, may run into the next month */
const closesOn = m => S.habits.filter(h => !isOkr(h) && LENGTH[cadence(h)] && bonusOn(h, m + "-01")).reduce((day, h) => { const s = periodsIn(h, m).pop(), e = add(s, LENGTH[cadence(h)] - 1); return e > day ? e : day; }, `${m}-${daysIn(m)}`);
const payable = m => today() > closesOn(m);
/* weeks, 2 weeks and months kept in the month of k, out of those that belong to it. A period is owed if the habit is active when it ends. */
const groupLive = (h, k) => { const g = S.groups.find(x => x.id === h.groupId) || {}; return liveOn(g, k) && liveOn(parentOf(g) || {}, k); };
const keptStats = k => {
  const m = k.slice(0, 7), to = closing(k);
  let n = 0, of = 0;
  S.habits.filter(h => !isOkr(h) && !isDaily(h) && !onlyTracked(h, m)).forEach(h => periodsIn(h, m).forEach(s => {
    const e = LENGTH[cadence(h)] ? add(s, LENGTH[cadence(h)] - 1) : m + "-" + daysIn(s); let hit = false;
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
const isDue = k => h => isDaily(h) && !onlyTracked(h, k.slice(0, 7));
const dayStats = k => {
  const hs = habitsOn(k), due = hs.filter(isDue(k)), n = due.filter(h => done(k, h.id)).length, got = hs.reduce((t, h) => t + earnedOn(h, k), 0);
  const left = () => due.filter(h => !done(k, h.id)).reduce((t, h) => { const c = countTo(h, k); return t + valueOn(h, k) + bonusTo(h, k, c + 1) - bonusTo(h, k, c); }, 0);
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
  const first = k.slice(0, 8) + "01", from = activeFrom(h, k) > first ? activeFrom(h, k) : first;
  return Math.max(0, dayNumber(k) - dayNumber(from) + (done(k, h.id) ? 1 : 0)) * fullCount(h, k) / daysIn(k);
};
const status = (h, k) => {
  if (!activeOn(h, k)) return "off";
  if (isOkr(h)) {
    if (complete(h, k)) return "full"; if (!h.due) return "open";
    return k > h.due ? "late" : daysLeft(h, k) <= 7 ? "risk" : "on";
  }
  return ["on", "risk"][misses(h, k)] || "late";
};
const groupStatus = hs => {
  const a = hs.map(h => ({ on: 2, full: 2, open: 2, risk: 1, late: 0 })[status(h, day)]).filter(x => x !== undefined), avg = a.reduce((t, x) => t + x, 0) / a.length;
  return !a.length ? "off" : avg >= 1.5 ? "on" : avg >= 0.75 ? "risk" : "late";
};
const streak = (id, k = today()) => { let n = 0; if (!(id ? done(k, id) : (S.log[k] || []).length)) k = add(k, -1); while (id ? done(k, id) : (S.log[k] || []).length) { n++; k = add(k, -1); } return n; };
const editable = () => !paidOn(day.slice(0, 7)) && (day === today() || unlocked === day);
const saysPaid = m => { toast(`${monthName(m)} is paid, so it can't change.`); return true; };
/* true, with the reason on screen, when the day cannot be changed. A week at a month's edge can belong to a paid month. */
const refuse = h => {
  const m = [day.slice(0, 7), h && !isOkr(h) ? home(h, day) : ""].find(paidOn); if (m) return saysPaid(m);
  if (!editable()) { toast("This day is locked.", "unlock", "Edit Day"); return true; }
  return false;
};

/* ---------- pieces ---------- */
/* a row of choices with one chosen. A third value of true underlines one where something is due. */
const pick = (name, label, options, value) => `<div class="pick" role="group" aria-label="${label}">${options.map(([v, text, due]) => `<button type="button" data-pick="${name}" data-v="${v}" aria-pressed="${v === value}"${due ? ` aria-label="${text}, due soon"` : ""}>${due ? `<u>${text}</u>` : text}</button>`).join("")}</div>`;
const icon = d => `<svg viewBox="0 0 20 20"><path d="${d}"/></svg>`;
const LEFT = icon("M12 4l-6 6 6 6"), RIGHT = icon("M8 4l6 6-6 6"), UP = icon("M5 12l5-5 5 5"), DOWN = icon("M6 8l4 4 4-4");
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
  const weeks = all ? allWeeks() : YEAR;
  const t = today(), begin = firstDay(), start = add(weekStart(t), -7 * (weeks - 1)); let h = "", months = "", lines = "";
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
    h += `<button type="button" data-day="${k}" class="${edge}" style="background:${lvl(r)}" title="${label}" aria-label="${label}" ${k < begin ? "disabled" : ""}></button>`;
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
  const from = add(weekStart(today()), -7 * (weeks - 1)), first = dayNumber(from), sums = Array(weeks).fill(0), days = earnDays().filter(k => k >= from);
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

/* daily habits done and due on each day of the week, up to yesterday, because today is not over */
const weekdays = () => {
  const list = Array.from({ length: 7 }, () => ({ n: 0, of: 0 })), t = today();
  for (let k = loggedDays()[0] || t; k < t; k = add(k, 1)) { const x = list[parse(k).getDay()]; habitsOn(k).filter(isDue(k)).forEach(h => { x.of++; if (done(k, h.id)) x.n++; }); }
  return list;
};
const weekdaySheet = () => {
  open = { type: "weekday" };
  const list = weekdays(), rate = x => x.of ? x.n / x.of : 1, low = Math.min(...list.map(rate)), worst = list.filter(x => rate(x) === low), name = i => fmt(add("1970-01-04", i), { weekday: "long" });
  /* a day is named only once every day has come up, and only if it stands alone */
  const all = list.every(x => x.of), most = all && worst.length === 1;
  show(`<div class="shd"><h2>Days You Miss Most</h2>${X_BTN}</div><p class="tip">${most ? `You miss ${name(list.indexOf(worst[0]))} most.` : all ? "No single day stands out." : "This fills in after a full week."} These are your daily habits, done out of due.</p>
  <ul class="wd">${list.map((x, i) => `<li${most && x === worst[0] ? ` class="low"` : ""}><span>${name(i).slice(0, 3)}</span><div class="bar"><i style="width:${x.of ? x.n / x.of * 100 : 0}%"></i></div><span>${x.n} of ${x.of}</span></li>`).join("")}</ul>`);
};

/* ---------- lists as trees ---------- */
const isSel = (type, id) => sel.type === type && sel.id === id;
/* a group's items by cadence, then projects */
const RANK = ["daily", "weekly", "biweekly", "monthly"];
const inOrder = list => { const rank = h => isOkr(h) ? 9 : RANK.indexOf(cadence(h)); return [...list].sort((a, b) => rank(a) - rank(b) || a.order - b.order); };
/* Each group is a tree: its habits, then the groups inside it, then its projects. side() fills the right of a group's name, and row() draws an item. */
const trees = (hs, row, side = () => "") => topGroups(true).map(g => {
  const all = inGroup(g, hs), own = inOrder(hs.filter(h => h.groupId === g.id)); if (!all.length) return "";
  const head = (x, list) => `<button type="button" data-g="${x.id}">${esc(x.name)}</button>${side(list)}`;
  const subs = subsOf(g).map(x => [x, hs.filter(h => h.groupId === x.id)]).filter(x => x[1].length).map(([x, list]) => `<div class="branch"><div class="sg">${head(x, list)}</div><div class="kids">${inOrder(list).map(row).join("")}</div></div>`).join("");
  return `<div class="tree"><div class="g">${head(g, all)}</div><div class="kids">${own.filter(h => !isOkr(h)).map(row).join("")}${subs}${own.filter(isOkr).map(row).join("")}</div></div>`;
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
/* whole days left after k: to the end of the week or month, or to a project's due date */
const daysLeft = (h, k) => { if (isOkr(h)) return h.due ? dayNumber(h.due) - dayNumber(k) : Infinity; let n = 0; for (let d = add(k, 1); period(h, d) === period(h, k); d = add(d, 1)) n++; return n; };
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
const taskAmount = (h, t) => { const x = finance() ? taskPay(h, t) : null; return x === null ? "" : money(x); };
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
    const tasks = nodeTasks(h), all = holes(h), when = soon ? leftText(h, day) : h.due && !complete(h, day) ? `Due ${short(h.due)}` : complete(h, day) ? "Complete" : between ? "Project" : "", note = `<span class="m${soon ? " soon" : ""}">${when}</span>`;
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
const punchTab = () => {
  const now = day === today(), on = onPunch(), [name, test, what] = KINDS[view], hs = on.filter(test), dow = parse(day).getDay(), all = counted(hs).flatMap(holes), n = all.filter(Boolean).length, month = day.slice(0, 7), extra = hs.filter(isExtra).flatMap(holes);
  const load = starter ? `<div class="none"><p>${esc(starter.title || "Your plan")} is ready to replace the sample.</p><button class="btn p" type="button" data-a="starter">Load ${esc(starter.title || "Plan")}</button></div>` : "";
  if (!S.habits.some(h => !h.archived) && !Object.keys(S.log).length) return `${load}<div class="none empty"><b>No Habits Yet</b><p>What you add stays on this device.</p><button class="btn p" type="button" data-a="newhabit">Add a Habit</button><button class="btn" type="button" data-a="import">Import Backup</button></div><input type="file" id="imp" accept=".json,.txt,application/json,text/plain" hidden>`;
  /* the money bar follows the view: today for daily habits, the month so far for the rest */
  const pays = view === "day" ? hs.map(h => ({ on: done(day, h.id), pay: payFor(h) || 0 })) : [], sum = list => list.reduce((t, x) => t + x.pay, 0), m = view === "day" ? 0 : monthStats(day, S.habits.filter(test));
  const got = m ? m.got : sum(pays.filter(x => x.on)), could = m ? m.pool : sum(pays);
  const flag = k => now && on.some(h => KINDS[k][1](h) && dueSoon(h, day)), year = day.slice(0, 4) === today().slice(0, 4) ? {} : { year: "numeric" };
  const date = fmt(day, { weekday: year.year ? "short" : "long", month: "long", day: "numeric", ...year });
  const heads = { day: () => `<span></span>${[..."SMTWTFS"].map((d, i) => `<i class="${i === dow ? "now" : ""}">${d}</i>`).join("")}`, week: () => `<span>Week of</span>${[-3, -2, -1, 0].map(i => `<i class="${i ? "" : "now"}">${+add(weekStart(day), 7 * i).slice(8)}</i>`).join("")}`, projects: () => `<span></span><i class="now"></i>`, all: () => `<span></span><span></span><i class="now"></i>` }[view]();
  const unplanned = now && !S.sample && !committed(month) && candidates(month).length;
  return `${load}${arrows("data-go", ["Day before", day > firstDay()], ["Day after", !now], `<button type="button" class="d" data-a="calendar" aria-label="${date}. Open the calendar"><b>${date}</b>${DOWN}</button>`, `<button type="button" class="back" data-a="today" aria-label="Back to today" ${now ? "disabled" : ""}>${TO_NOW}</button>`)}
  ${all.length || !extra.length ? meter(view === "day" ? "count" : "", n, `of ${all.length}`, "Done", all.length ? n / all.length : 0, segments(n, all.length, extra)) : meter("", extra.filter(Boolean).length, `of ${extra.length}`, "Tracked", 0, segments(0, 0, extra))}
  ${hasMoney() ? meter(view === "day" ? "day" : view === "all" ? "month" : "", money(got), `of ${money(could)}`, view === "day" ? "Earned" : `Earned in ${monthName(month)}`, could ? got / could : 0) : ""}
  ${pick("view", "Show", Object.entries(KINDS).map(([k, x]) => [k, x[0], (k === "week" || k === "projects") && flag(k)]), view)}
  ${hs.length ? `<div id="today" class="tb v-${view}${editable() ? "" : " shut"}" style="--dow:${dow};--c${dow}:28px;--aw:${fitAmounts(hs.map(h => payFor(h) || 0))}px"><div class="r hl"><i></i></div><div class="r cols">${heads}<span>${finance() ? "Pays" : ""}</span></div>${trees(hs, punchRow, list => `<span class="m n">${counted(list).length ? tally(counted(list)) : ""}</span>`)}</div>`
    : `<div id="today" class="none"><b>No ${what}${now ? " Yet" : " on This Day"}</b>${!now ? `<p>New ${what.toLowerCase()} are added from today.</p>` : `${view === "projects" ? "<p>A project is something you finish, split into small tasks.</p>" : ""}<button class="btn p" type="button" data-a="newhabit" ${view === "projects" ? 'data-k="okr"' : ""}>${view === "projects" ? "Add a Project" : "Add a Habit"}</button>`}</div>`}
  ${unplanned ? `<div class="none ask"><p>${monthName(month)} has no plan yet. ${finance() ? firstPlan() === "9999-99" && hasMoney() ? "Commit to one to fix its amounts." : "Punch as usual. It earns once you commit." : "Commit to what you will work on."}</p><button class="btn p" type="button" data-a="plan" data-m="${month}">Plan ${monthName(month)}</button></div>` : ""}`;
};

/* Text sits in a locked field with a pencil, so unlocking it moves nothing. A check, Enter, or any other tap locks it again. */
let typing = "";
/* the open menu of misses, "daily" or "weekly". The next tap picks from it, opens the other one, or closes it. */
let menu = "";
const openMenu = k => { menu = k; render(); $(".menu [aria-pressed=true]").focus({ preventScroll: true }); };
const closeMenu = () => { const k = menu; menu = ""; render(); $(`[data-drop=${k}]`).focus({ preventScroll: true }); };
const field = (name, value, label, more = "") => { const on = typing === name; return `<span class="ed"><input name="${name}" value="${esc(value)}" aria-label="${label}" autocomplete="off" ${more} ${on ? "" : `readonly tabindex="-1"`}><button type="button" ${on ? `data-a="typed" aria-label="Done"` : `data-field="${name}" aria-label="Edit ${label}"`}>${on ? CHECK : PENCIL}</button></span>`; };
/* an amount is changed from its dollars, so the cursor starts before the cents */
const typeIn = name => { typing = name; render(); const x = $(`[name=${name}]`), at = /\.\d\d$/.test(x.value) ? x.value.length - 3 : x.value.length; x.focus(); x.setSelectionRange(at, at); };
/* ---------- Plan: where a month is set up and committed to ---------- */
let planView = "month";
const weightText = parts => `${weightIn(parts)}×${isBoosted(parts) ? ", boosted" : ""}`;
/* a finished month: what was in it, and what each item earned */
const pastOf = m => {
  const k = `${m}-${daysIn(m)}`, p = planOf(m), got = h => cents(monthStats(k, [h]).got), hs = treeOrder(S.habits.filter(h => p ? h.id in p.items : (bonusOn(h, k) && shares(h, k)) || got(h) > 0));
  return { m, p, hs, out: [], waiting: [], parts: hs.map(h => p ? p.items[h.id] : null), amounts: hs.map(got), amount: p ? p.amount || 0 : cents(monthStats(k).pool), misses: missesIn(m) };
};
/* waiting to start: nothing running and nothing planned, and not finished */
const isIdea = h => !h.archived && groupLive(h, today()) && !openSpan(h) && !(isOkr(h) && complete(h, today()));
const freq = h => isOkr(h) ? "Project" : CADENCE[cadence(h)][0];
/* a name in the plan, with how often it is due under it */
const planName = h => `<button type="button" class="nm" data-h="${h.id}">${esc(h.name)}<small>${freq(h)}</small></button>`;
const ideaRow = x => h => { const on = x.hs.includes(h); return `<div class="r">${planName(h)}<button type="button" class="mk" data-stage="${h.id}" aria-pressed="${on}" aria-label="${esc(h.name)} in ${monthName(x.m)}">${bx(on)}</button></div>`; };
const NEW_BTN = '<button class="btn p" type="button" data-a="newhabit">Add an Item</button>';
const planList = x => {
  const can = planOpen(x.m), name = monthName(x.m), i = h => x.hs.indexOf(h), pay = finance();
  if (planView === "ideas") {
    const hs = S.habits.filter(h => can && plannable(h, x.m) && (isIdea(h) || x.out.includes(h.id)));
    return hs.length ? `<div class="tb ideas"><div class="r cols"><span></span><span>In ${name}</span></div>${trees(hs, ideaRow(x))}</div>` : `<div class="none"><b>${can ? "No Ideas Yet" : `${name} Is Over`}</b><p>${can ? "Save a habit or project here for later." : "Ideas go into this month or the next."}</p>${can ? NEW_BTN : ""}</div>`;
  }
  const row = h => { const parts = x.parts[i(h)], amount = x.amounts[i(h)], off = can ? "" : "disabled", label = esc(h.name);
    return `<div class="r">${planName(h)}${pay ? `${CHOICES.map(w => `<button type="button" class="wt" data-wt="${h.id}" data-v="${w}" ${off} aria-pressed="${parts !== null && weightIn(parts) === w}" aria-label="${label}, weight ${w}"></button>`).join("")}${parts === 0 ? "<i></i>" : `<button type="button" class="wt bo" data-wt="${h.id}" data-v="boost" ${off} aria-pressed="${!!parts && isBoosted(parts)}" aria-label="Boost ${label}"></button>`}<span class="amt" data-amt="${h.id}">${parts !== 0 && (x.amount || !can) ? money(amount) : ""}</span>` : ""}</div>`; };
  const side = hs => pay && (x.amount || !can) ? `<span class="m n">${money(hs.reduce((t, h) => t + x.amounts[i(h)], 0))}</span>` : "";
  return `${x.hs.length ? `<div class="tb ${pay ? "weights" : "plain"}${can ? "" : " shut"}" style="--aw:${fitAmounts(x.amounts)}px"><div class="r cols">${pay ? `<span>Weight</span>${CHOICES.map(w => `<i>${w}×</i>`).join("")}<i class="bo">Boost</i><span>${can ? "Up To" : "Earned"}</span>` : "<span>In This Plan</span>"}</div>${trees(x.hs, row, side)}</div>`
    : `<div class="none"><b>Nothing in ${name}${can ? " Yet" : ""}</b>${can ? `<p>Open Ideas to put something in, or add something new.</p>${NEW_BTN}` : ""}</div>`}
  ${x.waiting.length ? `<div class="tb ideas wait"><div class="r cols"><span>Not in This Plan</span><span>In ${name}</span></div>${trees(x.waiting, ideaRow(x))}</div>` : ""}
  ${pay && can && !x.amount ? `<p class="tip">Not using money? <button class="lk" type="button" data-pick="finance" data-v="off">Turn Off Finance Mode</button></p>` : ""}`;
};
/* what a commit would change, or when the month was settled */
const planFoot = x => {
  const { m, p } = x, now = thisMonth(), ok = committed(m), line = t => `<p>${t}</p>`;
  if (!planOpen(m)) { const paid = (S.paid || {})[m]; return paid ? line(`Paid on ${fmt(paid.on, { month: "long", day: "numeric" })}`) : finance() && owed(m) ? line("Not paid yet") : ""; }
  if (ok && !changed(x) && !x.out.length) return line(`Committed on ${fmt(p.on, { month: "long", day: "numeric" })}`);
  if (!x.hs.length && !ok) return "";
  const pool = candidates(m), fresh = x.hs.filter(h => !pool.includes(h)).length, gone = x.out.length, was = ok && finance() && m <= now ? cents(earnedIn(m)) : 0, will = was || (!ok && finance() && m <= now && x.amount) ? trial(m) : 0;
  const note = `${x.hs.length} ${x.hs.length === 1 ? "item" : "items"}${fresh ? `, ${fresh} starting` : ""}${gone ? `, ${gone} left out` : ""}`, money_ = was === will ? "" : ok ? `Earned so far: ${money(was)} becomes ${money(will)}` : `Done so far earns ${money(will)}`;
  return `${money_ ? line(money_) : ""}<div class="fl"><span>${note}</span>${ok ? `<button type="button" class="lk" data-a="discard">Undo Changes</button>` : ""}</div><button class="btn p" type="button" data-a="commit">${ok ? "Commit Changes" : `Commit to ${monthName(m)}`}</button>`;
};
const planData = () => planOpen(planMonth) ? draftOf(planMonth) : pastOf(planMonth);
/* a label at the left and its value at the right, as tall as a bar in Punch Card */
const set = (label, note, value) => `<div class="mt set"><span class="nm">${label}${note ? `<small>${note}</small>` : ""}</span>${value}</div>`;
const planningTab = () => {
  const now = thisMonth(), first = firstDay().slice(0, 7), last = nextMonth(); if (!planMonth || planMonth < first || planMonth > last) planMonth = now;
  const m = planMonth, x = planData(), can = planOpen(m), days = daysIn(m + "-01"), got = can ? 0 : cents(earnedIn(m));
  return `${arrows("data-mo", ["Month before", m > first], ["Month after", m < last], `<button type="button" class="d" data-a="months" aria-label="${fmt(m + "-01", { month: "long", year: "numeric" })}. Choose a month"><b>${fmt(m + "-01", { month: "long", year: "numeric" })}</b>${DOWN}</button>`, `<button type="button" class="back${m > now ? " flip" : ""}" data-pm="${now}" aria-label="Back to this month" ${m === now ? "disabled" : ""}>${TO_NOW}</button>`)}
  ${finance() ? set(can ? `Total for ${monthName(m)}` : `Earned in ${monthName(m)}`, "", can ? field("total", x.amount ? money(x.amount) : "", `Total for ${monthName(m)}`, `inputmode="decimal" placeholder="$0.00"`) : `<span>${money(got)} <span class="m">of ${money(x.amount)}</span></span>`) : ""}
  ${set("Misses Allowed", "", `<span class="misses">${Object.keys(MISSES).map(k => { const text = `<span>${x.misses[k]} ${CADENCE[k][0]}</span>`; return can ? `<span class="drop"><button class="ed" type="button" data-drop="${k}" aria-haspopup="true" aria-expanded="${menu === k}" aria-label="Misses allowed, ${k} habits: ${x.misses[k]}">${text}${PENCIL}</button>${menu === k ? `<span class="menu" role="group" aria-label="Misses allowed, ${k} habits">${Array.from({ length: MISSES[k] + 1 }, (_, n) => `<button type="button" data-miss="${n}" aria-pressed="${n === x.misses[k]}">${n}</button>`).join("")}</span>` : ""}</span>` : text; }).join("")}</span>`)}
  ${pick("plan", "Show", [["month", "Plan"], ["ideas", "Ideas"]], planView)}<div id="plist">${planList(x)}</div>`;
};
/* while the total is being typed, everything around the field follows it */
const paintPlan = () => { const x = planData(); $("#plist").innerHTML = planList(x); paintFoot(x); };
const paintFoot = x => { const foot = $("#pfoot"), html = tab === "month" ? planFoot(x || planData()) : ""; foot.innerHTML = html; foot.hidden = !html; document.body.style.setProperty("--foot", `${html ? foot.offsetHeight : 0}px`); };

/* ---------- Dashboard and Settings ---------- */
const row = (label, action, note = "") => `<button class="lnk" type="button" data-a="${action}"><span>${label}</span><span class="m">${note}</span>${RIGHT}</button>`;
const progressTab = () => {
  if (!S.habits.length) return `<div class="none"><b>No Progress Yet</b><p>Your progress shows here once you add a habit.</p></div>`;
  const m = monthStats(day), kept = keptStats(day), proj = projectStats(day), ever = h => !h.spans || h.spans.length, repeats = S.habits.some(h => !isOkr(h) && !isDaily(h) && ever(h)), projects = S.habits.some(h => isOkr(h) && ever(h));
  const share = (a, b) => b ? a / b : 0, to = (label, action) => `<button class="lk" type="button" data-a="${action}">${label}</button>`, left = daysIn(day) - +day.slice(8);
  return `<div class="sh"><h2>${monthName(day.slice(0, 7))}</h2><span>${day !== today() ? `As of ${short(day)}` : left ? `${left} ${left === 1 ? "day" : "days"} left` : "Last day"}</span></div>
    ${hasMoney() ? meter("month", money(m.got), `of ${money(m.pool)}`, "Earned", share(m.got, m.pool), "", share(m.pace, m.pool)) : ""}
    ${repeats ? meter("kept", kept.n, `of ${kept.of}`, to("Weekly", "month"), share(kept.n, kept.of), segments(kept.n, kept.of)) : ""}
    ${projects ? meter("projects", proj.n, `of ${proj.of}`, to("Projects", "projects"), share(proj.n, proj.of), segments(proj.n, proj.of)) : ""}
  <div class="sh"><h2>Activity</h2><span>${streak()} day streak</span></div>${heat(null, true, weekLine)}
  ${finance() ? row("Payouts", "payouts") : ""}${S.habits.some(isDaily) ? row("Days You Miss Most", "weekday") : ""}${row("All Time", "alltime")}`;
};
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
const reminders = () => [["plan", "Plan a Month"], finance() && ["pay", "Pay Yourself"], ["backup", "Back Up"], ["news", "New Features"]].filter(Boolean);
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
  ${part("Plan a Month", "In Plan, choose what to work on, then commit. Nothing changes until you do. Ideas holds what you want to start later.")}
  ${finance() ? `${part("Weights and Boosts", "Set a total for the month, then give each item a weight of 1×, 2×, or 4×. More weight pays more. Up to two items a month can have a boost, which adds half again. A weight of 0× tracks an item without paying, and a day is complete without it.")}${row("How Money Is Split", "how")}
  ${part("Pay Yourself", "Once a month's last week is over, mark the month as paid in Payouts. That locks it for good.")}` : ""}</div>`;
};
const aboutPage = () => `<div class="how"><p>Habit Investor, version ${VERSION}</p>
  <h3>Your Data</h3><p>Everything you enter stays in this browser, on this device. Nothing is sent anywhere. Clearing the browser's data erases it, so keep a backup.</p>
  <h3>What's New</h3>${NEWS.filter(x => !x.if || x.if()).map(x => `<p><b>${x.title.replace("New: ", "")}.</b> ${x.text}</p>`).join("")}
  <h3>Credits</h3><p>The font is Archivo Narrow, under the <a href="archivo-narrow-license.txt" target="_blank" rel="noopener">SIL Open Font License</a>. The tab icons are from <a href="https://github.com/tabler/tabler-icons" target="_blank" rel="noopener">Tabler Icons</a>, under the MIT License.</p></div>`;

const TABS = { today: punchTab, month: planningTab, progress: progressTab, settings: settingsTab, guide: guidePage, about: aboutPage };
const PAGES = { guide: "How It Works", about: "About" };
/* the first button at the top right belongs to the screen: ? in Plan, and the pencil or lock on a past day */
const paintTool = () => {
  const b = $("#tool"), m = day.slice(0, 7), [a, label, svg] = PAGES[tab] ? ["back", "Close", X] : tab === "month" && finance() ? ["how", "How money is split", HOW] : tab !== "today" || day === today() ? [] : paidOn(m) ? ["paidday", `${monthName(m)} is paid and locked`, LOCK] : editable() ? ["lock", "Done editing", CHECK] : ["unlock", "Edit this day", PENCIL];
  $("#manage").hidden = tab !== "month";
  b.hidden = !a; if (a) { b.dataset.a = a; b.setAttribute("aria-label", label); b.title = label; b.innerHTML = svg; b.classList.toggle("on", a === "lock"); }
};
const render = () => {
  paintBell(); paintTool();
  document.querySelectorAll("[data-tab]").forEach(b => { if (b.dataset.tab === (PAGES[tab] ? "settings" : tab)) { b.setAttribute("aria-current", "page"); $("h1").textContent = PAGES[tab] || b.textContent.trim(); } else b.removeAttribute("aria-current"); });
  /* the page is drawn anew, so put the charts and the focus back where they were */
  const grid = $(".col .hms"), at = grid ? grid.scrollLeft : 0, was = document.activeElement, same = was && app.contains(was) && was.matches("button") ? [...was.attributes].filter(x => x.name.startsWith("data-")).map(x => `[${x.name}="${CSS.escape(x.value)}"]`).join("") : "";
  app.innerHTML = `<div class="col ${tab}">${TABS[tab]()}</div>`; paintFoot();
  if (at && $(".col .hms")) $(".col .hms").scrollLeft = at;
  const back = same && app.querySelector(`button${same}`); if (back) back.focus({ preventScroll: true });
};
let settingsAt = 0;
const openPage = t => { settingsAt = window.scrollY; goTab(t); };
const closePage = () => { goTab("settings"); window.scrollTo(0, settingsAt); };
const goTab = t => { tab = t; close(); render(); window.scrollTo(0, 0); };

/* ---------- panels, in a sheet ---------- */
const close = () => { sheet.hidden = scrim.hidden = true; open = null; draft = null; };
const show = (html, keep) => { const y = keep ? sheet.scrollTop : 0; if (sheet.hidden) { sheet.classList.remove("in"); void sheet.offsetWidth; sheet.classList.add("in"); } sheet.innerHTML = `${html}`; sheet.hidden = scrim.hidden = false; sheet.scrollTop = y; };
/* a phone keyboard covers the page without resizing it, so fit the sheet to the part still visible */
const port = window.visualViewport;
const fit = () => {
  if (port.scale > 1.01) return; /* zoomed in, not a keyboard */
  sheet.style.setProperty("--vt", `${port.offsetTop}px`); sheet.style.setProperty("--vh", `${port.height}px`);
  const f = document.activeElement; if (sheet.contains(f) && f.matches("input,select,textarea")) f.scrollIntoView({ block: "nearest" });
};
if (port) ["resize", "scroll"].forEach(x => port.addEventListener(x, fit));
const X_BTN = `<button class="ib" type="button" data-a="close" aria-label="Close">✕</button>`;
const kv = rows => { const r = rows.filter(Boolean); return r.length ? `<dl class="kv">${r.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""; };
const dot = st => `<i class="pd bg-${st}"></i>`;
const short = k => fmt(k, { month: "short", day: "numeric" });
const kids = list => `<ul class="ml">${list.map(([attr, name, sub, st]) => `<li><button class="kid" type="button" ${attr}>${dot(st)}<span>${esc(name)}</span><span class="sub">${sub}</span></button></li>`).join("")}</ul>`;
const groupPanel = g => `<div class="shd"><h2>${esc(g.name)}</h2>${X_BTN}</div>${g.about ? `<p class="tip">${esc(g.about)}</p>` : ""}
  ${subsOf(g).some(x => !x.archived) ? kids(subsOf(g).filter(x => !x.archived).map(x => { const hs = inGroup(x, shownOn(day)); return [`data-g="${x.id}"`, x.name, `${hs.filter(h => activeOn(h, day)).length} of ${hs.length}`, groupStatus(hs)]; })) : ""}
  ${kids(shownOn(day).filter(h => h.groupId === g.id).sort((a, b) => activeOn(b, day) - activeOn(a, day)).map(h => [`data-h="${h.id}"`, h.name, STATUS[status(h, day)], status(h, day)]))}
  ${g.areas ? `<div class="sec"><dl class="defs">${g.areas.map(a => `<dt>${esc(a.name)}</dt><dd>${esc(a.about || "")}</dd>`).join("")}</dl></div>` : ""}`;
const countsToward = h => `Counts toward ${fmt(home(h, day) + "-01", { month: "long" })}`;
let taskDraft = null;
const taskBlock = h => {
  const list = tasksOn(h, day), ed = editable(), full = complete(h, day);
  return `<div class="sec tasks"><div class="sh"><h3>Tasks</h3><span>${taskText(h)}</span></div>
  ${list.length ? `<ul class="ml">${list.map(t => `<li>${taskMark(h, t)}<span class="tn">${esc(t.name)}</span>${ed ? `<button type="button" class="ib" data-untask="${t.id}" data-of="${h.id}" aria-label="Remove ${esc(t.name)}">✕</button>` : ""}</li>`).join("")}</ul>` : ""}
  ${ed ? `<form id="addtask" data-id="${h.id}"><input name="task" maxlength="120" autocomplete="off" placeholder="New task" aria-label="New task" value="${esc(taskDraft && taskDraft.id === h.id ? taskDraft.text : "")}"><button class="btn" type="submit">Add</button></form>` : ""}
  <button class="btn chk${full ? " p" : ""}" type="button" data-finish="${h.id}" aria-pressed="${full}" ${ed ? "" : "disabled"}>${full ? "Project Complete" : "Mark Project Complete"}</button></div>`;
};
const checkBlock = (h, okr) => {
  const at = donePeriod(h, day), here = done(day, h.id), lock = editable() ? "" : "disabled";
  return `<div class="sec">${okr ? `<button class="btn chk${here ? " p" : ""}" type="button" data-check="${h.id}" aria-pressed="${here}" ${lock}>${here ? "Worked on It" : "Mark Worked On"}</button>`
    : `<button class="btn chk${here ? " p" : ""}" type="button" data-check="${h.id}" aria-pressed="${here}" ${lock}>${here ? "Done" : "Mark Done"}</button>${at && !here ? `<p class="tip">Already done this ${CADENCE[cadence(h)][1]}, on ${short(at)}.</p>` : ""}${home(h, day) !== day.slice(0, 7) ? `<p class="tip">${countsToward(h)}, which has most of this ${CADENCE[cadence(h)][1]}.</p>` : ""}`}
  ${editable() ? "" : `<p class="tip">${paidOn(day.slice(0, 7)) ? `${monthName(day.slice(0, 7))} is paid, so it can't change.` : `This day is locked. <button class="lk" type="button" data-a="unlock">Edit this day</button>`}</p>`}</div>`;
};
/* a note saves as it is typed; earlier ones are listed below it */
const notesBlock = (h, write) => {
  const past = reportDays(h.id).filter(k => k < day && report(k, h.id).note), item = k => `<li><span class="sub">${dayName(k)}</span><p>${esc(report(k, h.id).note)}</p></li>`;
  if (!write && !past.length) return "";
  return `<div class="sec notes"><div class="sh"><h3>Notes</h3><span id="saved" role="status"></span></div>
  ${write ? `<label class="f">${day === today() ? "Today" : dayName(day)}<textarea name="note" data-id="${h.id}" rows="2" maxlength="500" ${editable() ? "" : "disabled"}>${esc(report(day, h.id).note || "")}</textarea></label>` : ""}
  ${past.length ? `<ul class="log">${past.slice(0, 3).map(item).join("")}</ul>${past.length > 3 ? `<details class="info"><summary>${past.length - 3} Earlier ${past.length === 4 ? "Note" : "Notes"}</summary><ul class="log">${past.slice(3).map(item).join("")}</ul></details>` : ""}` : ""}</div>`;
};
/* active this month, but not in the plan it was committed to */
const planNote = h => { const m = thisMonth(); return day.slice(0, 7) === m && committed(m) && !(h.id in planOf(m).items) && candidates(m).includes(h) ? `<div class="sec"><p class="tip">Not in the ${monthName(m)} plan${finance() ? ", so it does not earn yet" : " yet"}.</p><button class="btn chk" type="button" data-a="addplan" data-id="${h.id}">Add to Plan</button></div>` : ""; };
/* what an item can pay in the month on the Plan screen, and whether it is in */
const planBlock = h => {
  const m = planMonth, can = planOpen(m), x = can ? draftOf(m) : pastOf(m), i = x.hs.indexOf(h), name = monthName(m), rows = [];
  if (i >= 0 && finance() && x.parts[i] === 0) rows.push(["Weight", "0×"], ["Pays", "Nothing, only tracked"]);
  if (i >= 0 && finance() && x.amounts[i]) {
    const parts = x.parts[i], amount = x.amounts[i], n = isOkr(h) ? monthTasks(h, m).length : fullCount(h, m + "-01", x.misses), times = Math.max(1, Math.ceil(n - 1e-9));
    if (parts) rows.push(["Weight", weightText(parts)]);
    rows.push([can ? "Pays Up To" : "Earned", money(amount)]);
    if (can) rows.push(isOkr(h) ? n ? ["Each Task", `${rate(amount, n)}, ${n} ${n === 1 ? "task" : "tasks"}`] : ["When Finished", money(amount)] : ["Each Time", `${rate(amount, n)}, up to ${times === 1 ? "once" : `${times} times`}`]);
  }
  const act = !can ? "" : i >= 0 ? `<button class="btn chk" type="button" data-stage="${h.id}">Leave Out of ${name}</button>` : plannable(h, m) ? `<button class="btn p chk" type="button" data-stage="${h.id}">Add to ${name}</button>` : "";
  return rows.length || act ? `<div class="sec"><div class="sh"><h3>${name}</h3><span>${i < 0 ? "Not in the plan" : ""}</span></div>${kv(rows)}${act}</div>` : "";
};
/* progress this month: toward the amount, or as a plain count when finance mode is off */
const monthBlock = h => {
  const b = bonusOn(h, day), pay = finance(); if (pay ? !b : !activeOn(h, day)) return "";
  const n = monthCount(h, day), full = fullCount(h, day), goal = Math.ceil(full - 1e-9), got = bonusTo(h, day, n), share = pay ? got / b.amount : Math.min(1, n / goal);
  return `<div class="sec"><div class="sh"><h3>${fmt(day, { month: "long" })}</h3><span>${pay ? `${money(got)} of ${money(b.amount)}` : `${n} of ${goal}`}</span></div><div class="bar"><i style="width:${share * 100}%"></i></div>
  ${pay ? kv([["Done", `${n} of ${goal}`], ["Rate", `${rate(b.amount, full)} per ${CADENCE[cadence(h)][1]}`]]) : ""}${pay && got >= b.amount ? `<p class="tip">Full amount reached.</p>` : ""}</div>`;
};
const projectMonth = h => {
  const all = finance() ? payFor(h) : null; if (all === null) return "";
  const got = projectTo(h, day), n = monthTasks(h, day.slice(0, 7)).length;
  return `<div class="sec"><div class="sh"><h3>${fmt(day, { month: "long" })}</h3><span>${money(got)} of ${money(all)}</span></div><div class="bar"><i style="width:${got / all * 100}%"></i></div>${kv([["Rate", n ? `${rate(all, n)} per task` : "Paid when complete"]])}</div>`;
};
const habitPanel = h => {
  const g = S.groups.find(x => x.id === h.groupId), st = status(h, day), okr = isOkr(h), id = h.id, days = Object.keys(S.log).filter(k => k <= day && done(k, id)).length; /* the panel shows the item as of the day on screen */
  const planning = tab === "month", plan = planOf(day.slice(0, 7)), part = !planning && finance() && plan && (bonusOn(h, day) || plan.items[id] === 0) ? plan.items[id] : undefined, next = S.habits.find(x => x.follows === id), prev = S.habits.find(x => x.id === h.follows), on = openSpan(h) || (h.spans || []).find(p => p.from <= today() && p.to > today());
  const lead = `<div class="shd"><h2>${esc(h.name)}</h2>${X_BTN}</div><p class="st">${dot(st)}${STATUS[st]}<span class="sub">${esc([h.code, g && g.name, h.area].filter(Boolean).join(" · "))}</span></p>${h.about ? `<p class="tip">${esc(h.about)}</p>` : ""}`;
  return `${lead}
  ${planning ? planBlock(h) : ""}
  ${okr && (st !== "off" || planning) ? taskBlock(h) : ""}
  ${!planning && (st !== "off" || done(day, id)) ? checkBlock(h, okr) : ""}
  ${planning ? "" : planNote(h) + notesBlock(h, st !== "off" || done(day, id))}
  ${okr && st === "full" && next && !activeOn(next, today()) ? `<div class="sec"><p class="tip">Next: ${esc(next.name)}</p><button class="btn p" type="button" data-activate="${next.id}">Activate</button></div>` : ""}
  ${planning ? "" : okr ? projectMonth(h) : monthBlock(h)}
  ${days ? `<div class="sec">${heat(id)}</div>` : ""}
  <div class="sec">${kv([["Type", okr ? "Project" : "Habit"], okr ? 0 : ["How Often", h.spans && !h.cadence && st === "off" ? "Not set" : CADENCE[cadence(h)][0]], on ? [on.from > today() ? "Starts" : "Started", fmt(on.from, { month: "short", day: "numeric", year: "numeric" })] : 0, h.due ? ["Due", short(h.due)] : 0, part !== undefined ? ["Weight", weightText(part)] : 0, days ? [okr ? "Days Worked" : "Days Done", days] : 0, !okr && days && cadence(h) === "daily" ? ["Streak", `${streak(id, day)} ${streak(id, day) === 1 ? "day" : "days"}`] : 0, finance() && earned(id, day) ? ["Earned", money(earned(id, day))] : 0, prev ? ["Follows", `<button class="lk" type="button" data-h="${prev.id}">${esc(prev.name)}</button>`] : 0, next ? ["Followed By", `<button class="lk" type="button" data-h="${next.id}">${esc(next.name)}</button>`] : 0])}</div>
  <div class="btns"><button class="btn" type="button" data-edit="${id}">Edit</button>${on && !planning ? `<button class="btn" type="button" data-pause="${id}">Pause</button>` : ""}</div>`;
};
const panelHtml = () => {
  const x = sel.type === "habit" ? S.habits.find(h => h.id === sel.id) : sel.type === "group" ? S.groups.find(g => g.id === sel.id) : null;
  return !x ? "" : sel.type === "habit" ? habitPanel(x) : groupPanel(x);
};
/* redraw the screen, and the open node sheet if there is one */
const refresh = () => { render(); if (open && open.type === "node") show(panelHtml(), true); };
const select = (type, id) => { sel = { type, id }; close(); open = { type: "node" }; show(panelHtml()); render(); };

/* ---------- sheets ---------- */
/* only the days, always six weeks tall. It stops at the first day, and at today. */
const calendarSheet = first => {
  open = { type: "calendar", first };
  const t = today(), start = firstDay(), last = `${first.slice(0, 8)}${daysIn(first)}`; let cells = "<i></i>".repeat(parse(first).getDay());
  for (let k = first; k <= last; k = add(k, 1)) cells += `<button type="button" data-day="${k}" aria-pressed="${k === day}" ${k > t || k < start ? "disabled" : ""} aria-label="${fmt(k, { weekday: "long", month: "long", day: "numeric" })}">${+k.slice(8)}</button>`;
  show(`<div class="mo"><button type="button" data-month="-1" aria-label="Month before" ${first <= start ? "disabled" : ""}>${LEFT}</button><h2>${fmt(first, { month: "long", year: "numeric" })}</h2><button type="button" data-month="1" aria-label="Month after" ${last >= t ? "disabled" : ""}>${RIGHT}</button></div>
  <div class="cal">${[..."SMTWTFS"].map(x => `<span>${x}</span>`).join("")}${cells}</div>`);
};
const monthsSheet = year => {
  open = { type: "months", year }; const first = firstDay().slice(0, 7), last = nextMonth();
  show(`<div class="mo"><button type="button" data-year="${year - 1}" aria-label="Year before" ${year > +first.slice(0, 4) ? "" : "disabled"}>${LEFT}</button><h2>${year}</h2><button type="button" data-year="${year + 1}" aria-label="Year after" ${year < +last.slice(0, 4) ? "" : "disabled"}>${RIGHT}</button></div>
  <div class="yr">${Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).map(m => `<button type="button" data-pm="${m}" aria-pressed="${m === planMonth}" ${m < first || m > last ? "disabled" : ""}>${monthName(m)}</button>`).join("")}</div>`);
};
/* the ? page: how the money is split, worked out from the month on screen */
const howSheet = () => {
  open = { type: "how" };
  const m = planMonth, x = planOpen(m) ? draftOf(m) : pastOf(m), total = x.amount || 100, parts = x.parts.reduce((a, b) => a + b, 0) || 1, one = total / parts, price = v => `${Math.abs(cents(v) - v) > 1e-9 ? "~" : ""}${money(v)}`;
  const i = x.hs.findIndex((h, j) => isDaily(h) && x.parts[j]), h = x.hs[i], line = (a, b) => `<div class="r two"><span>${a}</span><span>${b}</span></div>`;
  const step = (n, name, text, rows = "") => `<h3>${n}. ${name}</h3><p>${text}</p>${rows}`, six = (name, by) => `<div class="r six"><span>${name}</span>${WEIGHTS.map(w => `<span>${money(one * w * by)}</span>`).join("")}</div>`;
  const free = [x.misses.daily && `a daily habit ${x.misses.daily === 1 ? "once" : `${x.misses.daily} times`}`, x.misses.weekly && "a weekly habit once"].filter(Boolean).join(" and ");
  const example = () => { const days = daysIn(m + "-01"), miss = x.misses.daily, full = days - miss, amount = one * x.parts[i]; return `<div class="r cols"><span>${esc(h.name)}</span></div>${line(weightText(x.parts[i]), `up to ${money(amount)}`)}${line(`${days} days${miss ? `, less ${miss} ${miss === 1 ? "miss" : "misses"}` : ""}`, `${full} days`)}${line("Each time", rate(amount, full))}`; };
  show(`<div class="shd"><h2>How Money Is Split</h2>${X_BTN}</div><div class="how">
  ${step(1, "You Set a Total", "It's the most a month can pay.", line(x.amount ? `Total for ${monthName(m)}` : "Say the total is", money(total)))}
  ${step(2, "Weights Divide It", "A weight of 1×, 2×, or 4× gives an item 1, 2, or 4 parts. Boost adds half again, for up to two items a month. A weight of 0× tracks an item without paying for it.", x.parts.some(Boolean) ? `${line(`All parts in ${monthName(m)}`, +parts.toFixed(1))}${line("One part", price(one))}<div class="r six cols"><span></span>${WEIGHTS.map(w => `<span>${w}×</span>`).join("")}</div>${six("Pays up to", 1)}${six("Boosted", BOOST)}` : "")}
  ${step(3, "Each Check-Off Earns a Piece", `An item's amount is divided by how often it must be done. ${free ? `You can miss ${free} and still earn all of it.` : "Every time counts."} A project's amount is split over its tasks, or paid when it's finished.`, h && x.parts[i] ? example() : "")}
  ${step(4, "The Total Is a Limit", "Once an item has earned its amount, more check-offs pay $0.00. Money you don't earn isn't moved to other items.")}
  ${step(5, "Weight Is for the Whole Month", "A daily and a monthly habit with the same weight can earn the same in a month. So one monthly check-off pays more than one daily one.")}
  <p class="m">Payouts are whole cents, so the same habit can pay a cent more on some days.</p></div>`);
};
/* Names stay on one line: 24 characters, and no wider than the narrowest list has room for. */
const NAME_MAX = 24, NAME_WIDTH = 165, pen = document.createElement("canvas").getContext("2d");
const nameWidth = t => { pen.font = '400 17px "Archivo Narrow","Arial Narrow",Arial,sans-serif'; return pen.measureText(t).width; };
const nameLeft = t => Math.max(0, Math.min(NAME_MAX - t.length, Math.floor((NAME_WIDTH - nameWidth(t)) / 6.5)));
/* a new item needs only the top of this form; the rest is under More Options */
const formSheet = (kind, id, activate, okrNew) => {
  const isH = kind === "habit", x = id ? (isH ? S.habits : S.groups).find(o => o.id === id) : null, okr = x ? isOkr(x) : !!okrNew;
  open = { type: "form", kind, id, activate, back: open && open.type === "manage" ? "manage" : "node" };
  const opt = (v, label, on) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`, none = !groups().length;
  const about = `<label class="f">Description<input name="about" maxlength="300" value="${esc(x && x.about || "")}" autocomplete="off"></label>`;
  const start = activate || (x && openSpan(x)) ? `<label class="f">Start Date<input name="from" type="date" value="${x && !activate ? openSpan(x).from : today()}"></label>` : "";
  const buttons = `<div class="btns">${x && !activate ? `<button class="btn" type="button" data-${x.archived ? "unarch" : "arch"}="${x.id}" data-kind="${kind}">${x.archived ? "Restore" : "Archive"}</button>` : ""}<button class="btn p" type="submit">${activate ? "Activate" : x ? "Save" : "Add"}</button></div></form>`;
  const title = isH ? !x ? "New Item" : `${activate ? "Activate" : "Edit"} ${okr ? "Project" : "Habit"}` : `${x ? "Edit" : "New"} Group`;
  const name = `<label class="f">Name<span class="left"></span><input name="name" required maxlength="${NAME_MAX}" value="${x ? esc(x.name) : ""}" autocomplete="off"></label>`;
  /* a new item goes where you were: into the month on screen, or among the ideas */
  const to = tab !== "month" ? "now" : planView === "ideas" ? "ideas" : planMonth > thisMonth() ? "next" : "now";
  show(`<div class="shd"><h2>${title}</h2>${X_BTN}</div><form id="f" data-kind="${okr ? "okr" : "kpi"}">${!isH ? `${name}${about}
  ${!(x && subsOf(x).length) && topGroups().some(g => g !== x) ? `<label class="f">Inside<select name="parent">${opt("", "No group", !x || !parentOf(x))}${topGroups().filter(g => g !== x).map(g => opt(g.id, esc(g.name), x && parentOf(x) === g)).join("")}</select></label>` : ""}` : `
  ${activate ? start : ""}${name}
  ${none ? "" : `<label class="f">Group<select name="groupId">${groups().map(g => opt(g.id, esc(groupLabel(g)), x ? x.groupId === g.id : isSel("group", g.id))).join("")}${opt("new", "New Group", false)}</select></label>`}
  <label class="f" id="newgroup" ${none ? "" : "hidden"}>New Group Name<input name="group" maxlength="${NAME_MAX}" placeholder="Health" autocomplete="off" ${none ? "required" : ""}></label>
  <label class="f${x ? " kpi" : ""}">How Often<select name="cadence">${Object.entries(CADENCE).map(([k, v]) => opt(k, v[0], x && cadence(x) === k)).join("")}${x ? "" : opt("okr", "Project", okr)}</select></label>
  ${x ? "" : `<label class="f okr">Tasks, One per Line<textarea name="tasks" rows="3" maxlength="2000"></textarea></label>
  <label class="f">Put It In<select name="to">${[["now", monthName(thisMonth())], ["next", monthName(nextMonth())], ["ideas", "Ideas"]].map(([v, t]) => opt(v, t, v === to)).join("")}</select></label>`}
  <details class="info opts"><summary>More Options${DOWN}</summary>${about}<label class="f okr">Due Date<input name="due" type="date" value="${x && x.due || ""}"></label><label class="f">Area<input name="area" maxlength="60" value="${esc(x && x.area || "")}" autocomplete="off"></label>${activate ? "" : start}
  ${finance() && x && (x.value || x.past) ? `<label class="f">Value per Day ($)<input name="value" type="number" inputmode="decimal" min="0" step="0.25" required value="${x.value}"></label>` : ""}</details>`}
  ${buttons}`);
  if (!activate) sheet.querySelector("[name=name]").focus({ preventScroll: true });
};
const manageSheet = keep => {
  open = { type: "manage" };
  const gs = groups(true), live = groups(), arch = S.habits.filter(h => h.archived);
  const act = (kind, x, i, n) => `<span class="act">${reordering
    ? `<button class="ib" type="button" data-move="-1" data-kind="${kind}" data-id="${x.id}" aria-label="Move ${esc(x.name)} up" ${i ? "" : "disabled"}>${UP}</button><button class="ib" type="button" data-move="1" data-kind="${kind}" data-id="${x.id}" aria-label="Move ${esc(x.name)} down" ${i < n - 1 ? "" : "disabled"}>${DOWN}</button>`
    : `<button class="lk" type="button" data-${kind === "group" ? "gedit" : "edit"}="${x.id}">Edit</button>`}</span>`;
  show(`<div class="shd"><h2>Manage</h2><span class="act">${S.habits.length ? `<button class="lk" type="button" data-a="reorder">${reordering ? "Done" : "Reorder"}</button>` : ""}${X_BTN}</span></div>
  ${reordering ? "" : `<div class="btns"><button class="btn" type="button" data-a="newgroup">New Group</button><button class="btn p" type="button" data-a="newhabit">New Item</button></div>`}
  ${live.map(g => { const near = live.filter(x => parentOf(x) === parentOf(g)), hs = S.habits.filter(h => h.groupId === g.id && !h.archived).sort((a, b) => a.order - b.order);
    return `<ul class="ml mg${parentOf(g) ? " in" : ""}"><li><span class="g">${esc(g.name)}</span>${act("group", g, near.indexOf(g), near.length)}</li>${hs.map((h, i) => `<li><span>${esc(h.name)}${activeOn(h, today()) ? "" : ` <span class="sub">Idea</span>`}</span>${act("habit", h, i, hs.length)}</li>`).join("")}</ul>`; }).join("")}
  ${reordering ? "" : `${arch.length || gs.some(g => g.archived) ? `<div class="sec"><h2>Archived</h2><ul class="ml">${gs.filter(g => g.archived).map(g => `<li class="ar"><span>${esc(g.name)} <span class="sub">group</span></span><button class="lk" type="button" data-unarch="${g.id}" data-kind="group">Restore</button></li>`).join("")}${arch.map(h => `<li class="ar"><span>${esc(h.name)}</span><button class="lk" type="button" data-unarch="${h.id}" data-kind="habit">Restore</button></li>`).join("")}</ul></div>` : ""}`}`, keep);
};
const allTimeSheet = () => {
  open = { type: "alltime" }; const n = loggedDays().length;
  show(`<div class="shd"><h2>All Time</h2>${X_BTN}</div><div class="sh"><h3>Activity</h3><span>${n} ${n === 1 ? "day" : "days"} with a check-off</span></div>${heat(null, true, weekLine, true)}`);
};
const payoutSheet = keep => {
  open = { type: "payouts" }; const now = thisMonth(), months = [], paid = S.paid || {};
  for (let m = (earnDays()[0] || today()).slice(0, 7); m <= now; m = add(m + "-28", 7).slice(0, 7)) if (m === now || earnedIn(m) >= 0.005 || paid[m]) months.unshift(m);
  const due = months.filter(m => m !== now).reduce((t, m) => t + owed(m), 0);
  show(`<div class="shd"><h2>Payouts</h2>${X_BTN}</div><p class="tip">Check off a month once you have paid yourself. Then it's locked for good. ${due ? `${money(due)} to pay.` : months.length > 1 ? "Every month is paid." : ""}</p>
  <ul class="ml pay">${months.map(m => { const left = owed(m), p = paid[m], label = fmt(m + "-01", { month: "long", year: "numeric" });
    return `<li>${m === now ? `<span class="mk"></span>` : `<button type="button" class="mk" data-paid="${m}" aria-pressed="${!left}" aria-label="Paid: ${label}">${bx(!left)}</button>`}<span class="tn">${label}</span><span class="sub">${m === now ? "So far" : !p ? payable(m) ? "" : `Ready ${short(add(closesOn(m), 1))}` : left ? `${money(left)} to pay` : `Paid ${short(p.on)}`}</span><span>${money(earnedIn(m))}</span></li>`; }).join("")}</ul>`, keep);
};
/* a paid month can never change again, so ask first, and only once its last week is over */
const askPay = m => {
  if (!owed(m)) return paidOn(m) ? saysPaid(m) : undefined;
  if (!payable(m)) return toast(`${monthName(m)}'s last week ends ${short(closesOn(m))}.`);
  ask(`Mark ${money(owed(m))} for ${monthName(m)} as paid? This locks ${monthName(m)} for good.`, "Mark Paid", () => { payMonth(m); settle(); if (open && open.type === "payouts") payoutSheet(true); });
};
/* ---------- notifications: each goes away once it is handled ---------- */
/* { id: first day it may show again }, kept on this device */
const snoozed = () => { try { return JSON.parse(pref("notices")) || {}; } catch (e) { return {}; } };
const snooze = (id, until) => pref("notices", JSON.stringify({ ...snoozed(), [id]: until }));
const NEVER = "9999-12-31";
/* new features. Someone starting out does not see these: to them everything is new. */
const NEWS = [
  { id: "settings", title: "New: More in Settings", text: "Add your name, choose your reminders, undo an import, or export a spreadsheet.", act: "settings", label: "Open Settings" },
  { id: "punch", title: "New: Punch Card and Plan", text: "Punch Card holds your holes for the day. Plan sets the month, with weights of 1×, 2×, and 4×, and keeps ideas for later. Light and dark moved to Settings.", act: "plan", label: "Open Plan" },
  { id: "weekday", title: "New: By Weekday", text: "See which days you miss most. The link is under Activity, in Dashboard.", act: "weekday", label: "Open" },
  { id: "payouts", title: "New: Payouts", text: "Check off each month once you have paid yourself.", act: "payouts", label: "Open", if: finance }
];
const notices = () => {
  const t = today(), list = [], off = snoozed(), first = loggedDays()[0], last = pref("backed"), last12 = Array.from({ length: 12 }, (_, i) => add(t.slice(0, 8) + "15", -30 * (i + 1)).slice(0, 7));
  /* a month that needs a commitment: a finished one that was used without a plan, this one, or the next one in the last week of this one */
  const now = thisMonth(), late = missed().pop(), ahead = nextMonth(), say = (m, text) => list.push({ id: `plan-${m}`, title: `Plan ${monthName(m)}`, text, yes: `data-a="plan" data-m="${m}">Plan ${monthName(m)}` });
  if (!S.sample) {
    if (late) say(late, `${monthName(late)} ended without a commitment. Commit to count what you did.`);
    if (!committed(now) && candidates(now).length) say(now, `${finance() ? "Set your total and weights" : "Choose your items"}, then commit. What you have done this month will count.`);
    if (committed(now) && !committed(ahead) && daysIn(t) - +t.slice(8) < 7) say(ahead, `${monthName(ahead)} starts soon. Your plan carries over, ready to adjust and commit.`);
  }
  /* every finished month that is still unpaid, for a year back */
  const unpaid = finance() && !S.sample ? [...new Set(last12)].filter(payable).map(m => [m, owed(m)]).filter(x => x[1]) : [];
  if (unpaid.length) list.push({ id: `pay-${unpaid[0][0]}`, title: `Pay Yourself for ${unpaid.length > 1 ? `${unpaid.length} Months` : fmt(unpaid[0][0] + "-01", { month: "long" })}`, text: `${money(unpaid.reduce((a, x) => a + x[1], 0))} earned and not yet paid.`, yes: unpaid.length > 1 ? `data-a="payouts">See Months` : `data-paid="${unpaid[0][0]}">Mark Paid` });
  if (!S.sample && first && (last ? add(last, 30) <= t : add(first, 7) <= t)) list.push({ id: "backup", title: "Back Up Your Data", text: `${last ? `Your last backup was ${short(last)}.` : "You have not made a backup yet."} Your data is only on this device.`, yes: `data-a="${canShare() ? "share" : "export"}">Back Up` });
  NEWS.filter(x => !x.if || x.if()).forEach(x => list.push({ ...x, no: `data-got="${x.id}">Got It`, yes: `data-got="${x.id}" data-a="${x.act}">${x.label}` }));
  return list.filter(x => !(off[x.id] > t) && reminds((/^(plan|pay|backup)/.exec(x.id) || ["news"])[0]));
};
const paintBell = () => { const n = notices().length, b = $(".bell"); b.hidden = !n || !!PAGES[tab]; b.setAttribute("aria-label", `Notifications: ${n}`); };
const noticeSheet = keep => {
  const list = notices(); if (!list.length) return close(); open = { type: "notices" };
  show(`<div class="shd"><h2>Notifications</h2>${X_BTN}</div>${list.map(x => `<div class="note" id="note-${x.id}"><h3>${x.title}</h3><p class="tip">${x.text}</p><div class="btns"><button class="btn" type="button" ${x.no || `data-later="${x.id}">Not Now`}</button><button class="btn p" type="button" ${x.yes}</button></div></div>`).join("")}`, keep);
};
/* after anything that can settle a notification */
const settle = () => { render(); if (open && open.type === "notices") noticeSheet(true); };
const backedUp = action => { markUse(action); pref("backed", today()); settle(); };
/* ---------- actions ---------- */
const backup = () => JSON.stringify(S, null, 1);
/* shared as .txt because some phones refuse to share .json */
const shareFile = () => new File([backup()], `habits-${today()}.txt`, { type: "text/plain" });
const canShare = () => { try { return !framed && navigator.canShare({ files: [shareFile()] }); } catch (e) { return false; } };
const share = () => navigator.share({ files: [shareFile()], title: "Habit Backup" }).then(() => backedUp("share")).catch(e => { if (e.name !== "AbortError") ask("This device could not share the backup. Use Export Backup instead."); });
const download = (text, name, then = () => {}, what = "Backup", type = "application/json") => {
  const copy = () => navigator.clipboard.writeText(text).then(() => { then(); ask(`Files can't be saved here, so the ${what.toLowerCase()} was copied. Paste it into a text file to keep it.`); }, () => ask(`The ${what.toLowerCase()} could not be saved here.`));
  if (framed) return saver ? saver.save({ filename: name, data: text }).then(then, e => ["declined", "rate_limited"].includes(e.code) || copy()) : copy();
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); then();
};
const replaceAll = x => { pref("cheered", ""); S = x; migrate(); planMonth = null; tab = "today"; starter = null; draft = null; sel = {}; save(); close(); render(); };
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
        const m = k.slice(0, 7), b = bonusOn(h, k), all = monthTasks(h, m), paid = b && openIn(h, m) && !(k.slice(8) !== "01" && complete(h, add(k, -1))); let left = earnedOn(h, k);
        list.filter(x => x.done === k).forEach(x => { const i = all.indexOf(x), got = paid && i >= 0 ? cents(payTo(b.amount, all.length, i + 1) - payTo(b.amount, all.length, i)) : 0; left = cents(left - got); line(k, `${h.name} / ${x.name}`, "Task", "Once", "Yes", got); });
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
  if (!undoable()) return ask("There isn't room to keep a copy of your current data, so this can't be undone. Replace it anyway?", "Replace", go);
  go(); toast(`Imported. You can undo this in Settings until ${short(add(today(), UNDO_DAYS))}.`);
};
const undoImport = () => { const x = undoable(); if (!x) return render(); pref("undo", ""); pref("backed", x.backed || ""); pref("last-import", x.imported || ""); replaceAll(x.data); toast("Import undone."); };
const toastBox = $("#toast"); let toastTimer = 0;
/* Reaching a goal opens a short congratulations, once: per day for the daily goal, per month for the others. Unchecking and checking again stays quiet. */
const cheered = () => (pref("cheered") || "").split(" ").filter(Boolean);
const bestStreak = () => { let best = 0, n = 0, last = ""; loggedDays().forEach(k => { n = last && add(last, 1) === k ? n + 1 : 1; best = Math.max(best, n); last = k; }); return best; };
const celebrate = goals => {
  if (!cheers()) return false;
  const month = fmt(day, { month: "long" }), m = monthStats(day), s = dayStats(day), days = n => `${n} ${n === 1 ? "day" : "days"}`;
  const GOALS = {
    month: ["Full Amount Earned", `You earned all ${money(m.pool)} for ${month}.`],
    projects: ["Projects Complete", "Every active project is finished."],
    kept: [`${month} Complete`, `Every weekly and monthly habit is done for ${month}.`],
    count: [day === today() ? "Today Complete" : `${fmt(day, { weekday: "long" })} Complete`, s.of === 1 ? "Your daily habit is done." : `All ${s.of} daily habits are done.`]
  };
  const seen = cheered(), mark = g => `${g}:${g === "count" ? day : day.slice(0, 7)}`, hit = Object.keys(GOALS).filter(g => goals.includes(g) && !seen.includes(mark(g))); if (!hit.length) return false;
  pref("cheered", [...seen, ...hit.map(mark)].slice(-100).join(" "));
  let full = 0; for (let k = day.slice(0, 8) + "01"; k <= day; k = add(k, 1)) { const hs = habitsOn(k).filter(isDue(k)); if (hs.length && hs.every(h => done(k, h.id))) full++; }
  const now = streak(), best = bestStreak(), all = loggedDays().reduce((t, k) => t + LINES.done[1](k), 0);
  const facts = [["Best streak", now >= best ? "This one" : days(best)], [`Full days in ${month}`, full], ["Done all time", all.toLocaleString("en-US")], finance() && m.pool ? [`Earned in ${month}`, money(m.got)] : 0];
  onYes = null; dialog.className = "cheer";
  dialog.innerHTML = `${S.me ? `<p>Nice work, ${esc(S.me)}.</p>` : ""}<h2>${GOALS[hit[0]][0]}</h2><p class="big"><b>${now}</b> day streak</p>${hit.map(g => `<p class="tip">${GOALS[g][1]}</p>`).join("")}${kv(facts)}<div class="btns"><button class="btn" type="button" data-a="progress">See Dashboard</button><button class="btn p" type="button" data-a="no">Keep Going</button></div>`;
  if (!dialog.open) dialog.showModal();
  return true;
};
dialog.addEventListener("click", e => { if (e.target === dialog && dialog.className === "cheer") dialog.close(); }); /* a tap outside closes it */
const toast = (text, action, label) => { toastBox.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="lk" type="button" data-a="${action}">${esc(label)}</button>` : ""}`; toastBox.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastBox.hidden = true; }, 5000); };
const toggle = (id, again) => {
  if (refuse(S.habits.find(h => h.id === id))) return;
  /* already done on another day of this week or month: show it rather than log it twice */
  const at = donePeriod(S.habits.find(h => h.id === id), day);
  if (at && at !== day && !again) return select("habit", id);
  const a = S.log[day] || (S.log[day] = []), i = a.indexOf(id), before = fullBars();
  i < 0 ? a.push(id) : a.splice(i, 1); if (!a.length) delete S.log[day]; save();
  cheer = fullBars().filter(k => !before.includes(k)); refresh();
  const h = S.habits.find(x => x.id === id);
  if (!celebrate(cheer) && i < 0 && !isOkr(h) && home(h, day) !== day.slice(0, 7)) toast(countsToward(h));
  cheer = [];
};
/* every change to a project goes through here, so a bar that fills gets its shine */
const change = (id, edit) => { if (refuse()) return; const before = fullBars(); edit(S.habits.find(h => h.id === id)); save(); cheer = fullBars().filter(k => !before.includes(k)); refresh(); celebrate(cheer); cheer = []; };
/* a task or project finished in a paid month stays finished */
const settled = (k, on) => on && !!k && paidOn(k.slice(0, 7)) && saysPaid(k.slice(0, 7));
const toggleTask = (id, task) => { const t = S.habits.find(h => h.id === id).tasks.find(x => x.id === task); return settled(t.done, taskDone(t, day)) || change(id, h => { const t = h.tasks.find(x => x.id === task); if (taskDone(t, day)) delete t.done; else t.done = day; }); };
const removeTask = (id, task) => change(id, h => { const t = h.tasks.find(x => x.id === task); if (t.from === day) h.tasks = h.tasks.filter(x => x !== t); else t.gone = day; });
const addTask = form => { const name = form.task.value.trim(); if (!name) return; taskDraft = null; change(form.dataset.id, h => { h.tasks = [...(h.tasks || []), { id: uid(), name, from: day }]; }); const f = $("#addtask"); if (f) f.task.focus(); };
const finish = id => {
  if (refuse()) return;
  const h = S.habits.find(x => x.id === id), left = tasksOn(h, day).filter(t => !taskDone(t, day)).length, set = v => change(id, x => { x.finished = v; });
  if (complete(h, day)) return settled(h.finished, true) || set("");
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
const endSpan = (h, to) => { h.spans = (h.spans || [{ from: h.created }]).map(p => p.to ? p : { ...p, to }).filter(p => p.from <= p.to); };
const pause = id => { endSpan(S.habits.find(x => x.id === id), done(today(), id) ? today() : add(today(), -1)); save(); refresh(); };
/* swap with the nearest item that is not archived, then renumber every sibling */
const move = (kind, id, by) => {
  const all = kind === "group" ? S.groups : S.habits, x = all.find(o => o.id === id);
  const list = all.filter(o => kind === "group" ? parentOf(o) === parentOf(x) : o.groupId === x.groupId).sort((a, b) => a.order - b.order), live = list.filter(o => !o.archived), other = live[live.indexOf(x) + by];
  if (!other) return;
  const to = list.indexOf(other); list.splice(list.indexOf(x), 1); list.splice(to, 0, x);
  list.forEach((o, i) => { o.order = i; }); save(); render(); manageSheet(true);
  const find = d => sheet.querySelector(`[data-move="${d}"][data-id="${id}"]`), b = find(by); (b.disabled ? find(-by) : b).focus({ preventScroll: true });
};
const flipFinance = on => { if (on) delete S.finance; else S.finance = false; save(); settle(); };
document.addEventListener("click", e => {
  const b = e.target.closest("button,[data-day]");
  if (menu) {
    const { miss, drop } = b ? b.dataset : {}; if (drop && drop !== menu) return openMenu(drop);
    if (miss) setDraft(planMonth, { misses: { ...draftOf(planMonth).misses, [menu]: +miss } });
    return closeMenu();
  }
  if (!b) { if (e.target === scrim) close(); return; }
  const d = b.dataset;
  if (d.week) return readWeek(b);
  if (typing) { typing = ""; render(); }
  if (d.field) return typeIn(d.field);
  if (d.drop) return openMenu(d.drop);
  toastBox.hidden = true;
  if (d.flip === "finance") return flipFinance(!finance());
  if (d.flip === "cheer") { pref("cheers", cheers() ? "off" : ""); return render(); }
  if (d.flip) { const all = muted(); pref("muted", (all.includes(d.flip) ? all.filter(x => x !== d.flip) : [...all, d.flip]).join(" ")); return render(); }
  if (d.pick === "line") {
    line = d.v; pref("line", line); render(); if (!open) return;
    const at = sheet.querySelector(".hms").scrollLeft, y = sheet.scrollTop; allTimeSheet(); sheet.querySelector(".hms").scrollLeft = at; sheet.scrollTop = y; return;
  }
  if (d.tab) return goTab(d.tab);
  if (d.pick === "plan") { planView = d.v; return render(); }
  if (d.pick === "theme") return setTheme(d.v === "auto" ? "" : d.v), render();
  if (d.pm) { planMonth = d.pm; close(); return render(); }
  if (d.year) return monthsSheet(+d.year);
  if (d.pick === "view") { view = d.v; pref("view", view); return render(); }
  if (d.month) { const f = parse(open.first); f.setMonth(f.getMonth() + +d.month); return calendarSheet(dkey(f)); }
  if (d.t || d.tap) return toggle(d.t || d.tap);
  if (d.wt) {
    const x = draftOf(planMonth), was = x.parts[x.hs.findIndex(h => h.id === d.wt)], on = isBoosted(was);
    if (d.v === "boost" && !on && x.parts.filter(isBoosted).length >= MAX_BOOSTS) return toast("Two boosts a month. Turn one off first.");
    const v = d.v === "boost" ? on ? weightIn(was) : was * BOOST : +d.v * (on ? BOOST : 1);
    setDraft(planMonth, { parts: { ...((S.drafts || {})[planMonth] || {}).parts, [d.wt]: v } }); return render();
  }
  if (d.stage) { stage(planMonth, d.stage); return refresh(); }
  if (d.later) { snooze(d.later, add(today(), 7)); return settle(); }
  if (d.got) { snooze(d.got, NEVER); settle(); if (!d.a) return; }
  if (d.paid) return askPay(d.paid);
  if (d.check) return toggle(d.check, true);
  if (d.task) return toggleTask(d.of, d.task);
  if (d.untask) return ask("Remove this task? Earlier days keep it.", "Remove", () => removeTask(d.of, d.untask));
  if (d.finish) return finish(d.finish);
  if (d.h) return select("habit", d.h);
  if (d.g) return select("group", d.g);
  if (d.day) { day = d.day; tab = "today"; unlocked = null; if (open) close(); render(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  if (d.mo) { planMonth = add(planMonth + (d.mo > 0 ? "-28" : "-01"), d.mo > 0 ? 7 : -1).slice(0, 7); return render(); }
  if (d.go) { day = add(day, +d.go); if (day > today()) day = today(); if (day < firstDay()) day = firstDay(); unlocked = null; return render(); }
  if (d.move) return move(d.kind, d.id, +d.move);
  if (d.edit) return formSheet("habit", d.edit);
  if (d.gedit) return formSheet("group", d.gedit);
  if (d.activate) return formSheet("habit", d.activate, true);
  if (d.pause) return pause(d.pause);
  if (d.arch) { const kind = d.kind || "habit"; return ask(`Archive this ${kind}? Its history stays, and you can restore it from Manage, in Plan.`, "Archive", () => { sel = {}; setArch(d.arch, kind, true); manageSheet(); }); }
  if (d.unarch) { setArch(d.unarch, d.kind || "habit", false); const h = S.habits.find(x => x.id === d.unarch); if (h) { const g = S.groups.find(x => x.id === h.groupId); if (g && g.archived) setArch(g.id, "group", false); }
    const g = S.groups.find(x => x.id === (h ? h.groupId : d.unarch)), p = g && parentOf(g); if (p && p.archived) setArch(p.id, "group", false); return manageSheet(); }
  switch (d.a) {
    case "yes": { const f = onYes; onYes = null; dialog.close(); if (f) f(); return; }
    case "no": return dialog.close();
    case "close": return close();
    case "manage": reordering = false; return manageSheet();
    case "reorder": reordering = !reordering; return manageSheet();
    case "settings": return goTab("settings");
    case "plan": planMonth = d.m || thisMonth(); planView = "month"; return goTab("month");
    case "addplan": planMonth = thisMonth(); stage(planMonth, d.id); planView = "month"; goTab("month"); return toast("Added to the draft. Commit to keep it.");
    case "months": return monthsSheet(+planMonth.slice(0, 4));
    case "how": planMonth = planMonth || thisMonth(); return howSheet();
    case "typed": return;
    case "guide": return openPage("guide");
    case "about": return openPage("about");
    case "back": return closePage();
    case "csv": return exportCsv();
    case "undo": return ask(`Put back your data from before the ${short(undoable().on)} import? Anything you added or punched since then will be removed.`, "Undo Import", undoImport);
    case "paidday": return saysPaid(day.slice(0, 7));
    case "discard": dropDraft(planMonth); save(); return render();
    case "commit": {
      const x = draftOf(planMonth); if (!x.hs.length) return toast("Put at least one item in first.");
      if (finance() && !x.amount) { toast("Set a total first."); return typeIn("total"); }
      commit(planMonth); save(); return render();
    }
    case "progress": dialog.close(); return goTab("progress");
    case "alltime": return allTimeSheet();
    case "payouts": return payoutSheet();
    case "weekday": return weekdaySheet();
    case "notices": return noticeSheet();
    case "calendar": return calendarSheet(day.slice(0, 8) + "01");
    case "month": case "projects": view = d.a === "month" ? "week" : "projects"; pref("view", view); return goTab("today");
    case "newhabit": return formSheet("habit", null, false, d.k === "okr");
    case "newgroup": return formSheet("group");
    case "unlock": if (paidOn(day.slice(0, 7))) return saysPaid(day.slice(0, 7)); unlocked = day; return refresh();
    case "lock": unlocked = null; return refresh();
    case "today": day = today(); unlocked = null; return render();
    case "share": return share();
    case "export": return download(backup(), `habits-${today()}.json`, () => backedUp("export"));
    case "getbad": return download(localStorage.getItem(BAD), `habits-unreadable-${today()}.json`);
    case "import": return $("#imp").click();
    case "starter": return ask("Replace the sample data? This also removes any habits you added and all check-offs.", "Replace", () => replaceAll(starter));
    case "clearsample": return ask("Remove the sample data? This also removes any habits you added and all check-offs.", "Clear", erase, true);
    case "reset": return ask("Erase every habit and all history on this device? Export a backup first if you want one.", "Erase", () => {
      ask("This can't be undone. Erase everything?", "Erase Everything", erase, true);
      /* three seconds to think before the button works */
      const b = dialog.querySelector(".bad"), label = b.textContent, count = n => { b.disabled = n > 0; b.textContent = n ? `Wait ${n}` : label; if (n) setTimeout(() => { if (b.isConnected && dialog.open) count(n - 1); }, 1000); };
      count(3);
    }, true);
  }
});
/* The page behind a sheet, dialog, or menu stays still. Hiding its scroll bar would shift the page, so scrolling is stopped instead. */
const holdPage = e => {
  if ((sheet.hidden && !dialog.open && !menu) || e.ctrlKey || (e.touches && e.touches.length > 1)) return; /* two fingers zoom */
  const inside = !dialog.open && sheet.contains(e.target);
  if (!inside || (sheet.scrollHeight <= sheet.clientHeight && !e.target.closest(".hms,textarea"))) e.preventDefault();
};
["wheel", "touchmove"].forEach(x => document.addEventListener(x, holdPage, { passive: false }));
/* a mouse cannot swipe and there is no scroll bar, so in the sheet its wheel moves the charts sideways */
sheet.addEventListener("wheel", e => { const x = e.target.closest(".hms"); if (x && x.scrollWidth > x.clientWidth && !e.deltaX) { x.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
document.addEventListener("pointerover", e => { if (e.pointerType !== "mouse") return; const b = e.target.closest("[data-week]"); if (b || $("[data-week].at")) readWeek(b); });
document.addEventListener("input", e => {
  const x = e.target;
  if (x.name === "name" || x.name === "group") {
    const old = x.dataset.was ?? x.defaultValue; if (nameWidth(x.value) > NAME_WIDTH && x.value.length > old.length) x.value = old;
    x.dataset.was = x.value; const left = x.parentNode.querySelector(".left"); if (left) left.textContent = `${nameLeft(x.value)} characters left`;
  }
  if (x.name === "me") { const v = x.value.trim(); if (v) S.me = v; else delete S.me; save(); }
  if (x.name === "total") { setDraft(planMonth, { amount: Math.max(0, cents(parseFloat(x.value.replace(/[$,]/g, "")) || 0)) }); paintPlan(); }
  if (x.name === "note") { draft = { day }; saveNote(x); }
  if (x.name === "task") taskDraft = { id: x.form.dataset.id, text: x.value };
});
/* a field that needs fixing may be folded away */
sheet.addEventListener("invalid", e => { const d = e.target.closest("details"); if (d) d.open = true; }, true);
document.addEventListener("change", e => {
  if (e.target.name === "note") { draft = null; return; } /* already saved */
  if (e.target.name === "total") { const x = planData(); e.target.value = x.amount ? money(x.amount) : ""; return; } /* not redrawn, so the tap that ends the typing still lands */
  if (e.target.name === "cadence") { $("#f").dataset.kind = e.target.value === "okr" ? "okr" : "kpi"; return; }
  if (e.target.name === "groupId") { const on = e.target.value === "new", box = $("#newgroup"); box.hidden = !on; box.querySelector("input").required = on; if (on) box.querySelector("input").focus(); return; }
  if (e.target.id !== "imp" || !e.target.files[0]) return;
  e.target.files[0].text().then(t => { const x = JSON.parse(t); if (!valid(x)) throw 0; ask("Replace the data on this device with this backup?", "Replace", () => importData(x)); }).catch(() => ask("That file is not a backup from this app. Your data was not changed."));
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
const saveHabit = (f, id, activate) => {
  const text = k => (f.get(k) || "").trim(), okr = id ? isOkr(S.habits.find(o => o.id === id)) : f.get("cadence") === "okr", to = f.get("to"); let gid = f.get("groupId") || "new";
  if (gid === "new") { gid = uid(); S.groups.push({ id: gid, name: text("group"), order: S.groups.length, archived: false }); }
  let h = S.habits.find(o => o.id === id);
  if (!h) S.habits.push(h = { id: uid(), value: 0, order: S.habits.length, archived: false, created: today(), spans: to === "now" ? [{ from: today() }] : [] });
  else if (h.groupId !== gid) h.order = S.habits.length;
  if (f.has("value")) setValue(h, Math.max(0, +f.get("value") || 0));
  Object.assign(h, { name: text("name"), groupId: gid });
  const set = (k, v) => { if (v) h[k] = v; else delete h[k]; };
  set("area", text("area")); set("about", text("about")); set("kind", okr && "okr"); set("due", okr && f.get("due"));
  const tasks = okr ? text("tasks").split("\n").map(x => x.trim().slice(0, 120)).filter(Boolean) : []; if (tasks.length) h.tasks = tasks.map(name => ({ id: uid(), name, from: today() }));
  if (!okr) { h.cadence = f.get("cadence"); }
  const from = f.get("from"), now = openSpan(h);
  if (from && (activate || (now && now.from !== from))) setStart(h, from);
  sel = { type: "habit", id: h.id };
  if (to === "next") stage(nextMonth(), h.id);
  return h;
};
/* a new item shows where it went */
const added = (h, to) => {
  const m = thisMonth(), late = to === "now" && committed(m), where = to === "ideas" ? "Ideas" : monthName(to === "next" ? nextMonth() : m);
  if (to === "now" && tab === "today" && !KINDS[view][1](h)) { view = Object.keys(KINDS).find(k => KINDS[k][1](h)); pref("view", view); }
  close(); render(); toast(late && finance() ? `Added. It earns once it's in the plan.` : `Added to ${where}.`, late && finance() && tab === "today" ? "plan" : "", "Open Plan");
};
document.addEventListener("submit", e => {
  e.preventDefault();
  if (e.target.id === "addtask") return addTask(e.target);
  if (e.target.id !== "f") return;
  const f = new FormData(e.target), { kind, id, activate, back } = open, name = f.get("name").trim(); if (!name) return;
  if (kind === "group") {
    let g = S.groups.find(x => x.id === id); if (!g) S.groups.push(g = { id: uid(), order: S.groups.length, archived: false });
    g.name = name; const about = f.get("about").trim(); if (about) g.about = about; else delete g.about;
    if (f.get("parent")) g.parent = f.get("parent"); else if (f.has("parent")) delete g.parent;
  } else { const h = saveHabit(f, id, activate); if (!id) { save(); return added(h, f.get("to")); } }
  save(); render();
  if (kind === "group" || back === "manage") manageSheet(); else select(sel.type, sel.id);
});
/* a tap never outlines the button it lands on; moving by keyboard still does */
document.addEventListener("pointerdown", () => { document.documentElement.dataset.tap = ""; }, true);
document.addEventListener("keydown", e => { if (e.key === "Tab" || e.key.startsWith("Arrow")) delete document.documentElement.dataset.tap; }, true);
document.addEventListener("keydown", e => {
  if (typing && e.target.name === typing && ["Enter", "Escape"].includes(e.key)) { const was = typing; e.preventDefault(); typing = ""; render(); return $(`[data-field=${was}]`).focus(); }
  if (menu && e.key === "Escape") return closeMenu();
  if (menu && ["ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); const x = document.activeElement, to = e.key === "ArrowDown" ? x.nextElementSibling : x.previousElementSibling; if (to && x.dataset.miss) to.focus(); return; }
  if (e.key !== "Escape" || dialog.open) return; if (!sheet.hidden) close(); else if (PAGES[tab]) closePage(); });
/* move to the new day at midnight, or on return to the app. A note being typed keeps its day open. */
const newDay = () => {
  const t = today(); if (t === lastToday) return;
  if (day === lastToday) { if (draft && draft.day === day) unlocked = day; else { day = t; unlocked = null; } }
  lastToday = t; save(); refresh();
};
const atMidnight = () => { const d = new Date(); setTimeout(() => { newDay(); atMidnight(); }, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) - d + 50); };
atMidnight();
["visibilitychange", "focus", "pageshow"].forEach(x => window.addEventListener(x, () => { if (!document.hidden) newDay(); }, true));

if (!undoable()) pref("undo", ""); /* its days are over */
if (fresh) NEWS.forEach(x => snooze(x.id, NEVER));
if (!KINDS[view]) view = "day";
migrate(); save(); render();
/* an optional starter.json beside the app fills an empty first run; it holds personal data, so it is not in the repository */
if (fresh || S.sample) fetch("starter.json").then(r => r.ok ? r.json() : null).then(x => { if (!x || !valid(x)) return; if (fresh) { S = x; migrate(); save(); } else starter = x; render(); }).catch(() => {});
if ("serviceWorker" in navigator && location.protocol === "https:" && !location.hostname.endsWith("claude.ai")) {
  /* an installed app can stay open for days, so look for an update on each return and reload once it is ready, but never while something is open or half typed */
  const sw = navigator.serviceWorker; let had = !!sw.controller, ready = false, reg;
  const swap = () => { if (ready && !draft && sheet.hidden && !dialog.open) location.reload(); };
  sw.addEventListener("controllerchange", () => { ready = had; had = true; swap(); });
  document.addEventListener("visibilitychange", () => { swap(); if (!document.hidden && reg) reg.update().catch(() => {}); });
  sw.register("sw.js").then(r => { reg = r; }).catch(() => {});
}
})();
