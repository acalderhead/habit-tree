"""Browser checks for Habit Investor. Run from anywhere: python tests/test_app.py [part of a test name ...]"""
import csv
import io
import json
import re
import sys
import threading
from datetime import date, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
KEY = "habitTree.v1"


class Handler(SimpleHTTPRequestHandler):
    # Windows can map .js to text/plain, which blocks the service worker, and .md to nothing, which starts a download
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".css": "text/css", ".md": "text/plain"}

    def log_message(self, *args):
        pass

    def do_GET(self):
        # a private starter.json on this computer must not change the tests
        if self.path.startswith("/starter.json"):
            return self.send_error(404)
        super().do_GET()


def day(offset):
    return (date.today() + timedelta(offset)).isoformat()


def sample_state():
    habit = {"groupId": "g1", "archived": False, "created": day(-10)}
    return {
        "v": 1,
        "sample": False,
        "groups": [{"id": "g1", "name": "Health", "order": 0, "archived": False}],
        "habits": [
            {"id": "h1", "name": "Walk", "value": 2, "order": 0, **habit},
            {"id": "h2", "name": "Read", "value": 1, "order": 1, **habit},
        ],
        "log": {day(-3): ["h1", "h2"], day(-2): ["h1"], day(-1): ["h1", "h2"]},
    }


def commit_amounts(raw):
    """A month pays only once it is committed to, so commit each month that has amounts."""
    state = json.loads(raw)
    amounts = {}
    for habit in state["habits"]:
        for month, goal in habit.get("bonus", {}).items():
            amounts.setdefault(month, {})[habit["id"]] = goal["amount"]
    active = [h["id"] for h in state["habits"] if h.get("spans") != []]
    for month, items in amounts.items():
        plan = {"amount": round(sum(items.values()), 2), "misses": {"daily": 3, "weekly": 0}, "items": {i: 2 for i in active}, "on": f"{month}-01"}
        state.setdefault("plans", {}).setdefault(month, plan)
    return json.dumps(state)


class App:
    def __init__(self, browser, url, raw=None, width=375, now=None, ticking=None, committed=False):
        context = browser.new_context(viewport={"width": width, "height": 812}, accept_downloads=True)
        self.page = context.new_page()
        self.page.set_default_timeout(8000)
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        if now:
            self.page.clock.set_fixed_time(now)
        if ticking:
            self.page.clock.install(time=ticking)
        if committed:
            raw = commit_amounts(raw)
        if raw is not None:
            self.page.goto(url + "README.md")  # same origin, without starting the app
            self.page.evaluate("([k, r]) => localStorage.setItem(k, r)", [KEY, raw])
        self.page.goto(url)

    def click(self, *selectors):
        for selector in selectors:
            self.find(selector)
            # reaching a goal opens a popover over the page
            self.page.evaluate("s => { const d = document.querySelector('dialog.cheer[open]'); if (d && !d.matches(`:has(${s})`) && !document.querySelector(s)?.closest('dialog')) d.close() }", selector)
            self.page.click(selector)

    def view(self, name):
        """A tab, or one of the views on Punch: day, week, projects or all."""
        if name in ("day", "week", "projects", "all"):
            self.view("today")
            switch = self.page.locator(f"[data-pick=view][data-v={name}][aria-pressed=false]")
            if switch.count():
                switch.evaluate("x => x.click()")
        elif not self.page.locator(f"[data-tab={name}][aria-current]").count():
            self.page.locator(f"[data-tab={name}]").evaluate("x => x.click()")

    def find(self, selector):
        """Open the view that holds the selector."""
        if self.page.locator(selector).count():
            return
        for name in ["day", "all"]:
            self.view(name)
            if self.page.locator(selector).count():
                return

    def all_items(self, *selectors):
        self.view("month")
        self.page.click("[data-pick=plan][data-v=ideas]")
        self.click(*selectors)

    def new_item(self, kind="habit"):
        self.all_items(".add", f"[data-pick=kind][data-v={kind}]")

    def choose(self, field, value):
        self.page.click(f"[data-drop={field}]")
        self.page.click(f"[data-set='{value}']")

    def add_item(self, name, to="now", group="g1", often="daily", kind="habit"):
        """Fill in everything a new item needs."""
        self.new_item(kind)
        self.page.fill("[name=name]", name)
        self.choose("group", group)
        if kind == "habit":
            self.choose("cadence", often)
        self.page.click(f"[data-pick=putin][data-v={to}]")
        self.page.click("[data-a=additem]")

    def commit(self, total=None, month=None):
        """Commit the month on screen, or the next one."""
        self.view("month")
        if month:
            self.click("[data-mo='1']")
        if total is not None:
            self.type_total(str(total))
        self.click("[data-a=commit]")

    def type_total(self, amount):
        if not self.page.locator("[name=total]").is_editable():
            self.page.click("[data-field=total]")
        self.page.fill("[name=total]", amount)

    def ideas(self, *ids):
        """Put items into the month on screen, or take them out again."""
        self.view("month")
        self.click("[data-pick=plan][data-v=ideas]", *(f"[data-stage='{i}']" for i in ids), "[data-pick=plan][data-v=month]")

    def stored(self):
        return json.loads(self.page.evaluate("k => localStorage.getItem(k)", KEY))

    def dash(self, name):
        """A view in Dashboard: month (Progress), trends or payouts."""
        self.view("progress")
        self.page.locator(f"[data-pick=dash][data-v={name}]").evaluate("x => x.click()")

    def total(self):
        """Everything earned, from the last row in Payouts."""
        self.dash("payouts")
        return self.page.locator(".pays .sum b").inner_text()

    def earned(self):
        """Today's bars, then the month's, each with its money last."""
        read = lambda: [" ".join(t.split()) for t in self.page.locator(".mt .mh").all_inner_texts()]
        self.view("day")
        rows = sorted(read(), key=lambda row: "$" in row)
        self.dash("month")
        return rows + sorted(read(), key=lambda row: "$" in row)

    def facts(self):
        """The bars and tables on an item's page, as one line of text."""
        return " ".join(self.page.locator(".item").inner_text().split())

    def names(self):
        self.view("all")
        return self.page.locator("#today .nm").all_inner_texts()

    def import_file(self, content):
        self.click("[data-tab=settings]")
        self.page.set_input_files("#imp", files=[{"name": "b.json", "mimeType": "application/json", "buffer": content}])
        self.page.wait_for_timeout(300)

    def download(self, selector):
        with self.page.expect_download() as info:
            self.click(selector)
        return Path(info.value.path()).read_bytes()


def test_value_change_keeps_past(new_app, server):
    state = sample_state()
    state["habits"][0].update(value=5, past=[{"to": day(-1), "value": 2}])
    app = new_app(json.dumps(state))
    assert app.total() == "$8.00"
    app.click("[data-t=h1]")
    assert app.total() == "$13.00"
    app.click("[data-go='-1']")
    assert app.earned()[:2] == ["2 of 2 Done", "$3.00 of $3.00 Earned"]


def test_past_day_is_locked(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-go='-1']")
    assert app.page.locator("#today [data-t=h1]").is_disabled()
    app.click("[data-a=unlock]", "[data-t=h1]")
    assert app.stored()["log"][day(-1)] == ["h2"]


def test_archived_habit_stays_in_past(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-h=h2]", "[data-edit=h2]", "[data-arch=h2]", "[data-a=yes]")
    assert app.names() == ["Walk"] and app.total() == "$8.00"
    app.click("[data-go='-1']")
    assert app.names() == ["Walk", "Read"]


def test_archived_group_stays_in_past_and_restores(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.all_items("[data-gedit=g1]", "[data-arch=g1]", "[data-a=yes]")
    assert app.names() == []
    app.click("[data-go='-1']")
    assert app.names() == ["Walk", "Read"]
    app.all_items("[data-pick=show][data-v=all]")
    assert app.page.locator("#plist").inner_text().count("Walk") == 0  # archived with its group
    app.click("[data-pick=show][data-v=archived]", "[data-gedit=g1]", "[data-unarch=g1]")
    app.view("day")
    app.click("[data-a=today]")
    assert app.names() == ["Walk", "Read"]


def test_bad_import_changes_nothing(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.import_file(b'{"v":1,"habits":[]}')
    assert app.stored() == {**sample_state(), "mixed": True}


def test_backup_round_trip(new_app, server):
    source = new_app(json.dumps(sample_state()))
    source.click("[data-tab=settings]")
    target = new_app()
    target.import_file(source.download("[data-a=export]"))
    target.click("[data-a=yes]")
    assert target.stored() == {**sample_state(), "mixed": True}


def test_share_backup(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.page.evaluate("""() => {
        navigator.canShare = d => d.files.length === 1;
        navigator.share = async d => { window.shared = [d.files[0].name, await d.files[0].text()]; if (window.fail) throw new DOMException("", window.fail); };
    }""")
    app.click("[data-tab=settings]", "[data-a=share]")
    app.page.wait_for_function("window.shared")
    name, text = app.page.evaluate("window.shared")
    assert name == f"habits-{day(0)}.txt"
    app.page.evaluate("window.fail = 'AbortError'")  # closing the share menu is not an error
    app.click("[data-a=share]")
    app.page.wait_for_timeout(100)
    assert app.page.locator("#ask").is_hidden()
    app.page.evaluate("window.fail = 'NotAllowedError'")
    app.click("[data-a=share]")
    assert "Export it instead" in app.page.locator("#ask p").inner_text()
    app.download("#ask [data-a=yes]")  # the button does it
    target = new_app()
    target.import_file(text.encode())
    target.click("[data-a=yes]")
    assert target.stored() == {**sample_state(), "mixed": True}


def test_share_is_hidden_when_unsupported(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.page.evaluate("navigator.canShare = undefined")
    app.click("[data-tab=settings]")
    assert app.page.locator("[data-a=share]").count() == 0 and app.page.locator("[data-a=export]").count() == 1


def test_unreadable_data_is_set_aside(new_app, server):
    raw = json.dumps(sample_state())[:-5]
    app = new_app(raw)
    app.click("[data-tab=settings]")
    assert app.download("[data-a=getbad]").decode() == raw


def test_first_visit_is_empty(new_app, server):
    app = new_app()
    assert app.page.locator(".empty").count() == 1 and app.stored() == {"v": 1, "sample": False, "groups": [], "habits": [], "log": {}, "mixed": True}
    app.click(".empty [data-a=newhabit]")
    app.page.fill("[name=name]", "Walk")
    app.click("[data-a=additem]")
    app.page.fill("[name=group]", "Health")  # the first item needs a group
    app.page.keyboard.press("Enter")
    app.choose("cadence", "daily")
    app.click("[data-pick=putin][data-v=now]", "[data-a=additem]")
    assert app.names() == ["Walk"]


def test_clear_sample(new_app, server):
    app = new_app(json.dumps({**sample_state(), "sample": True}))
    app.click("[data-tab=settings]", "[data-a=clearsample]", "[data-a=yes]")
    assert app.stored()["habits"] == []


MONTH_END = "2026-12-31T12:00:00"


def december(count):
    return [f"2026-12-{n:02d}" for n in range(1, count + 1)]


def plan(days=(), **fields):
    """One habit in a fixed December, done on the given days."""
    habit = {"id": "h1", "name": "Walk", "groupId": "g1", "value": 0, "order": 0, "archived": False, "created": "2026-11-01", "priority": 2, **fields}
    groups = [{"id": "g1", "name": "Health", "order": 0, "archived": False}]
    return {"v": 1, "sample": False, "groups": groups, "habits": [habit], "log": {d: ["h1"] for d in days}}


def bonus(amount, **full):
    return {"bonus": {"2026-12": {"amount": amount, **full}}}


def test_bonus_pays_a_daily_rate_up_to_the_cap(new_app, server):
    # 50 / 28 (31 days less 3 misses) for each day done, rounded as a running total; a perfect month pays no more
    for count, total in [(1, "$1.79"), (20, "$35.71"), (27, "$48.21"), (28, "$50.00"), (31, "$50.00")]:
        app = new_app(json.dumps(plan(december(count), **bonus(50, pct=90))), committed=True, now=MONTH_END)
        assert app.total() == f"{total}", (count, app.total())
    app = new_app(json.dumps(plan(december(25), **bonus(30, days=20))), committed=True, now=MONTH_END)
    assert app.total() == "$26.79"  # an item once had its own goal; only the misses allowed count now


def test_bonus_counts_a_week_once(new_app, server):
    app = new_app(json.dumps(plan(["2026-12-07", "2026-12-08"], cadence="weekly", **bonus(20))), committed=True, now=MONTH_END)
    assert app.total() == "$4.00"


def test_bonus_change_keeps_past_months(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50, pct=90))), now="2027-01-05T12:00:00")
    app.commit(100)
    assert app.total() == "$35.71"
    assert app.stored()["habits"][0]["bonus"] == {"2026-12": {"amount": 50}, "2027-01": {"amount": 100}}


def test_status(new_app, server):
    def label(state, now="2026-12-20T12:00:00"):
        app = new_app(json.dumps(state), now=now)
        app.view("all")
        return app.page.locator("#today .mk").first.get_attribute("aria-label").split(", ")[-1]

    assert label(plan(december(19))) == "On track"
    assert label(plan(december(18))) == "At risk"  # yesterday was missed; today is not over yet
    assert label(plan(december(17))) == "Off track"
    assert label(plan(["2026-12-10", "2026-12-20"])) == "On track"  # done today, whatever came before
    assert label(plan(["2026-12-10", "2026-12-19"])) == "On track"
    assert label(plan([], spans=[{"from": "2026-12-20"}])) == "On track"
    assert label(plan(["2026-12-14"], cadence="weekly")) == "On track"
    assert label(plan(["2026-12-07"], cadence="weekly")) == "At risk"
    assert label(plan(["2026-11-30"], cadence="weekly")) == "Off track"


def test_an_idea_starts_with_its_month(new_app, server):
    app = new_app(json.dumps(plan([], spans=[])), now=MONTH_END)
    app.view("all")
    assert app.page.locator("#today [data-t=h1]").count() == 0
    app.ideas("h1")
    app.commit(10)  # an idea starts when the month it is in is committed to
    assert app.stored()["habits"][0]["spans"] == [{"from": "2026-12-31"}]
    app.view("today")
    app.click("[data-t=h1]")
    assert app.stored()["log"] == {"2026-12-31": ["h1"]}


def test_project_tasks(new_app, server):
    app = new_app(json.dumps(plan([], kind="okr")), committed=True, now=MONTH_END)
    page = app.page
    row = lambda: page.locator(".tasks .sh span").inner_text()
    projects = lambda: next(r for r in app.earned() if "Projects" in r)
    tasks = lambda: app.stored()["habits"][0]["tasks"]
    assert projects() == "0 of 1 Projects"  # without tasks, the project counts as one
    app.view("projects")
    app.click("[data-h=h1]")
    assert page.locator("[name=pct]").count() == 0
    for name in ["<b>Outline</b>", "Draft", "Typo"]:
        page.fill("[name=task]", name)
        page.keyboard.press("Enter")
    assert page.evaluate("document.activeElement.name") == "task"  # ready for the next one
    assert page.locator(".tn").all_inner_texts() == ["<b>Outline</b>", "Draft", "Typo"]
    page.fill("[name=note]", "Half typed")
    page.locator("[data-untask]").last.click()
    app.click("[data-a=yes]")
    page.locator("#app [data-task]").first.click()
    assert page.locator("[name=note]").input_value() == "Half typed"
    assert row() == "1 of 2"
    assert [task.get("done") for task in tasks()] == ["2026-12-31", None]
    app.click("[data-finish]")
    assert "1 task is still open" in page.locator("#ask").inner_text()
    app.click("[data-a=yes]")
    assert "Status Complete" in app.facts()
    app.click("[data-finish]")
    assert projects() == "1 of 2 Projects" and page.evaluate("[...document.querySelectorAll('.seg i')].map(x => x.className)") == ["f", ""]
    assert app.stored()["habits"][0]["finished"] == ""


def test_old_percent_reports_still_load(new_app, server):
    def state(pct):
        return json.dumps({**plan([], kind="okr"), "reports": {"2026-12-10": {"h1": {"pct": pct, "note": "Old"}}}})

    app = new_app(state(100), now="2026-12-23T12:00:00")
    app.click("[data-h=h1]")
    assert "Status Complete" in app.facts()
    app = new_app(state(60), now="2026-12-10T12:00:00")
    app.click("[data-h=h1]")
    assert "%" not in app.facts()
    app.page.fill("[name=note]", "New")
    assert app.stored()["reports"]["2026-12-10"]["h1"] == {"note": "New", "pct": 60}


def test_finance_mode(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50, pct=90))), committed=True, now="2026-12-21T12:00:00")
    page = app.page
    before = app.stored()["habits"]
    assert app.earned() == ["0 of 1 Done", "$0.00 of $1.79 Earned", "20 of 31 Daily", "$35.71 of $50.00 Earned"] and "$" in page.locator("#app").inner_text()
    app.view("today")
    app.click("[data-tab=settings]", "[data-flip=finance]")
    page.reload()
    assert app.earned() == ["0 of 1 Done", "20 of 31 Done", "20 of 31 Daily"]
    for name in ["progress", "month", "day", "week", "projects", "all"]:
        app.view(name)
        assert "$" not in page.locator("#app").inner_html(), name
    app.dash("trends")
    assert "$" not in page.locator("#app").inner_html() and page.locator("[data-pick=dash]").all_inner_texts() == ["Progress", "Trends"]
    app.view("all")
    app.click("[data-h=h1]")
    assert "20 of 20 Done So Far" in app.facts()
    app.click("[data-edit=h1]")
    assert "$" not in page.locator("#app").inner_html()
    page.click("[data-a=back]")
    assert "$" not in page.locator("#app").inner_html() and page.locator("h1").inner_text() == "Walk"
    after = app.stored()["habits"]
    assert after[0]["bonus"] == before[0]["bonus"] and after[0]["value"] == before[0]["value"]
    app.click("[data-tab=settings]", "[data-flip=finance]")
    assert app.total() == "$35.71" and len(app.earned()) == 4


def test_first_plan(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "h2"}, {**base, "id": "w1", "cadence": "weekly"}, {**base, "id": "o1", "kind": "okr"}, {**base, "id": "x1", "spans": []}]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    page = app.page
    amounts = lambda: {h["id"]: h["bonus"]["2026-12"]["amount"] for h in app.stored()["habits"] if h.get("bonus")}
    app.click("#today [data-t=h1]")  # counts once the month is committed to
    app.click(".bell", "[id='note-plan-2026-12']")
    app.click("[data-a=commit]")
    assert "plans" not in app.stored() and "Set a total" in page.locator("#toast").inner_text()
    app.commit(100)
    assert amounts() == {"h1": 25, "h2": 25, "w1": 25, "o1": 25}  # not ideas
    assert app.stored()["plans"]["2026-12"] == {"amount": 100, "misses": {"daily": 3, "weekly": 0}, "items": {"h1": 2, "h2": 2, "w1": 2, "o1": 2}, "on": "2026-12-02", "until": "2026-12-03", "tasks": {"o1": []}} and app.stored()["scale"] == 2
    assert page.locator("#pfoot").inner_text().startswith("Committed on December 2") and page.locator("[data-a=commit]").count() == 0
    assert app.earned()[-1] == "$0.89 of $100.00 Earned"
    app.view("today")
    assert page.locator(".ask").count() == 0

    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    app.view("month")
    app.click("[data-tab=settings]", "[data-flip=finance]")
    app.commit()  # without money, a plan is just the items
    assert app.stored()["finance"] is False and "amount" not in app.stored()["plans"]["2026-12"]
    app = new_app(json.dumps(plan([], spans=[])), now="2026-12-02T12:00:00")
    app.click(".bell")
    assert app.page.locator("[id^=note-plan]").count() == 0  # nothing active to plan


def test_changes_wait_for_a_commit(new_app, server):
    state = {**plan(december(2)), "plans": {"2026-12": {"amount": 60, "tolerance": 10, "items": {"h1": 2, "h2": 2}, "on": "2026-12-01"}}}
    base = {**state["habits"][0], **bonus(30, pct=90)}
    state["habits"] = [base, {**base, "id": "h2", "name": "Read"}]
    app = new_app(json.dumps(state), now="2026-12-03T12:00:00")
    page = app.page
    foot = lambda: page.locator("#pfoot").inner_text()
    amounts = lambda: [h.get("bonus", {}).get("2026-12", {}).get("amount") for h in app.stored()["habits"]]
    earned = lambda: app.earned()[-1]
    assert earned() == "$2.14 of $60.00 Earned"

    # a habit added during the month changes nobody's pay until the plan is committed again
    app.add_item("Stretch")
    assert amounts() == [30, 30, None] and earned() == "$2.14 of $60.00 Earned"
    app.view("month")
    page.click("[data-pick=plan][data-v=month]")
    new = app.stored()["habits"][2]["id"]
    app.click(f"[data-wt='{new}'][data-v='2']")
    assert "Commit Changes" in foot() and page.locator("[data-amt=h1]").inner_text() == "$20.00" and "$2.14 becomes $1.43" in foot()
    page.reload()  # a draft is kept
    app.view("month")
    assert "$2.14 becomes $1.43" in foot()
    app.click("[data-a=discard]")
    assert "drafts" not in app.stored() and earned() == "$2.14 of $60.00 Earned"
    app.ideas(new)
    app.click(f"[data-wt='{new}'][data-v='2']", "[data-a=commit]")
    assert amounts() == [20, 20, 20] and earned() == "$1.43 of $60.00 Earned"

    # taking an item out ends it, once committed
    app.view("month")
    app.ideas("h2")
    assert "1 to Remove" in foot() and "spans" not in app.stored()["habits"][1]
    app.click("[data-a=commit]")
    assert app.stored()["habits"][1]["spans"] == [{"from": "2026-11-01", "to": "2026-12-02"}] and amounts()[0] == 30


def test_next_month_needs_its_own_commit(new_app, server):
    state = {**plan(december(20)), "plans": {"2026-12": {"amount": 60, "tolerance": 10, "items": {"h1": 4.5, "h2": 2}, "on": "2026-12-01"}}}
    base = state["habits"][0]
    state["habits"] = [{**base, "priority": 3, **bonus(40, pct=90)}, {**base, "id": "h2", "name": "Read", **bonus(20, pct=90)}, {**base, "id": "x1", "name": "Chess", "spans": []}]
    app = new_app(json.dumps(state), now="2026-12-28T12:00:00")
    page = app.page
    assert page.locator(".bell").count() and "plan-2027-01" not in page.locator("#app").inner_html()
    app.view("month")
    app.click("[data-mo='1']")
    assert page.locator("[data-a=commit]").count() == 0 and "starting December 29" in page.locator("#pfoot").inner_text()
    page.clock.set_fixed_time("2026-12-29T12:00:00")
    page.reload()
    app.click(".bell", "[id='note-plan-2027-01']")
    assert page.locator("[name=total]").input_value() == "$60.00" and "Commit to January" in page.locator("#pfoot").inner_text()
    assert page.locator("[data-wt=h1][aria-pressed=true]").evaluate_all("x => x.map(b => b.dataset.v)") == ["4"]  # a boost is not carried over
    page.click("[data-pick=plan][data-v=ideas]")
    app.click("[data-stage=h2]", "[data-stage=x1]", "[data-pick=plan][data-v=month]", "[data-wt=x1][data-v='2']")
    assert "2 Items, 1 to Add, 1 to Remove" in page.locator("#pfoot").inner_text()
    app.type_total("100")
    app.click("[data-a=commit]")
    habits = app.stored()["habits"]
    assert habits[1]["spans"] == [{"from": "2026-11-01", "to": "2026-12-31"}] and habits[2]["spans"] == [{"from": "2027-01-01"}]
    assert habits[0]["bonus"] == {"2026-12": {"amount": 40}, "2027-01": {"amount": 66.67}}
    assert app.earned()[-1].endswith("of $60.00 Earned")  # December stays as it was
    page.clock.set_fixed_time("2027-01-02T12:00:00")
    page.reload()
    assert app.names() == ["Walk", "Chess"] and app.earned()[-1] == "$0.00 of $100.00 Earned"

    # a month without a commitment earns nothing, and it can't be committed to once it is over
    page.clock.set_fixed_time("2027-02-01T12:00:00")
    page.reload()
    app.view("day")
    app.click("#today [data-t=h1]")
    assert set(page.locator("#today .amt").all_inner_texts()) == {""}
    page.clock.set_fixed_time("2027-03-02T12:00:00")
    page.reload()
    app.click(".bell")
    assert page.locator("[id='note-plan-2027-02']").count() == 0
    app.view("month")
    app.click("[data-mo='-1']")
    assert page.locator("[data-a=commit]").count() == 0 and "You didn't commit to February" in page.locator("#pfoot").inner_text()


def test_older_totals_become_a_plan(new_app, server):
    state = {**plan(december(20)), "budget": {"amount": 60, "through": "2026-12"}, "tolerance": 15}
    base = {**state["habits"][0], "bonus": {"2026-11": {"amount": 25, "pct": 85}, "2026-12": {"amount": 30, "pct": 85}}}
    state["log"]["2026-11-10"] = ["h1"]
    state["habits"] = [{**base, "boost": "2026-12", "priority": 1}, {**base, "id": "h2", "name": "Read", "priority": 3}, {**base, "id": "x1", "spans": [], "bonus": {"2026-12": {"amount": 0, "pct": 85}}}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    stored = app.stored()
    november = {"amount": 50, "items": {"h1": 1, "h2": 4}, "on": "2026-11-01", "misses": {"daily": 3, "weekly": 0}}
    assert stored["plans"] == {"2026-11": november, "2026-12": {"amount": 60, "items": {"h1": 6, "h2": 4}, "on": "2026-12-21", "misses": {"daily": 5, "weekly": 0}}} and "budget" not in stored and "boost" not in stored["habits"][0]
    assert app.earned()[-1] == "$23.08 of $60.00 Earned"  # 15% is about 5 days, so 20 of 26
    assert app.total() == "$24.01"  # November keeps its amount too, and has the usual 3 misses
    app.view("month")
    assert app.page.locator("#pfoot").inner_text().startswith("Committed on December 21")
    assert app.page.locator("[data-amt]").all_inner_texts() == ["$30.00", "$30.00"]  # as they were committed, not split again
    source = json.dumps(stored).encode()
    target = new_app(now="2026-12-21T12:00:00")
    target.import_file(source)
    target.click("[data-a=yes]")
    assert target.stored() == stored


def test_done_by_week(new_app, server):
    state = plan(["2026-12-14", "2026-12-15", "2026-12-21"], **bonus(50, pct=90))
    state["habits"].append({**state["habits"][0], "id": "o1", "kind": "okr", "bonus": {}})
    state["log"]["2026-12-15"].append("o1")  # worked on, not done
    app = new_app(json.dumps(state), committed=True, now="2026-12-21T12:00:00")
    app.dash("trends")
    total, week = app.page.locator("#app .total"), app.page.locator("#app [data-week]")
    assert [week.nth(n).get_attribute("title") for n in [51, 52]] == ["Dec 13 to Dec 19: 29%, 2 of 7", "Dec 20 to Dec 26: 50%, 1 of 2"]  # today counts once it is done
    usual = total.inner_text()
    touch = lambda selector: app.page.locator(selector).dispatch_event("click")  # a finger has no pointer to hover with
    touch("#app [data-week]:nth-child(52)")
    assert total.inner_text() == "29% done Dec 13 to Dec 19"
    app.page.mouse.move(40, 300)
    assert total.inner_text() == "29% done Dec 13 to Dec 19"  # a tap holds it
    touch("h1")
    assert total.inner_text() == usual  # until something else is tapped
    touch("#app [data-week]:nth-child(52)")
    touch("#app [data-week]:nth-child(52)")
    assert total.inner_text() == usual  # or the same week is


def test_notifications(new_app, server):
    app = new_app(json.dumps(plan(december(20))), now="2026-12-28T12:00:00")
    page = app.page
    level = lambda: page.locator(".bell").get_attribute("data-level")
    note = lambda i: " ".join(page.locator(f"[id='note-{i}']").inner_text().split())

    def on(day):
        page.clock.set_fixed_time(f"{day}T12:00:00")
        page.reload()
        return level()

    def look():
        """What the page lists, with the new ones marked. Looking clears the dot."""
        app.click(".bell")
        seen = [x.get_attribute("id")[5:] + ("*" if "new" in x.get_attribute("class") else "") for x in page.locator(".nt").all()]
        app.click("[data-a=back]")
        assert level() == "" and page.locator(".bell").is_visible()
        return seen

    page.evaluate("localStorage.setItem('habitTree.muted', 'news')")  # new features have their own test
    assert level() == "late"  # December was never committed
    app.click(".bell")
    assert note("plan-2026-12") == "December Is Not Committed Nothing you check off earns until you commit. Commit"
    app.click("[data-a=back]")
    assert look() == ["plan-2026-12"] and on("2026-12-28") == ""  # it stays, and is no longer new

    assert on("2026-12-29") == "soon"  # January opens
    app.click(".bell")
    assert note("plan-2027-01") == "January Starts Soon Commit by January 3 to count the whole month. Commit"
    app.click("[data-a=back]")
    assert on("2026-12-31") == ""
    assert on("2027-01-01") == "soon" and look() == ["plan-2027-01*", "backup*"] and on("2027-01-02") == ""
    assert on("2027-01-03") == "soon" and look() == ["plan-2027-01*", "backup"]  # the last day
    assert on("2027-01-04") == "late" and look() == ["plan-2027-01*", "backup"]
    assert on("2027-01-10") == "" and on("2027-01-11") == "late"  # then once a week

    app = new_app(now="2026-12-21T12:00:00")
    page = app.page
    assert level() == ""  # nothing to say to someone new
    app.click(".bell")
    assert "All Caught Up" in page.locator("#app").inner_text()


def test_backup_reminder(new_app, server):
    def said(day, log, backed=""):
        app = new_app(json.dumps(plan(log)), now=f"{day}T12:00:00")
        app.page.evaluate("x => localStorage.setItem('habitTree.backed', x)", backed)
        app.page.reload()
        app.click(".bell")
        found = app.page.locator("#note-backup")
        return " ".join(found.inner_text().split()) if found.count() else ""

    assert said("2026-12-31", ["2026-12-03"]) == ""
    assert said("2027-01-01", ["2026-12-03"]) == "You Have No Backup Your data is only on this device. Back Up"
    assert said("2027-01-31", ["2026-12-04"]) == ""  # December was not a whole month
    assert said("2027-02-01", ["2026-12-04"]).startswith("You Have No Backup")
    assert said("2027-01-07", ["2026-12-03"], "2026-12-25") == ""  # too recent to call old
    assert said("2027-01-08", ["2026-12-03"], "2026-12-25") == "Your Last Backup Is Old You last backed up on December 25. Back Up"
    assert said("2027-01-31", ["2026-12-03"], "2027-01-01") == ""


def test_new_features(new_app, server):
    def start(day, log):
        app = new_app(json.dumps(plan(log)), committed=True, now=f"{day}T12:00:00")
        app.click(".bell")
        return app, lambda: app.page.locator("#note-dashboard").count()

    app, shown = start("2027-01-10", ["2026-12-20"])
    assert shown() == 1
    app.click("#note-dashboard")
    assert app.page.locator("h1").inner_text() == "Dashboard"
    app.click(".bell")
    assert shown() == 0  # opening it closes it
    assert start("2027-02-01", ["2026-12-20"])[1]() == 1 and start("2027-02-02", ["2026-12-20"])[1]() == 0  # 30 days
    assert start("2027-01-10", ["2027-01-05"])[1]() == 0  # never the old version


def test_payouts(new_app, server):
    app = new_app(json.dumps(plan(december(31), **bonus(50, pct=90))), committed=True, now="2027-01-05T12:00:00")
    rows = lambda: [" ".join(x.split()) for x in app.page.locator(".pays .r:not(.cols):not(.sum)").all_inner_texts()]
    head = lambda: app.page.locator(".solo").inner_text()
    toast = lambda: app.page.locator("#toast").inner_text()
    app.click(".bell")
    assert " ".join(app.page.locator("#note-pay").inner_text().split()) == "December Has Ended Pay yourself the $50.00 you earned. Mark Paid"
    app.click("[data-paid='2026-12']")
    asked = app.page.locator("#ask").inner_text()
    assert "Mark December as Paid?" in asked and "You earned $50.00. This locks after January 8." in asked and "paid" not in app.stored()
    app.click("[data-a=yes]")
    assert app.stored()["paid"] == {"2026-12": {"amount": 50, "on": "2027-01-05"}} and app.page.locator("#note-pay").count() == 0
    app.dash("payouts")
    assert rows() == ["Jan 2027 So far $0.00", "Dec 2026 Locks after Jan 8 $50.00"] and head() == "All Paid"

    # it can be unlocked for 3 days, in case it was a mistake
    app.click("[data-paid='2026-12']")
    assert "Unlock December?" in app.page.locator("#ask").inner_text()
    app.click("#ask [data-a=no]")
    assert "2026-12" in app.stored()["paid"]
    app.click("[data-paid='2026-12']", "[data-a=yes]")
    assert app.stored()["paid"] == {} and head() == "$50.00 to Pay"
    app.click("[data-paid='2026-12']", "[data-a=yes]")
    app.page.clock.set_fixed_time("2027-01-08T12:00:00")
    app.page.reload()
    app.dash("payouts")
    assert rows()[1] == "Dec 2026 Locks after Jan 8 $50.00"  # the last day
    app.page.clock.set_fixed_time("2027-01-09T12:00:00")
    app.page.reload()
    app.dash("payouts")
    assert rows()[1] == "Dec 2026 Paid Jan 5 $50.00"
    app.click("[data-paid='2026-12']")
    assert "December is paid and locked." in toast() and "2026-12" in app.stored()["paid"] and app.page.locator("#ask").is_hidden()

    # nothing in a paid month can be edited
    app.view("day")
    app.click("[data-a=calendar]", "[data-month='-1']", "[data-day='2026-12-20']")
    assert app.page.locator("#tool").get_attribute("data-a") == "paidday"
    app.click("#tool")
    assert "December is paid" in toast()
    app.page.locator("#today [data-t=h1]").click(force=True)
    assert "December is paid" in toast() and "h1" in app.stored()["log"]["2026-12-20"]

    # a month paid by an older version, which earned more afterward, owes only the difference
    app = new_app(json.dumps({**plan(december(20), **bonus(50, pct=90)), "paid": {"2026-12": {"amount": 30, "on": "2027-01-01"}}}), committed=True, now="2027-01-05T12:00:00")
    app.dash("payouts")
    assert rows()[1] == "Dec 2026 $5.71 to pay $35.71"
    app.click("[data-paid='2026-12']")
    assert "$5.71 is left to pay." in app.page.locator("#ask").inner_text()
    app.click("[data-a=yes]")
    assert app.stored()["paid"]["2026-12"]["amount"] == 35.71
    app.click("[data-paid='2026-12']", "[data-a=yes]")
    assert app.stored()["paid"]["2026-12"] == {"amount": 30, "on": "2027-01-01"}  # unlocking brings back what was paid before


def test_older_payouts_fold_away(new_app, server):
    months = [f"{2025 + (n + 7) // 12}-{(n + 7) % 12 + 1:02d}" for n in range(17)]  # August 2025 through December 2026
    paid = {m: {"amount": 2, "on": f"{m}-28"} for m in months[:-1]}
    state = {**plan([f"{m}-10" for m in months], created="2025-08-01", bonus={m: {"amount": 28} for m in months}), "paid": paid}
    app = new_app(json.dumps(state), committed=True, now="2027-01-05T12:00:00")
    fold = app.page.locator(".pays details")
    app.dash("payouts")
    assert app.page.locator(".pays .cols").inner_text().split()[0] == "18" and app.page.locator(".pays > .r:not(.cols):not(.sum)").count() == 12
    assert fold.locator("summary").inner_text() == "6 Earlier Months" and fold.get_attribute("open") is None
    total = app.page.locator(".pays .sum b").inner_text()
    assert abs(float(total[1:]) - sum(round(float(x[1:]), 2) for x in app.page.locator(".pays .r:not(.sum) > b").all_text_contents())) < 0.001
    state["paid"] = {m: p for m, p in paid.items() if m != "2025-09"}
    app = new_app(json.dumps(state), committed=True, now="2027-01-05T12:00:00")
    app.dash("payouts")
    fold = app.page.locator(".pays details")
    assert fold.get_attribute("open") is not None  # an unpaid month is never hidden
    app.click("[data-paid='2025-09']", "[data-a=yes]")
    assert fold.get_attribute("open") is not None  # and nothing folds up under the finger


def test_a_month_is_paid_after_its_last_week(new_app, server):
    # the week of December 27 belongs to December, and ends on January 2
    app = new_app(json.dumps(plan(["2026-12-07"], cadence="weekly", **bonus(20))), committed=True, now="2027-01-02T12:00:00")
    app.click(".bell")
    assert app.page.locator("#note-pay").count() == 0
    app.dash("payouts")
    assert "Ready Jan 3" in app.page.locator(".pays").inner_text()
    app.click("[data-paid='2026-12']")
    assert "ends Jan 2" in app.page.locator("#toast").inner_text() and "paid" not in app.stored()
    app.page.clock.set_fixed_time("2027-01-03T12:00:00")
    app.page.reload()
    app.dash("payouts")
    app.click("[data-paid='2026-12']", "[data-a=yes]")
    assert app.stored()["paid"]["2026-12"]["amount"] == 4


def test_a_task_from_a_paid_month_stays_done(new_app, server):
    tasks = [{"id": "t1", "name": "Old", "from": "2026-11-02", "done": "2026-11-20"}, {"id": "t2", "name": "New", "from": "2026-11-02"}]
    app = new_app(json.dumps({**plan([], kind="okr", tasks=tasks), "paid": {"2026-11": {"amount": 10, "on": "2026-12-01"}}}), now="2026-12-21T12:00:00")
    app.click("[data-h=h1]", "#app [data-task=t1]")
    assert "November is paid" in app.page.locator("#toast").inner_text() and app.stored()["habits"][0]["tasks"][0]["done"] == "2026-11-20"


def test_by_weekday(new_app, server):
    # every day from Tuesday, December 1 to Sunday, December 20, except two Saturdays
    app = new_app(json.dumps(plan([d for d in december(20) if d not in ("2026-12-12", "2026-12-19")])), now="2026-12-21T12:00:00")
    app.dash("trends")
    bars = app.page.locator(".days button")
    said = lambda: app.page.locator(".sh:has(+.days) .reads").inner_text()
    assert [b.get_attribute("aria-label") for b in bars.all()] == ["Sun: 3 of 3", "Mon: 2 of 2", "Tue: 3 of 3", "Wed: 3 of 3", "Thu: 3 of 3", "Fri: 3 of 3", "Sat: 1 of 3"]  # today is left out
    assert said() == "No clear best day"
    bars.nth(6).click()
    assert said() == "1 of 3 done on Saturdays"
    app.page.locator("h1").click()  # a tap anywhere else lets go
    assert said() == "No clear best day" and app.page.locator(".days [aria-pressed=true]").count() == 0
    app = new_app(json.dumps(plan([d for d in december(20) if d[-2:] in ("06", "13", "20", "07")])), now="2026-12-21T12:00:00")
    app.dash("trends")
    assert app.page.locator(".sh:has(+.days) .reads").inner_text() == "Best on Sundays"


def test_by_month(new_app, server):
    app = new_app(json.dumps(plan(["2026-11-29", *december(20)], **bonus(50, pct=90))), committed=True, now="2026-12-21T12:00:00")
    app.dash("trends")
    bars = app.page.locator(".months button")
    said = lambda: app.page.locator(".stick:has(+.months) .reads").inner_text()
    assert [b.get_attribute("aria-label") for b in bars.all()] == ["Nov: 1 of 30", "Dec: 20 of 20, $35.71"]
    assert said() == "20 of 20 done in Dec for $35.71"  # the current month, until another is tapped
    bars.first.click()
    assert said() == "1 of 30 done in Nov" and bars.first.get_attribute("aria-pressed") == "true"
    bars.first.click()
    assert said() == "20 of 20 done in Dec for $35.71"


def test_plan_name_from_an_older_version(new_app, server):
    app = new_app(json.dumps({**plan([]), "title": "My Plan", "about": "My reason"}), now="2026-12-21T12:00:00")
    app.click("[data-tab=settings]")
    assert app.page.locator("[name=plan]").count() == 0 and app.page.title() == "Habit Investor"
    assert "My reason" not in app.page.locator("#app").inner_text()
    app.click("[data-flip=finance]")
    assert app.stored()["title"] == "My Plan" and app.stored()["about"] == "My reason"  # kept in the data, and in backups


def test_misses_allowed(new_app, server):
    state = plan(december(20))
    base = {**state["habits"][0]}
    state["habits"] = [{**base, "bonus": {"2026-11": {"amount": 50, "pct": 90}}}, {**base, "id": "h2", "bonus": {"2026-11": {"amount": 30, "days": 20}}},
                       {**base, "id": "h3", "bonus": {"2026-11": {"amount": 30, "pct": 60}}}]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    app.view("month")
    page = app.page
    row = lambda: page.locator(".misses .ed > span").all_inner_texts()
    assert row() == ["3 Daily", "0 Weekly"]  # the usual
    for k, choices, old, new in [("daily", "012345", "3", "5"), ("weekly", "01", "0", "1")]:
        app.click(f"[data-drop={k}]")
        assert page.locator(".menu button").all_inner_texts() == list(choices) and page.locator(".menu [aria-pressed=true]").inner_text() == old
        app.click(f"[data-miss='{new}']")
        assert page.locator(".menu").count() == 0
    assert row() == ["5 Daily", "1 Weekly"] and "2026-12" not in app.stored()["habits"][0]["bonus"]
    app.commit()
    stored = app.stored()
    assert stored["plans"]["2026-12"]["misses"] == {"daily": 5, "weekly": 1} and stored["plans"]["2026-12"]["amount"] == 110
    goals = [{k: v for k, v in habit["bonus"]["2026-12"].items() if k != "amount"} for habit in stored["habits"]]
    assert goals == [{}, {}, {}]  # the misses allowed are the same for every item
    app.click("[data-mo='1']")
    assert row() == ["5 Daily", "1 Weekly"]  # the next month starts from this one
    page.clock.set_fixed_time("2026-12-21T12:00:00")
    page.reload()
    app.view("day")
    app.click("[data-h=h1]")
    assert "Each Time ~$1.41" in app.facts()  # $36.67 over 26 days


def test_a_weekly_miss_costs_nothing_when_allowed(new_app, server):
    def earns(cadence, weekly, days):  # December 2026 has 5 weeks and 1 month
        state = plan(days, cadence=cadence, **bonus(20))
        state["plans"] = {"2026-12": {"amount": 20, "misses": {"daily": 5, "weekly": weekly}, "items": {"h1": 2}, "on": "2026-12-01"}}
        return new_app(json.dumps(state), now="2027-01-05T12:00:00").total().split()[0]

    weeks = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22", "2026-12-29"]
    assert [earns("weekly", 0, weeks[:n]) for n in (4, 5)] == ["$16.00", "$20.00"]
    assert [earns("weekly", 1, weeks[:n]) for n in (3, 4, 5)] == ["$15.00", "$20.00", "$20.00"]
    assert earns("biweekly", 1, weeks[2:3]) == "$10.00" and earns("monthly", 1, weeks[:1]) == "$20.00"  # nothing less often gets a miss


def test_activity_has_four_levels(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] = [{**base, "id": f"h{n}"} for n in range(6)]
    state["log"] = {f"2026-12-{n + 10}": [f"h{i}" for i in range(n)] for n in range(1, 7)}
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    app.dash("trends")
    shades = [app.page.locator(f".hm [data-day='2026-12-{n + 10}']").evaluate("x => getComputedStyle(x).backgroundColor") for n in range(7)]
    assert [shades.index(shade) for shade in shades] == [0, 1, 1, 3, 3, 5, 5]


def test_weights_split_the_total(new_app, server):
    state = plan([], **bonus(50))
    base = {**state["habits"][0], "bonus": {}}
    state["habits"] += [{**base, "id": "h2"}, {**base, "id": "h3"}, {**base, "id": "late", "spans": [{"from": "2026-12-28"}]}, {**base, "id": "x1", "spans": [], **bonus(70, pct=90)}]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    page = app.page
    amounts = lambda m="2026-12": {h["id"]: h["bonus"][m]["amount"] for h in app.stored()["habits"] if h.get("bonus", {}).get(m) and h["id"] != "x1"}
    app.view("month")
    assert page.locator("[name=total]").input_value() == "$50.00"  # an idea's old amount is left out
    app.type_total("90")
    app.click("[data-wt=h2][data-v='4']", "[data-wt=h3][data-v='1']")
    assert page.locator("[data-amt]").all_inner_texts() == ["$20.00", "$40.00", "$10.00", "$20.00"]  # 2, 4, 1 and 2 of 9 parts
    assert page.locator(".g .n").inner_text() == "$90.00"
    assert amounts() == {"h1": 50}  # nothing changes before the commit
    app.click("#plist [data-h=h2]")
    assert "Weight 4× Each Time ~$1.43" in app.facts() and "of $40.00" in app.facts(), app.facts()  # over 28 days
    app.click("[data-a=back]", "[data-a=how]")
    text = " ".join(page.locator("#app").inner_text().split())
    assert "Most You Can Earn $90.00" in text and "add up to 9, so 1× pays $90.00 ÷ 9, or $10.00" in text
    assert "Pays Up To $10.00 $20.00 $40.00 With Boost $15.00 $30.00 $60.00" in text
    assert "Pays Up To $20.00 Days Due 31 Misses Allowed 3 Each Day ~$0.71" in text, text
    app.click("[data-a=back]")
    app.commit()
    assert amounts() == {"h1": 20, "h2": 40, "h3": 10, "late": 20}
    assert app.earned()[-1] == "$0.00 of $90.00 Earned"
    app.ideas("h2")
    assert amounts() == {"h1": 20, "h2": 40, "h3": 10, "late": 20}  # a committed month does not move by itself
    app.commit()
    assert amounts() == {"h1": 36, "h2": 40, "h3": 18, "late": 36} and "h2" not in app.stored()["plans"]["2026-12"]["items"]
    assert app.earned()[-1] == "$0.00 of $90.00 Earned"


def test_boost(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": f"h{n}", "name": f"Item {n}", "order": n} for n in (2, 3, 4)]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    page = app.page
    pressed = lambda i: page.locator(f"[data-wt={i}][aria-pressed=true]").evaluate_all("x => x.map(b => b.dataset.v)")
    app.view("month")
    app.type_total("100")
    app.click("[data-wt=h1][data-v=boost]", "[data-wt=h2][data-v=boost]", "[data-wt=h3][data-v=boost]")
    assert "Two boosts a month" in page.locator("#toast").inner_text()
    assert [pressed(i) for i in ("h1", "h2", "h3")] == [["2", "boost"], ["2", "boost"], ["2"]]
    app.click("[data-wt=h2][data-v=boost]", "[data-wt=h2][data-v='1']", "[data-wt=h3][data-v=boost]", "[data-wt=h3][data-v='4']")
    assert pressed("h2") == ["1"] and pressed("h3") == ["4", "boost"]  # a new weight keeps the boost
    app.commit()
    habits = lambda: app.stored()["habits"]
    assert app.stored()["plans"]["2026-12"]["items"] == {"h1": 3, "h2": 1, "h3": 6, "h4": 2} and [h.get("priority", 2) for h in habits()] == [2, 1, 4, 2]
    assert [h["bonus"]["2026-12"]["amount"] for h in habits()] == [25, 8.33, 50, 16.67]
    page.reload()
    assert app.stored()["plans"]["2026-12"]["items"]["h1"] == 3  # a boosted 2 is not mistaken for an old high
    app.view("day")
    app.click("#today [data-h=h1]")
    assert "2×, boosted" in app.facts()


def test_older_priorities_become_weights(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] = [{**base, "id": f"h{n}", "name": f"Item {n}", "order": n, "priority": p, **bonus(a, pct=90)} for n, p, a in [(1, 1, 10), (2, 2, 20), (3, 3, 30), (4, 2, 45)]]
    state["plans"] = {"2026-12": {"amount": 105, "tolerance": 10, "items": {"h1": 1, "h2": 2, "h3": 3, "h4": 4.5}, "on": "2026-12-01"}}
    state["drafts"] = {"2027-01": {"parts": {"h2": 3, "h1": 4.5}}}
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    assert app.stored()["plans"]["2026-12"]["items"] == {"h1": 1, "h2": 2, "h3": 4, "h4": 6} and app.stored()["drafts"]["2027-01"]["parts"] == {"h2": 4, "h1": 6}
    app.view("month")
    assert page.locator("[data-amt]").all_inner_texts() == ["$10.00", "$20.00", "$30.00", "$45.00"]  # what was committed stays
    app.click("[data-mo='1']")
    assert page.locator("[data-amt]").all_inner_texts() == ["$39.38", "$26.25", "$26.25", "$13.12"]  # 6, 4, 4 and 2 of 16 parts


def test_past_months_are_read_only(new_app, server):
    state = {**plan(december(20), **bonus(50, pct=90)), "plans": {"2026-12": {"amount": 50, "tolerance": 10, "items": {"h1": 2}, "on": "2026-12-01"}}}
    app = new_app(json.dumps(state), now="2027-01-05T12:00:00")
    page = app.page
    app.view("month")
    assert page.locator("[data-mo='1']").is_enabled() and page.locator(".back").is_disabled()
    app.click("[data-mo='-1']")
    assert page.locator("[data-amt=h1]").inner_text() == "$35.71" and page.locator("[data-wt=h1][data-v='2']").is_disabled()
    assert page.locator("[name=total]").count() == 0 and page.locator("[data-a=commit]").count() == 0
    app.click("[data-mo='-1']")
    assert page.locator("[data-mo='-1']").is_disabled()  # November is the first month
    app.click("[data-a=months]")
    assert [page.locator(f"[data-pm='2026-{m}']").is_disabled() for m in ("10", "11", "12")] == [True, False, False]
    app.click("[data-year='2027']", "[data-pm='2027-02']")
    assert page.locator(".back.flip").count() == 1 and "February 2027" in page.locator(".day .d").inner_text()
    app.click(".back")
    assert "January 2027" in page.locator(".day .d").inner_text()


def test_new_item_goes_where_it_is_put(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-21T12:00:00")
    page = app.page
    names = lambda: [tuple(x.split("\n")) for x in page.locator("#plist .weights .nm").all_inner_texts()]  # each with how often under it
    app.add_item("Someday", "ideas")
    app.add_item("Soon", "next")
    app.add_item("Now", "now")
    spans = {h["name"]: h.get("spans") for h in app.stored()["habits"]}
    assert spans["Someday"] == [] and spans["Soon"] == [] and spans["Now"] == [{"from": "2026-12-21"}]
    page.click("[data-pick=plan][data-v=month]")
    assert names() == [("Walk", "Daily"), ("Now", "Daily")]
    app.click("[data-mo='1']")
    assert names() == [("Walk", "Daily"), ("Soon", "Daily New"), ("Now", "Daily")]
    app.click("[data-pick=plan][data-v=ideas]", ".add")
    page.locator("[name=name]").press_sequentially("A name that is far too long")
    assert len(page.locator("[name=name]").input_value()) <= 24 and page.locator(".left").first.inner_text() == "0 left"


def test_notes_save_and_stay_in_view(new_app, server):
    reports = {f"2026-12-{n:02d}": {"h1": {"note": f"Note {n}"}} for n in range(1, 7)}
    app = new_app(json.dumps({**plan(december(3)), "reports": reports}), now="2026-12-23T12:00:00")
    app.click("#today .nm[data-h=h1]")
    app.page.fill("[name=note]", "  Long walk ")
    assert app.stored()["reports"]["2026-12-23"] == {"h1": {"note": "Long walk"}} and app.page.locator("#saved").inner_text() == "Saved"
    assert app.page.locator(".jots p:visible").all_inner_texts() == ["Note 6", "Note 5", "Note 4"]
    app.click(".jots summary")
    assert app.page.locator(".jots p:visible").count() == 6
    app.page.fill("[name=note]", "")
    assert "2026-12-23" not in app.stored()["reports"]


def test_tabs(new_app, server):
    app = new_app(json.dumps(sample_state()))
    page = app.page
    box = lambda item: page.locator(item).bounding_box()
    assert box(".tabs")["y"] + box(".tabs")["height"] == 812  # along the bottom of a phone
    assert [page.get_by_role("button", name=n, exact=True).locator("svg").count() for n in ("Punch Card", "Plan", "Dashboard", "Settings")] == [1] * 4
    for width in (320, 391):  # each name fits under its icon, and the pair is centered in the tab
        page.set_viewport_size({"width": width, "height": 812})
        for tab in page.locator(".tabs button").all():
            whole, icon, name = tab.bounding_box(), tab.locator("svg").bounding_box(), tab.locator("span").bounding_box()
            assert whole["x"] < name["x"] and name["x"] + name["width"] < whole["x"] + whole["width"] and icon["y"] + icon["height"] <= name["y"]
            assert abs((icon["y"] - whole["y"]) - (whole["y"] + whole["height"] - name["y"] - name["height"])) <= 1
            assert abs((icon["x"] + icon["width"] / 2) - (whole["x"] + whole["width"] / 2)) <= 1
    titles = []
    for tab in ("today", "month", "progress", "settings"):
        app.view(tab)
        titles.append(page.locator("h1").inner_text())
    assert titles == ["Punch Card", "Plan", "Dashboard", "Settings"]
    app.view("today")
    app.view("month")
    page.evaluate("window.scrollTo(0, 1e6)")
    assert box("h1")["y"] < 56  # the top stays in reach
    app.dash("trends")
    app.click(f".hm [data-day='{day(-1)}']")  # a day opens where it can be punched
    assert page.locator("[data-tab=today][aria-current]").count() == 1 and page.locator("#today").count() == 1
    app.click("[data-v=all]")
    page.reload()
    assert page.locator(".v-all").count() == 1  # the choice is kept


def test_add_a_project_with_tasks(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-21T12:00:00")
    page = app.page
    app.new_item()
    page.fill("[name=name]", "Paint Room")
    assert page.locator("[name=newtask]").count() == 0 and page.locator("[data-drop=cadence]").count() == 1
    app.click("[data-pick=kind][data-v=project]")  # the name carries over
    assert page.locator("[name=name]").input_value() == "Paint Room" and page.locator("[data-drop=cadence]").count() == 0
    for task in ("Buy paint", "  First coat ", "buy  Paint"):
        page.fill("[name=newtask]", task)
        page.keyboard.press("Enter")
    assert "already on the list" in page.locator("#toast").inner_text()
    app.choose("group", "new")
    page.fill("[name=group]", "Home")
    page.keyboard.press("Enter")
    app.click("[data-cal=due]", "[data-year='2027']", "[data-due='2027-02']", "[data-pick=putin][data-v=now]", "[data-a=additem]")
    item, group = app.stored()["habits"][1], app.stored()["groups"][1]
    assert [t["name"] for t in item["tasks"]] == ["Buy paint", "First coat"] and item["kind"] == "okr" and "cadence" not in item
    assert item["due"] == "2027-02-28"  # a due month is kept as its last day
    assert group["name"] == "Home" and item["groupId"] == group["id"]
    app.view("projects")
    assert page.locator("#today .nm").all_inner_texts() == ["Buy paint", "First coat"]


def test_payouts_add_up_in_cents(new_app, server):
    # 13 habits sharing 100: what each day shows as paid must add up to the month, with no hidden fractions
    state = plan([])
    state["habits"] = [{**state["habits"][0], "id": f"h{n}", "priority": n % 3 + 1} for n in range(13)]
    state["log"] = {d: [f"h{n}" for n in range(13)] for d in december(31)}
    state["budget"] = {"amount": 100, "through": "2026-12"}
    app = new_app(json.dumps(state), now=MONTH_END)
    total = 0
    for d in december(31):
        app.dash("trends")
        app.page.evaluate("d => document.querySelector(`.hm [data-day='${d}']`).click()", d)
        paid = sum(round(float(x[1:]) * 100) for x in app.page.locator("#today .amt").all_inner_texts())
        bar = app.page.locator(".mt .mh").first.inner_text()
        assert bar.startswith(f"${paid / 100:.2f}"), (d, paid, bar)
        total += paid
    assert total == 10000


def test_small_payouts_are_even(new_app, server):
    app = new_app(json.dumps(plan(december(31), **bonus(1, pct=90))), committed=True, now=MONTH_END)
    paid = []
    for d in december(31):
        app.dash("trends")
        app.page.evaluate("d => document.querySelector(`.hm [data-day='${d}']`).click()", d)
        paid.append(app.page.locator("#today .amt").inner_text())
    assert set(paid[:28]) == {"$0.03", "$0.04"} and set(paid[28:]) == {"$0.00"}  # full after 28 days at 90%
    assert sum(round(float(x[1:]) * 100) for x in paid) == 100


def test_projects_pay(new_app, server):
    state = plan([])
    base = state["habits"][0]
    tasks = [{"id": "t0", "name": "Old", "from": "2026-11-02", "done": "2026-11-20"}, *({"id": f"t{n}", "name": f"Step {n}", "from": "2026-12-01"} for n in (1, 2, 3))]
    state["habits"] += [{**base, "id": "o1", "name": "Book", "kind": "okr", "tasks": tasks}, {**base, "id": "o2", "name": "Shelf", "kind": "okr"},
                        {**base, "id": "o3", "name": "Past", "kind": "okr", "finished": "2026-11-30"}]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    page = app.page
    amounts = lambda: {h["id"]: h["bonus"]["2026-12"]["amount"] for h in app.stored()["habits"] if h.get("bonus")}
    month = lambda: app.earned()[-1]
    app.view("month")
    app.type_total("50")
    app.click("[data-wt=o1][data-v='4']", "[data-wt=h1][data-v='4']")
    app.commit()
    assert amounts() == {"h1": 20, "o1": 20, "o2": 10}  # a project finished earlier takes no part
    app.click("#plist [data-h=o1]")
    assert "Each Task ~$6.67" in app.facts()
    app.click("[data-a=back]", "#plist [data-h=o2]")
    assert "of $10.00" in app.facts() and "Each Task" not in app.facts()  # paid when it's finished
    app.click("[data-a=back]")

    # a project is a group of its tasks; the one finished last month is only in the panel
    app.view("projects")
    assert page.locator("#today .nm").all_inner_texts() == ["Step 1", "Step 2", "Step 3", "Shelf"]
    app.click("#today [data-task=t1]")
    assert month() == "$6.67 of $50.00 Earned"
    assert app.total() == "$6.67"  # counted although nothing was checked off that day
    app.view("projects")
    assert page.locator("#today .amt").all_inner_texts() == ["$6.67", "$6.66", "$6.66", "$10.00"]
    app.click("#today .mk[data-task=t2]", "#today .mk[data-task=t3]")
    assert month() == "$20.00 of $50.00 Earned"
    app.view("projects")
    app.click("#today .mk[data-finish=o2]")
    assert " ".join(page.locator(".mt .mh").first.inner_text().split()) == "$30.00 of $30.00 Earned in December"

    # nothing left to do, so the next month goes to the habit alone
    page.clock.set_fixed_time("2027-01-02T12:00:00")
    page.reload()
    app.commit()
    assert app.stored()["plans"]["2027-01"]["items"] == {"h1": 4} and app.stored()["habits"][0]["bonus"]["2027-01"]["amount"] == 50
    app.dash("payouts")
    assert "Dec 2026" in page.locator(".pays").inner_text() and page.locator(".solo").inner_text() == "$30.00 to Pay"


def test_unpaid_months_stay(new_app, server):
    state = plan(["2026-10-05", "2026-11-05", "2026-12-05"], created="2026-10-01", bonus={"2026-10": {"amount": 28}})
    app = new_app(json.dumps(state), now="2027-01-05T12:00:00")
    note = app.page.locator("#note-pay")
    app.click(".bell")
    assert "3 Months Have Ended" in note.inner_text() and "$3.04 you earned" in note.inner_text()
    app.click("#note-pay", "[data-paid='2026-12']", "[data-a=yes]", "[data-paid='2026-11']", "[data-a=yes]", ".bell")
    assert "October Has Ended" in note.inner_text()  # an older month is not forgotten


def test_punch_amounts(new_app, server):
    state = plan(december(20), **bonus(50, pct=90))
    state["habits"].append({**state["habits"][0], "id": "w1", "name": "Movie", "cadence": "weekly", "bonus": {"2026-12": {"amount": 20}}})
    app = new_app(json.dumps(state), committed=True, now="2026-12-21T12:00:00")
    amount = app.page.locator("#today .amt")
    bar = lambda: " ".join(app.page.locator(".mt .mh").first.inner_text().split())
    app.view("all")
    assert amount.all_inner_texts() == ["$1.79", "$4.00"] and bar() == "$35.71 of $70.00 Earned in December"
    app.click("#today [data-tap=h1]", "#today [data-t=w1]")  # the amount punches too
    assert amount.all_inner_texts() == ["$1.79", "$4.00"] and bar() == "$41.50 of $70.00 Earned in December"
    app.view("week")
    assert bar() == "$4.00 of $20.00 Earned in December"
    app.view("day")
    assert bar() == "$1.79 of $1.79 Earned"
    app.click("[data-tab=settings]", "[data-flip=finance]")
    app.view("all")
    assert amount.count() == 0


def test_punch_views(new_app, server):
    state = plan([])
    base = state["habits"][0]
    tasks = [{"id": "t1", "name": "Step", "from": "2026-12-01"}]
    state["habits"] += [{**base, "id": "w1", "name": "Movie", "cadence": "weekly"}, {**base, "id": "m1", "name": "Budget", "cadence": "monthly"},
                        {**base, "id": "o1", "name": "Book", "kind": "okr", "due": "2026-12-31", "tasks": tasks}, {**base, "id": "x1", "name": "Later", "spans": []}]
    app = new_app(json.dumps(state), committed=True, now="2026-12-24T12:00:00")
    page = app.page
    rows = lambda: [" ".join(x.split()) for x in page.locator("#today .nm").all_inner_texts()]
    due = lambda: page.locator(".pick u").all_inner_texts()
    done = lambda: " ".join(page.locator(".mt .mh").nth(1).inner_text().split())
    assert rows() == ["Walk"] and due() == ["Weekly", "Projects"] and done() == "0 of 1 Done"
    app.view("week")
    assert rows() == ["Movie 2 days left", "Budget Monthly"] and done() == "0 of 2 Done"
    app.click("#today [data-t=w1]")
    assert rows()[0] == "Movie Weekly" and due() == ["Projects"]  # still there, so it can be undone
    app.view("projects")
    assert rows() == ["Step"] and "7 days left" in page.locator(".sg .soon").inner_text()
    app.view("all")
    assert rows() == ["Walk", "Movie", "Budget", "Step"] and done() == "1 of 4 Done"
    app.click("[data-go='-1']")
    assert due() == []  # only today has anything due
    app = new_app(json.dumps(plan([], spans=[{"from": "2026-12-20"}])), committed=True, now="2026-12-20T12:00:00")
    app.click("[data-go='-1']")
    assert "No Daily Habits on This Day" in app.page.locator("#today").inner_text()
    app.click("[data-a=today]")
    app.view("projects")
    app.click("#today [data-a=newhabit]")
    assert app.page.locator("[data-pick=kind][aria-pressed=true]").inner_text() == "Project"
    app.click("[data-pick=kind][data-v=habit]")
    app.page.fill("[name=name]", "Call")
    app.choose("group", "g1")
    app.choose("cadence", "weekly")
    app.click("[data-pick=putin][data-v=now]", "[data-a=additem]")
    assert app.page.locator("#today.v-week .nm").count() == 1  # Punch Card moves to where it is


def test_add_is_only_in_all_items(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-24T12:00:00")
    page = app.page
    shown = []
    for tab in ("today", "month", "progress", "settings"):
        app.view(tab)
        shown.append(page.locator(".add:visible").count())
    app.all_items()
    assert shown == [0, 0, 0, 0] and page.locator(".add:visible").count() == 1 and page.locator("[data-a=manage]").count() == 0
    app.click(".add")  # one tap to the page, set to a habit
    assert page.locator("h1").inner_text() == "New Habit" and page.locator("[data-pick=kind][aria-pressed=true]").inner_text() == "Habit"
    app.click("[data-pick=kind][data-v=group]")
    page.fill("[name=name]", "Mind")
    app.click("[data-a=additem]")
    assert page.locator("h1").inner_text() == "Plan" and [g["name"] for g in app.stored()["groups"]] == ["Health", "Mind"]


def test_marks_for_days_gone_by(new_app, server):
    # Thursday, December 24: done Sunday and Monday, missed Tuesday and Wednesday
    app = new_app(json.dumps(plan(["2026-12-20", "2026-12-21"], spans=[{"from": "2026-12-20"}])), committed=True, now="2026-12-24T12:00:00")
    marks = lambda: app.page.locator("#today .h").evaluate_all("x => x.map(m => m.className)")
    assert marks() == ["h", "h", "h c2", "h c2"]
    app.click("#today [data-t=h1]")
    assert marks() == ["h", "h", "h c0", "h c0"]  # no longer a run of misses
    app.click("[data-t=h1]")
    app.page.clock.set_fixed_time("2026-12-27T12:00:00")
    app.page.reload()
    assert marks() == []  # a new week


def test_theme(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-24T12:00:00")
    page = app.page
    theme = lambda: page.evaluate("[document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]")
    app.click("[data-tab=settings]", "[data-pick=theme][data-v=dark]")
    assert theme() == ["dark", "rgb(18, 18, 18)"]
    page.reload()
    assert theme()[0] == "dark"
    assert "theme" not in json.dumps(app.stored())
    app.click("[data-tab=settings]", "[data-pick=theme][data-v=auto]")  # the device's own look again
    page.reload()
    assert theme() == [None, "rgb(255, 255, 255)"]


def test_nothing_moves_between_days_views_and_tabs(new_app, server):
    state = plan(december(3), **bonus(50, pct=90))
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "w1", "name": "Movie", "cadence": "weekly", "bonus": {}}, {**base, "id": "o1", "name": "Book", "kind": "okr", "bonus": {}}]
    app = new_app(json.dumps(state), committed=True, now="2026-12-23T12:00:00")
    places = lambda: app.page.evaluate("['.day', '.mt', '.pick', '.cols'].map(s => document.querySelector(s).getBoundingClientRect()).map(r => [r.top, r.height])")
    today = places()
    assert app.earned() == ["0 of 1 Done", "$0.00 of $1.78 Earned", "3 of 31 Daily", "0 of 5 Weekly", "0 of 1 Projects", "$5.36 of $50.00 Earned"]
    app.view("week")
    app.click("#today [data-t=w1]")
    assert app.earned()[0] == "0 of 1 Done" and app.earned()[3] == "1 of 5 Weekly"
    app.view("day")
    for step in ["[data-v=week]", "[data-v=projects]", "[data-v=all]", "[data-go='-1']", "[data-a=unlock]", "[data-a=lock]", "[data-a=today]", "[data-tab=month]", "[data-mo='1']"]:
        app.click(step)
        assert places() == today, step


def test_plan_values_are_edited_in_place(new_app, server):
    app = new_app(json.dumps(plan([], **bonus(50, pct=90))), now="2026-12-02T12:00:00")
    page = app.page
    app.view("month")
    total = page.locator("[name=total]")
    assert page.locator("h1").inner_text() == "Plan" and total.input_value() == "$50.00" and not total.is_editable()
    page.add_style_tag(content="*{caret-color:transparent!important}")
    row = page.locator(".set").first.bounding_box()
    clip = {**row, "width": row["width"] - 20}
    page.mouse.move(0, 0)
    before = page.screenshot(clip=clip)
    page.mouse.click(row["x"] + 30, row["y"] + 30)
    page.mouse.move(0, 0)
    assert total.is_editable() and page.screenshot(clip=clip) == before  # no box, no movement
    page.keyboard.press("Backspace")
    page.keyboard.press("Backspace")
    page.keyboard.type("75")
    assert total.input_value() == "$75.00" and app.stored()["drafts"]["2026-12"]["amount"] == 75
    page.click("[data-pick=plan][data-v=ideas]")  # the tap that ends typing still counts
    assert page.locator("[data-pick=plan][data-v=ideas]").get_attribute("aria-pressed") == "true"
    page.click("[data-pick=plan][data-v=month]")
    assert not total.is_editable() and total.input_value() == "$75.00"
    right = page.evaluate("[...document.querySelectorAll('.set .ed svg')].map(x => x.getBoundingClientRect().right)")
    assert len(right) == 3 and right[0] == right[2]  # the total, daily misses, weekly misses


def test_how_often_sits_under_each_name(new_app, server):
    state = plan([], **bonus(50))
    base = state["habits"][0]
    state["habits"] += [{**base, "id": k, "name": k, "bonus": {}, **more} for k, more in [("w1", {"cadence": "weekly"}), ("b1", {"cadence": "biweekly"}), ("m1", {"cadence": "monthly"}), ("p1", {"kind": "okr"}), ("i1", {"spans": []})]]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    app.view("month")
    often = lambda: app.page.locator("#plist .nm small").all_inner_texts()
    assert sorted(often()) == ["Daily", "Every 2 Weeks", "Monthly", "Project", "Weekly"]
    heights = app.page.evaluate("[...document.querySelectorAll('#plist .r:not(.cols)')].map(x => x.getBoundingClientRect().height)")
    assert set(heights) == {44}, heights  # two lines take no more room than one
    app.click("[data-pick=plan][data-v=ideas]")
    assert often() == [] and app.page.locator("#plist .r:not(.cols) .sub:not(:empty)").all_inner_texts().count("2 Weeks") == 1
    app.click("[data-tab=settings]", "[data-flip=finance]", "[data-tab=month]", "[data-pick=plan][data-v=month]")
    assert len(often()) == 5

def test_a_weight_of_zero_only_tracks(new_app, server):
    state = plan([], **bonus(50))
    base = state["habits"][0]
    state["habits"] += [{**base, "id": k, "name": k, "bonus": {}, **more} for k, more in [("h2", {}), ("h3", {}), ("w1", {"cadence": "weekly"})]]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    page = app.page
    app.view("month")
    app.type_total("90")
    app.click("[data-wt=h2][data-v='0']", "[data-wt=w1][data-v='0']")
    amounts = lambda: {x: page.locator(f"[data-amt={x}]").inner_text() for x in ("h1", "h2", "h3", "w1")}
    assert amounts() == {"h1": "$45.00", "h2": "", "h3": "$45.00", "w1": ""}  # the total is shared by the rest
    assert page.locator("[data-wt=h2][data-v=boost]").count() == 0 and page.locator("[data-wt=h1][data-v=boost]").count() == 1
    app.commit()
    stored = app.stored()
    assert stored["plans"]["2026-12"]["items"] == {"h1": 2, "h2": 0, "h3": 2, "w1": 0} and stored["habits"][1]["priority"] == 0
    assert app.earned()[0] == "0 of 2 Done"
    app.view("day")
    seg = lambda: page.locator(".mt .seg").first.locator("i").evaluate_all("x => x.map(i => i.className)")
    assert seg() == ["", "", "x"]
    app.click("#today [data-t=h2]")  # it fills on its own, out of order
    assert seg() == ["", "", "x f"] and app.earned()[0] == "0 of 2 Done" and page.locator("#ask").is_hidden()
    hole = lambda x: page.locator(f"#today [data-t={x}] .bx").evaluate("x => getComputedStyle(x).backgroundColor")
    app.click("#today [data-t=h1]")
    assert hole("h2") == "rgb(131, 120, 224)" and hole("h1") == "rgb(23, 70, 209)"
    assert app.stored()["log"]["2026-12-02"] == ["h2", "h1"]
    app.click("#today [data-t=h2]", "#today [data-t=h3]")  # the day is complete without it
    assert "1 Day Streak" in page.locator("#ask").inner_text() and "All 2 daily habits" in page.locator("#ask").inner_text()
    app.view("week")
    app.click("#today [data-t=w1]")
    assert "1 of 1 Tracked" in " ".join(page.locator(".mt").all_inner_texts()).replace("\n", " ")
    app.view("month")
    assert page.locator("[data-wt=h2][aria-pressed=true]").get_attribute("data-v") == "0"
    app.click("[data-mo='1']")
    assert page.locator("[data-wt=h2][aria-pressed=true]").get_attribute("data-v") == "0"  # carried over
    app.click("[data-a=how]")
    assert "tracked but not paid" in page.locator("#app").inner_text() and "NaN" not in page.locator("#app").inner_text()
    app.click("[data-a=back]", "[data-tab=settings]", "[data-flip=finance]", "[data-tab=today]", "[data-pick=view][data-v=day]")
    assert seg() == ["f", "f", ""] and app.earned()[0] == "2 of 3 Done"  # weights do not apply without money


def test_tracked_items_fill_from_the_left_and_are_never_due(new_app, server):
    state = plan([], **bonus(50))
    base = state["habits"][0]
    state["habits"] += [{**base, "id": k, "name": k, "bonus": {}, **more} for k, more in [("t1", {}), ("t2", {}), ("w1", {"cadence": "weekly"}), ("p1", {"kind": "okr", "due": "2026-12-27"})]]
    state["plans"] = {"2026-12": {"amount": 50, "misses": {"daily": 3, "weekly": 0}, "items": {"h1": 2, "t1": 0, "t2": 0, "w1": 2, "p1": 2}, "on": "2026-12-01"}}
    due = lambda app: (app.page.locator(".pick u").all_inner_texts(), app.view("all"), app.page.locator("#today .soon").count())[::2]
    now = "2026-12-26T12:00:00"  # the week's last day
    app = new_app(json.dumps(state), now=now)
    app.click("#today [data-t=t2]")  # the second one done fills the first tracked segment, past an empty one
    assert app.page.locator(".mt .seg").first.locator("i").evaluate_all("x => x.map(i => i.className)") == ["", "x f", "x"]
    assert due(app) == (["Weekly", "Projects"], 2)
    state["plans"]["2026-12"]["items"].update(w1=0, p1=0)
    assert due(new_app(json.dumps(state), now=now)) == ([], 0)


def test_a_plan_can_be_all_zero(new_app, server):
    app = new_app(json.dumps(plan(december(3), **bonus(50))), now="2026-12-02T12:00:00")
    app.view("month")
    app.click("[data-wt=h1][data-v='0']")
    app.commit(50)
    app.click("[data-a=how]")
    assert "NaN" not in app.page.locator("body").inner_text() and app.stored()["habits"][0]["bonus"]["2026-12"]["amount"] == 0


def test_lines_meet_the_names(new_app, server):
    app = new_app(json.dumps(plan([], **bonus(50))), now="2026-12-21T12:00:00")
    app.view("month")
    tick, name = app.page.evaluate("(() => { const n = document.querySelector('#plist .kids .nm'), r = document.createRange(); r.selectNodeContents(n.firstChild); const t = getComputedStyle(n.closest('.r'), '::before'), b = r.getBoundingClientRect(); return [n.closest('.r').getBoundingClientRect().top + parseFloat(t.top) + parseFloat(t.height), b.top + b.height / 2] })()")
    assert abs(tick - name) <= 1.5, (tick, name)

def test_misses_menu(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50))), now="2026-12-02T12:00:00", width=360)
    page = app.page
    app.view("month")
    places = lambda: page.evaluate("['.mt', '.misses', '.pick', '.cols', '#plist'].map(s => document.querySelector(s).getBoundingClientRect()).map(r => [r.x, r.y, r.width, r.height])")
    outline = lambda: page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
    before = places()
    for k in ["daily", "weekly"]:  # with one open, a tap on the other opens that one
        app.click(f"[data-drop={k}]")
        assert places() == before and page.locator(".menu").count() == 1 and outline() == "none"
        text, menu = page.evaluate("(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('[aria-expanded=true] span')); return [r.getBoundingClientRect().left, document.querySelector('.menu').getBoundingClientRect().toJSON()] })()")
        digit = page.evaluate("(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.menu button')); return r.getBoundingClientRect().left })()")
        assert abs(text - digit) <= 1.5 and menu["right"] <= 360  # the choices sit under the number they change
    page.mouse.wheel(0, 400)
    assert page.evaluate("scrollY") == 0  # the page stays still behind it
    page.locator("[data-wt=h1][data-v='4']").click(force=True)  # a tap elsewhere only closes it
    assert page.locator(".menu").count() == 0 and "drafts" not in app.stored() and places() == before
    app.click("[data-field=total]")
    page.keyboard.press("Enter")
    assert outline() == "none"
    app.click("[data-drop=daily]")
    page.keyboard.press("ArrowDown")
    assert page.evaluate("document.activeElement.textContent") == "4" and outline() == "solid"  # the keyboard still shows where it is
    page.keyboard.press("Enter")
    assert app.stored()["drafts"]["2026-12"]["misses"] == {"daily": 4, "weekly": 0}
    app.click("[data-drop=daily]")
    page.keyboard.press("Escape")
    assert page.locator(".menu").count() == 0


def test_due_soon(new_app, server):
    def side(now, days=(), **fields):
        app = new_app(json.dumps(plan(days, **fields)), committed=True, now=f"{now}T12:00:00")
        return app.page.locator(".pick u").all_inner_texts()

    assert side("2026-12-23", cadence="weekly") == []  # Wednesday
    assert side("2026-12-24", cadence="weekly") == ["Weekly"]
    assert side("2026-12-24", ["2026-12-21"], cadence="weekly") == []
    assert side("2026-12-25", cadence="monthly") == []
    assert side("2026-12-26", cadence="monthly") == ["Weekly"]
    assert side("2026-12-24", kind="okr", due="2026-12-31") == ["Projects"]
    assert side("2026-12-23", kind="okr", due="2026-12-31") == side("2026-12-24", kind="okr") == []


def test_midnight_moves_to_the_new_day(new_app, server):
    app = new_app(json.dumps(plan(december(3))), ticking="2026-12-23T23:58:00")
    app.page.clock.run_for(3 * 60 * 1000)
    assert "December 24" in app.page.locator(".day .d").inner_text()
    app.click("[data-t=h1]")
    assert app.stored()["log"]["2026-12-24"] == ["h1"]
    app.click("[data-go='-1']")  # a past day stays put
    app.page.clock.run_for(24 * 60 * 60 * 1000)
    assert "December 23" in app.page.locator(".day .d").inner_text()


def test_midnight_keeps_an_unsaved_note(new_app, server):
    app = new_app(json.dumps(plan(december(3))), ticking="2026-12-23T23:58:00")
    app.click("[data-h=h1]")
    app.page.fill("[name=note]", "Long walk")
    app.page.clock.run_for(3 * 60 * 1000)
    assert app.page.locator("[name=note]").input_value() == "Long walk"
    assert app.stored()["reports"] == {"2026-12-23": {"h1": {"note": "Long walk"}}}


def test_win(new_app, server):
    app = new_app(json.dumps(plan(december(26), **bonus(50, pct=90))), committed=True, now="2026-12-28T12:00:00")
    cheer = app.page.locator(".cheer")
    app.click("[data-t=h1]")
    text = " ".join(cheer.inner_text().split())
    assert text == "1 Day Streak Your daily habit is done. Tue Wed Thu Fri Sat Sun Today Daily Habits Today 1 of 1 Best Streak 26 days See Trends Close", text
    assert app.page.locator(".mt.win").count() == 2 and app.page.locator(".mt.full").count() == 2
    app.click(".cheer [data-a=no]", "[data-t=h1]")
    assert app.page.locator(".mt.full").count() == 0
    app.click("[data-t=h1]")
    assert app.page.locator(".mt.full").count() == 2 and app.page.locator("dialog[open]").count() == 0  # once a day, even after unchecking or reloading
    app.click("[data-t=h1]")
    app.page.reload()
    app.click("[data-t=h1]")
    assert app.page.locator("dialog[open]").count() == 0
    app.page.clock.set_fixed_time("2026-12-29T12:00:00")
    app.page.reload()
    app.click("[data-t=h1]")
    assert "Full Amount Earned" in cheer.inner_text()  # a new day, which also reaches the month's amount
    app = new_app(json.dumps(plan(december(27), **bonus(50, pct=90))), committed=True, now="2026-12-28T12:00:00")
    app.click("[data-t=h1]")
    text = app.page.locator(".cheer").inner_text()
    assert "Full Amount Earned" in text and "all $50.00 for December" in text  # one popover for both, named for the bigger goal
    app.page.mouse.click(5, 5)  # a tap outside closes it
    assert app.page.locator("dialog[open]").count() == 0
    app.dash("month")
    assert app.page.locator(".mt.full").count() == 1


def test_start_date(new_app, server):
    app = new_app(json.dumps(plan([], spans=[{"from": "2026-12-01"}])), now="2026-12-23T12:00:00")
    page = app.page
    app.click("[data-h=h1]", "[data-edit=h1]", "[data-cal=from]")
    assert page.locator("[data-day='2026-12-23']").is_enabled() and page.locator("[data-day='2026-12-24']").is_disabled()
    app.click("[data-month='-1']", "[data-month='-1']", "[data-day='2026-10-15']")
    assert app.stored()["habits"][0]["spans"] == [{"from": "2026-10-15"}]  # saved as it is chosen
    page.click("[data-a=back]")
    assert page.locator("h1").inner_text() == "Walk"  # back to where it was opened from
    app.click("[data-a=back]", "[data-a=calendar]", "[data-month='-1']", "[data-month='-1']", "[data-day='2026-10-16']")
    assert app.names() == ["Walk"]


def test_calendar(new_app, server):
    app = new_app(json.dumps(plan(december(3))), now="2026-12-23T12:00:00")
    app.click("[data-a=calendar]")
    assert app.page.locator(".cal [data-day='2026-12-24']").is_disabled()
    assert app.page.locator("[data-month='1']").is_disabled()
    looks = app.page.evaluate("[...document.querySelectorAll('.cal button:enabled:not([aria-pressed=true])')].map(b => { const c = getComputedStyle(b); return c.color + c.fontWeight + c.fontSize + c.opacity; })")
    assert len(looks) == 22 and len(set(looks)) == 1
    app.click("[data-month='-1']", ".cal [data-day='2026-11-15']")
    assert "November 15" in app.page.locator(".day .d").inner_text()
    assert app.page.locator("dialog[open]").count() == 0
    app.click("[data-a=calendar]")
    assert app.page.locator("[data-month='-1']").is_disabled()  # the first item was added on November 1
    app.click(".cal [data-day='2026-11-01']")
    assert app.page.locator("[data-go='-1']").is_disabled()


def test_monthly_bar_counts_each_week_once(new_app, server):
    def kept(now, days=(), **fields):
        app = new_app(json.dumps(plan(days, **{"cadence": "weekly", **fields})), committed=True, now=f"{now}T12:00:00")
        row = next(r for r in app.earned() if "Weekly" in r or "Monthly" in r).split()
        return app, f"{row[0]}/{row[2]}"

    # January 2027 holds most of 4 weeks (Jan 3 to 30), March of 5
    assert kept("2027-01-20")[1] == "0/4"
    assert kept("2027-03-20")[1] == "0/5"
    assert kept("2027-01-20", cadence="biweekly")[1] == "0/2"
    assert kept("2027-01-20", cadence="monthly")[1] == "0/1"
    # twice in one week counts once, and cramming the last week does not catch up
    assert kept("2027-01-30", ["2027-01-25", "2027-01-26", "2027-01-27", "2027-01-28"])[1] == "1/4"
    # starting partway through, only weeks still open count
    assert kept("2027-01-20", spans=[{"from": "2027-01-20"}])[1] == "0/2"


def test_a_week_counts_toward_the_month_with_most_of_it(new_app, server):
    app = new_app(json.dumps(plan([], cadence="weekly", bonus={"2026-12": {"amount": 20}, "2027-01": {"amount": 20}})), committed=True, now="2027-01-01T12:00:00")
    count = lambda: next(row for row in app.earned() if "Weekly" in row)
    assert count().startswith("0 of 4")
    app.view("week")
    app.click("[data-t=h1]")  # this week is mostly December
    assert "Counts toward December" in app.page.locator("#toast").inner_text()
    assert count().startswith("0 of 4") and app.earned()[-1] == "$0.00 of $20.00 Earned"
    app.dash("month")
    app.click("[data-dm='-1']")  # December shows how it ended
    assert [" ".join(x.split()) for x in app.page.locator(".mt .mh").all_inner_texts()] == ["$4.00 of $20.00 Earned", "1 of 5 Weekly"]
    bar = lambda: " ".join(app.page.locator(".mt .mh").first.inner_text().split())
    app.view("week")
    app.click("[data-go='-1']")
    assert bar().startswith("$4.00 of $20.00 Earned")
    app.click("[data-go='-1']")  # December 30 stays as it was
    assert bar().startswith("$0.00 of $20.00 Earned")
    assert app.total() == "$4.00"


def test_daily_bar_is_segmented(new_app, server):
    def segments(count):
        state = plan([])
        base = state["habits"][0]
        state["habits"] = [{**base, "id": f"h{n}", "order": n} for n in range(count)] + [{**base, "id": "w1", "cadence": "weekly"}]
        app = new_app(json.dumps(state), committed=True, now="2026-12-23T12:00:00")
        return app, lambda: (app.page.locator(".mt .seg i").count(), app.page.locator(".mt .seg .f").count())

    app, now = segments(6)
    assert now() == (6, 0)
    app.click("[data-t=h4]", "[data-t=h1]", "[data-t=w1]")
    app.view("day")  # weekly habits have no segment here
    assert now() == (6, 2)
    app.page.wait_for_timeout(300)
    colors = app.page.evaluate("[...document.querySelector('.seg').children].map(x => getComputedStyle(x).backgroundColor)")
    assert len(set(colors[:2])) == len(set(colors[2:])) == 1 and colors[0] != colors[2], colors
    assert segments(41)[1]() == (0, 0)


def test_calendar_keeps_its_height(new_app, server):
    state = plan([], spans=[{"from": "2026-01-01"}])
    state["habits"][0]["created"] = "2026-01-01"
    app = new_app(json.dumps(state), now="2026-08-31T12:00:00")
    app.click("[data-a=calendar]")
    app.page.wait_for_timeout(400)  # let it finish opening
    seen = set()
    for _ in range(7):  # August has six rows of days, February has four
        box = app.page.locator("#ask").bounding_box()
        seen.add((box["y"], box["height"], app.page.locator("[data-month='-1']").bounding_box()["y"]))
        app.click("[data-month='-1']")
    assert len(seen) == 1, seen


def test_pickers_open_in_the_middle(new_app, server):
    app = new_app(json.dumps(sample_state()))
    page, box = app.page, app.page.locator("#ask")
    app.click("[data-a=calendar]")
    page.wait_for_timeout(300)
    b = box.bounding_box()
    assert abs(b["y"] + b["height"] / 2 - 406) <= 1 and abs(b["x"] + b["width"] / 2 - 187.5) <= 1
    app.click("[data-a=calmonths]")
    page.wait_for_timeout(300)
    assert abs(box.bounding_box()["height"] - b["height"]) <= 1  # going between days and months moves nothing
    page.keyboard.press("Escape")
    assert page.locator("dialog[open]").count() == 0
    app.click("[data-a=calendar]")
    page.mouse.click(5, 5)  # a tap outside closes it
    assert page.locator("dialog[open]").count() == 0


def test_locked_day_explains_itself(new_app, server):
    app = new_app(json.dumps(plan(december(3))), now="2026-12-23T12:00:00")
    app.click("[data-go='-1']")
    app.page.locator("#today [data-t=h1]").click(force=True)
    assert "2026-12-22" not in app.stored()["log"]
    assert " ".join(app.page.locator("#ask").inner_text().split()) == "Edit This Day? December 22 is locked because it has passed. Cancel Edit Day"
    app.click("#ask [data-a=yes]", "[data-t=h1]")
    assert app.stored()["log"]["2026-12-22"] == ["h1"]

    # a paid month offers Payouts while it can still be unlocked
    state = {**plan(december(3)), "paid": {"2026-12": {"amount": 1, "on": "2027-01-03"}}}
    app = new_app(json.dumps(state), now="2027-01-04T12:00:00")
    app.click("[data-a=calendar]", "[data-month='-1']", "[data-day='2026-12-20']")
    app.page.locator("#today [data-t=h1]").click(force=True)
    assert " ".join(app.page.locator("#ask").inner_text().split()) == "December Is Paid You can unlock it through January 6. Cancel Open Payouts"
    app.click("#ask [data-a=yes]")
    assert app.page.locator("[data-pick=dash][data-v=payouts][aria-pressed=true]").count() == 1


def test_reorder(new_app, server):
    state = sample_state()
    state["groups"].append({"id": "g2", "name": "Mind", "order": 1, "archived": False})
    state["habits"].insert(1, {**state["habits"][0], "id": "h3", "name": "Old", "archived": True, "order": 1})
    state["habits"][2]["order"] = 1  # duplicate order numbers are repaired
    app = new_app(json.dumps(state))
    page = app.page
    total = app.total()
    app.all_items("[data-a=order]")
    page.focus("[data-grip=h1]")
    page.keyboard.press("ArrowDown")
    assert page.locator("[data-kind=item] .nm").all_inner_texts() == ["Read", "Walk"]
    page.click("[data-pick=level][data-v=top]")
    page.focus("[data-grip=g2]")
    page.keyboard.press("ArrowUp")
    app.click("[data-a=order]")
    assert app.names() == ["Read", "Walk"] and app.total() == total
    assert [g["name"] for g in sorted(app.stored()["groups"], key=lambda g: g["order"])] == ["Mind", "Health"]
    orders = [h["order"] for h in app.stored()["habits"] if not h["archived"]]
    assert len(set(orders)) == len(orders)


def test_past_day_shows_progress_as_of_that_day(new_app, server):
    tasks = [{"id": f"t{n}", "name": f"Task {n}", "from": "2026-12-20"} for n in range(3)]
    app = new_app(json.dumps(plan([], kind="okr", tasks=tasks)), now="2026-12-23T12:00:00")
    app.view("projects")
    value = lambda: app.page.locator(".sg .n").inner_text()

    def report(task, note):
        app.click("[data-h=h1]", f"#app [data-task={task}]")
        app.page.fill("[name=note]", note)
        app.click("[data-a=back]")

    app.click("[data-go='-1']")
    app.click("[data-h=h1]")
    app.page.click("#app [data-task=t0]", force=True)  # marked as disabled, but a tap explains why
    assert "locked" in app.page.locator("#ask").inner_text()
    app.click("#ask [data-a=no]")
    app.click("[data-a=back]")
    assert value() == "0 of 3"
    app.click("[data-a=unlock]")
    report("t0", "First draft")
    app.click("[data-a=today]")
    assert value() == "1 of 3"
    report("t1", "Second draft")
    app.click("[data-h=h1]", "[data-untask=t2]", "[data-a=yes]", "[data-a=back]")
    assert value() == "2 of 2"
    app.click("[data-go='-1']")
    assert value() == "1 of 3"  # the removed task is still there on earlier days
    app.click("[data-h=h1]")
    assert app.page.locator("[name=note]").input_value() == "First draft" and app.page.locator(".jots p").count() == 0  # nothing from later days
    app.click("[data-a=back]", "[data-go='-1']")
    assert value() == "0 of 3"


def test_trees_and_order(new_app, server):
    state = plan([])
    base = state["habits"][0]
    group = state["groups"][0]
    state["groups"] += [{**group, "id": "g2", "name": "Mind", "order": 1}, {**group, "id": "g3", "name": "Strength", "order": 0, "parent": "g1"}, {**group, "id": "g4", "name": "Deep", "order": 2, "parent": "g3"}]
    tasks = [{"id": "t1", "name": "Step", "from": "2026-12-01"}]
    state["habits"] += [{**base, "id": "x1", "name": "Later", "spans": []}, {**base, "id": "o1", "name": "Book", "kind": "okr", "tasks": tasks}, {**base, "id": "m1", "name": "Bill", "cadence": "monthly"}, {**base, "id": "w1", "name": "Call", "cadence": "weekly"},
                        {**base, "id": "s1", "name": "Lift", "groupId": "g3"}, {**base, "id": "s2", "name": "Race", "groupId": "g3", "kind": "okr", "tasks": tasks}, {**base, "id": "d1", "name": "Dig", "groupId": "g4"}]
    app = new_app(json.dumps(state), now="2026-12-23T12:00:00")
    page = app.page
    heads = lambda: [" ".join(x.split()) for x in page.locator("#today :is(.g, .sg)").all_inner_texts()]
    # items and the groups inside share one order, and a group two levels down stands alone
    assert app.names() == ["Walk", "Step", "Bill", "Call", "Lift", "Step", "Dig"]
    assert heads() == ["Health 0 of 6", "Book Project 0 of 1", "Strength 0 of 2", "Race Project 0 of 1", "Deep 0 of 1"]
    app.view("progress")
    fills = lambda row: page.evaluate("n => [...document.querySelectorAll('.mt')[n].querySelectorAll('.seg i')].map(x => x.className)", row)
    assert fills(2) == [""] * 6 and fills(3) == [""] * 2  # one segment per week, month, or task

    # only a group without groups inside can move into another
    app.all_items("[data-gedit=g1]")
    assert page.locator("[data-drop=inside]").count() == 0
    page.click("[data-a=back]")
    app.click("[data-gedit=g2]", "[data-drop=inside]")
    assert page.locator(".menu button").all_inner_texts() == ["No Group", "Health", "Deep"]
    app.click("[data-set=g1]", "[data-a=back]", "[data-edit=h1]", "[data-drop=sub]")
    assert page.locator(".menu button").all_inner_texts() == ["None", "Strength", "Mind", "New Subgroup"]
    page.keyboard.press("Escape")
    page.click("[data-a=back]")
    app.click("[data-gedit=g1]", "[data-arch=g1]", "[data-a=yes]")
    assert app.names() == ["Dig"]  # archiving a group takes the groups inside with it
    app.all_items("[data-pick=show][data-v=archived]", "[data-gedit=g1]", "[data-unarch=g1]")
    assert len(app.names()) == 7


def test_past_year(new_app, server):
    def open_with(first):
        state = sample_state()
        state["log"] = {day: ["h1"] for day in [first, "2026-12-20"]}
        for habit in state["habits"]:
            habit["created"] = first
        app = new_app(json.dumps(state), now="2026-12-23T12:00:00")
        app.dash("trends")
        return app

    app = open_with("2025-03-10")
    weeks, days = app.page.locator("[data-week]"), app.page.locator(".hm button")
    assert weeks.count() == 53 and app.page.locator(".solo").inner_text() == "Trends"
    done = [week.get_attribute("title").split(", ")[1].split(" of ")[0] for week in weeks.all()]
    assert done == ["0"] * 52 + ["1"]  # the check-off from 2025 is too old
    assert (days.first.get_attribute("data-day"), days.last.get_attribute("data-day")) == ("2025-12-21", "2026-12-23")
    off = lambda a, b: app.page.evaluate("([a, b]) => { const x = s => { const r = document.querySelector(s).getBoundingClientRect(); return r.x + r.width / 2 }; return Math.abs(x(a) - x(b)) }", [a, b])
    for width in [375, 1200]:
        app.page.set_viewport_size({"width": width, "height": 812})
        for week, sunday in [(1, "2025-12-21"), (30, "2026-07-12"), (53, "2026-12-20")]:
            assert off(f"[data-week]:nth-child({week})", f".hm [data-day='{sunday}']") < 0.5
        gap = app.page.evaluate("(() => { const p = document.querySelector('.ln path'), m = p.getScreenCTM(), e = p.getPointAtLength(p.getTotalLength()), r = document.querySelector('[data-week]:nth-child(53)').getBoundingClientRect(); return Math.abs(e.x * m.a + m.e - r.x - r.width / 2) })()")
        assert gap < 1, gap  # the line ends on this week's point
    app.page.set_viewport_size({"width": 375, "height": 812})
    app.click("[data-pick=span][data-v=all]")  # offered once there is more than a year
    assert days.first.get_attribute("data-day") == "2025-03-09"  # the week of the first check-off
    assert "2026" in app.page.locator(".hmm").inner_text() and weeks.count() == 94
    app = open_with("2026-12-01")
    assert app.page.locator("[data-pick=span]").count() == 0 and app.page.locator(".solo").inner_text() == "Past Year"


def test_wide_screens_keep_the_phone_layout(new_app, server):
    app = new_app(json.dumps(sample_state()), width=1440)
    page = app.page
    span = lambda item: (lambda b: (b["x"], b["width"]))(page.locator(item).bounding_box())
    for name in ["day", "all", "month", "progress", "settings"]:
        app.view(name)
        assert span("main") == span(".tabs") == span(".top") == (505, 430), name  # centered
    app.view("day")
    app.click("#today [data-h=h2]")
    assert span("main") == (505, 430) and page.locator("h1").inner_text() == "Read"


def test_version_numbers_match(new_app, server):
    version = re.search(r'habit-tree-v(\d+)', (ROOT / "sw.js").read_text(encoding="utf-8")).group(1)
    for name in ["sw.js", "index.html"]:
        found = re.findall(r'app\.(?:css|js)\?v=(\d+)', (ROOT / name).read_text(encoding="utf-8"))
        assert found == [version] * 2, (name, found)
    assert f"VERSION = {version};" in (ROOT / "app.js").read_text(encoding="utf-8")


def test_update_reaches_an_open_app(new_app, server):
    """Serves the app as two versions in turn, with GitHub Pages' caching."""
    release = {"n": 1}

    class Site(Handler):
        def do_GET(self):
            path = ROOT / (self.path.split("?")[0].strip("/") or "index.html")
            if not path.is_file() or path.name == "starter.json":
                return self.send_error(404)
            body = path.read_bytes()
            if path.suffix in {".js", ".html"}:
                text = re.sub(r"habit-tree-v\d+", f"habit-tree-v{release['n']}", re.sub(r"\?v=\d+", f"?v={release['n']}", body.decode()))
                body = ((f"window.release = {release['n']};" if path.name == "app.js" else "") + text.replace('location.protocol === "https:"', "true")).encode()
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "max-age=600")
            self.end_headers()
            self.wfile.write(body)

    site = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    threading.Thread(target=site.serve_forever, daemon=True).start()
    url = f"http://localhost:{site.server_port}/"
    resume = "document.dispatchEvent(new Event('visibilitychange'))"
    page = new_app(json.dumps(sample_state()), url=url).page
    page.wait_for_function("navigator.serviceWorker.controller")
    assert page.evaluate("release") == 1

    release["n"] = 2
    page.reload()
    assert page.evaluate("release") == 2  # one reload is enough
    page.wait_for_timeout(500)

    release["n"] = 3
    page.click("[data-h=h1]")
    page.fill("[name=note]", "Half typed")
    page.evaluate(resume)
    page.wait_for_timeout(1000)
    assert page.locator("[name=note]").input_value() == "Half typed"  # waits for the note
    page.click("[data-a=back]")
    page.evaluate(resume)
    page.wait_for_function("window.release === 3")
    assert json.loads(page.evaluate("k => localStorage.getItem(k)", KEY))["reports"]
    site.shutdown()


def test_preferred_name(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-tab=settings]")
    assert not app.page.locator("[name=me]").is_editable()  # a pencil opens the field
    app.click("[data-field=me]")
    app.page.fill("[name=me]", " <b>Sam</b> ")
    assert app.stored()["me"] == "<b>Sam</b>"
    app.click("[data-tab=today]", "[data-t=h1]", "[data-t=h2]")
    assert app.page.locator("#ask p").first.inner_text().startswith("Nice work, <b>Sam</b>. ")
    app.click("[data-tab=settings]")
    assert app.page.input_value("[name=me]") == "<b>Sam</b>"
    app.click("[data-field=me]", "[data-a=typed]")
    assert not app.page.locator("[name=me]").is_editable()
    app.click("[data-field=me]")
    app.page.fill("[name=me]", " ")
    app.page.press("[name=me]", "Enter")
    assert not app.page.locator("[name=me]").is_editable()
    assert "me" not in app.stored()


def test_celebrations_can_be_turned_off(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-tab=settings]")
    assert app.page.locator("[data-pick=theme]").all_inner_texts() == ["Light", "Dark", "Match Device"] and app.page.locator("[data-pick=theme][aria-pressed=true]").inner_text() == "Match Device"
    app.click("[data-flip=cheer]")
    assert app.page.locator("[data-flip=cheer]").get_attribute("aria-checked") == "false"
    app.click("[data-tab=today]", "[data-t=h1]", "[data-t=h2]")
    assert app.page.locator("#ask").is_hidden() and app.stored()["log"][day(0)] == ["h1", "h2"]


def test_reminders_can_be_turned_off(new_app, server):
    app = new_app(json.dumps({**sample_state(), "log": {day(-70): ["h1"]}}))
    note = lambda i: app.page.locator(f"#app [id^=note-{i}]").count()
    app.click(".bell")
    assert note("backup") == 1 and note("plan") >= 1
    app.click("[data-tab=settings]", "[data-flip=backup]")
    assert app.page.locator("[data-flip=backup]").get_attribute("aria-checked") == "false"
    app.click(".bell")
    assert note("backup") == 0 and note("plan") >= 1
    level = lambda: app.page.locator(".bell").get_attribute("data-level")
    app.click("[data-a=back]", "[data-flip=plan]", "[data-flip=pay]", "[data-flip=news]")
    assert level() == ""
    app.page.evaluate("localStorage.removeItem('habitTree.seen')")
    app.page.reload()
    assert level() == ""
    app.click("[data-tab=settings]", "[data-flip=backup]")
    assert level() == "calm"


def test_help_pages(new_app, server):
    app = new_app(json.dumps(sample_state()))
    page, title = app.page, lambda: app.page.locator("h1").inner_text()
    app.click("[data-tab=settings]")
    page.evaluate("scrollTo(0, 1e5)")
    at = page.evaluate("scrollY")
    page.locator("[data-a=guide]").evaluate("x => x.click()")
    assert title() == "How It Works" and page.evaluate("scrollY") == 0
    assert page.locator("[data-tab=settings][aria-current]").count() == 1 and page.locator(".bell").is_hidden()
    assert "Weights and Boosts" in page.locator("#app").inner_text()
    page.evaluate("scrollTo(0, 1e5)")
    assert page.evaluate("scrollY") > 0  # it scrolls like any tab
    app.click("#app [data-a=how]")
    assert title() == "How Money Is Split"
    app.click("[data-a=back]")  # straight to the tab, however many pages were opened
    assert title() == "Settings" and page.evaluate("scrollY") == at
    app.click("[data-flip=finance]", "[data-a=guide]")
    assert "$" not in page.locator("#app").inner_text() and page.locator("#app [data-a=how]").count() == 0
    app.click("[data-tab=settings]", "[data-a=about]")
    text = page.locator("#app").inner_text()
    assert title() == "About" and "version" in text and "Archivo Narrow" in text and "Tabler Icons" in text
    page.keyboard.press("Escape")
    assert title() == "Settings"


def test_an_item_opens_as_a_page(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50, pct=90))), committed=True, now="2026-12-21T12:00:00")
    page, title = app.page, lambda: app.page.locator("h1").inner_text()
    tab = lambda: page.locator("[data-tab][aria-current]").inner_text()
    page.set_viewport_size({"width": 375, "height": 400})  # short enough to scroll
    for name, buttons in [("today", ["Edit", "Mark Done"]), ("month", ["Edit", "Remove"]), ("progress", [])]:
        app.view(name)
        page.evaluate("scrollTo(0, 60)")
        here = page.evaluate("scrollY")
        page.locator("#app [data-h=h1]").first.evaluate("x => x.click()")
        assert title() == "Walk" and tab() == {"today": "Punch Card", "month": "Plan", "progress": "Dashboard"}[name] and page.evaluate("scrollY") == 0
        assert page.locator(".item > .btns .btn").all_inner_texts() == buttons, name
        assert page.locator(".bell").is_hidden() and page.locator("#flame").is_hidden()  # only the X
        page.keyboard.press("Escape")
        assert page.evaluate("scrollY") == here and title() != "Walk"  # back to the same place


def test_the_page_behind_a_popover_stays_still(new_app, server):
    app = new_app(json.dumps(plan(december(20))), now="2026-12-21T12:00:00")
    page = app.page
    app.dash("trends")
    app.click("#flame")
    page.mouse.move(180, 700)
    page.mouse.wheel(0, 200)
    page.wait_for_timeout(200)
    assert page.evaluate("scrollY") == 0
    app.click("#ask [data-a=no]")
    page.wait_for_timeout(300)
    page.mouse.wheel(0, 200)
    page.wait_for_timeout(200)
    assert page.evaluate("scrollY") > 0  # and moves again once it closes


def test_streak(new_app, server):
    app = new_app(json.dumps(plan(december(20))), now="2026-12-21T12:00:00")
    flame, note = app.page.locator("#flame"), lambda: app.page.locator("#ask .tip").inner_text()
    assert flame.inner_text() == "20" and "lit" not in flame.get_attribute("class")  # yesterday's streak still stands
    app.click("#flame")
    assert app.page.locator("#ask h2").inner_text() == "20 Day Streak" and note() == "Today counts once you check off an item."
    app.click("#ask [data-a=no]", "[data-t=h1]", "#ask [data-a=no]")
    assert flame.inner_text() == "21" and "lit" in flame.get_attribute("class")
    app.click("#flame")
    assert note() == "Your daily habit is done."
    app.click("#ask [data-a=trends]")
    assert app.page.locator("[data-pick=dash][aria-pressed=true]").inner_text() == "Trends"


def test_progress_bars_filter_the_list(new_app, server):
    state = plan(december(20), **bonus(50, pct=90))
    base = {**state["habits"][0], "bonus": {}}
    state["habits"] += [{**base, "id": "w1", "name": "Movie", "cadence": "weekly"}, {**base, "id": "o1", "name": "Book", "kind": "okr"}]
    app = new_app(json.dumps(state), committed=True, now="2026-12-21T12:00:00")
    page = app.page
    names, last = lambda: page.locator(".list .nm").all_inner_texts(), lambda: page.locator(".list .r:not(.cols) > :last-child").all_inner_texts()
    app.dash("month")
    assert names() == ["Walk", "Movie", "Book"] and last() == ["100%", "0%", "0%"]  # highest percent first
    app.click("[data-unit=money]")
    assert names() == ["Walk", "Movie", "Book"] and last()[0] == "$35.71"  # the order stays
    for bar, found in [("daily", ["Walk"]), ("weekly", ["Movie"]), ("projects", ["Book"])]:
        app.click(f"[data-only={bar}]")
        assert names() == found and page.locator(".list .cols > span").first.inner_text() == "1 Item"


def test_undo_import(new_app, server):
    before, other = sample_state(), {**sample_state(), "log": {}}
    app = new_app(json.dumps(before))
    app.click("[data-tab=settings]")
    assert app.page.locator("[data-a=undo]").count() == 0
    app.import_file(json.dumps(other).encode())
    app.click("[data-a=yes]", "[data-t=h1]", "[data-tab=settings]")
    used = lambda: app.page.locator("[data-a=import] .m").inner_text()
    assert used() and app.page.locator("[data-a=export] .m").inner_text() == ""
    app.click("[data-a=undo]")
    assert "Anything since then is removed" in app.page.locator("#ask p").inner_text()
    app.click("[data-a=yes]")
    assert app.stored() == {**before, "mixed": True}
    app.click("[data-tab=settings]")
    assert app.page.locator("[data-a=undo]").count() == 0 and used() == ""


def test_undo_import_lasts_three_days(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.import_file(json.dumps({**sample_state(), "log": {}}).encode())
    app.click("[data-a=yes]")
    for days, count in [(3, 1), (4, 0)]:
        app.page.clock.set_fixed_time(day(days) + "T12:00:00")
        app.page.reload()
        app.click("[data-tab=settings]")
        assert app.page.locator("[data-a=undo]").count() == count
    assert app.page.evaluate("localStorage.getItem('habitTree.undo')") is None


def test_erase_removes_the_import_copy(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.import_file(json.dumps({**sample_state(), "log": {}}).encode())
    app.click("[data-a=yes]", "[data-tab=settings]", "[data-a=reset]")
    assert len(app.stored()["habits"]) == 2 and "can't be undone" in app.page.locator("#ask p").inner_text()
    sure = app.page.locator("#ask [data-a=yes]")
    assert sure.is_disabled() and sure.inner_text() == "Wait 3"
    app.page.wait_for_timeout(2500)
    assert sure.is_disabled() and sure.inner_text() == "Wait 1"
    app.page.wait_for_timeout(800)
    assert sure.is_enabled() and sure.inner_text() == "Erase"
    app.click("[data-a=yes]")
    assert app.stored()["habits"] == [] and app.page.evaluate("localStorage.getItem('habitTree.undo')") is None


def read_csv(app):
    app.click("[data-tab=settings]")
    data = app.download("[data-a=csv]")
    assert data.startswith(b"\xef\xbb\xbf")  # tells Excel the file is UTF-8
    return list(csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline="")))


def test_spreadsheet_lists_misses(new_app, server):
    s = sample_state()
    s["habits"][0]["name"] = '=Walk, "far"'
    s["reports"] = {day(-1): {"h2": {"note": "line one\nline two"}}}
    app = new_app(json.dumps(s))
    rows = read_csv(app)
    assert list(rows[0]) == ["Date", "Group", "Item", "Type", "How Often", "Done", "Earned", "Note"]
    assert [r["Date"] for r in rows] == sorted(r["Date"] for r in rows)
    assert {r["Item"] for r in rows} == {"'=Walk, \"far\"", "Read"}
    assert [r["Note"] for r in rows if r["Note"]] == ["line one\nline two"]
    done = {(r["Date"], r["Item"][-4:]) for r in rows if r["Done"] == "Yes"}
    assert len(done) == sum(len(v) for v in s["log"].values())
    assert any(r["Done"] == "No" for r in rows) and not any(r["Date"] == day(0) and r["Done"] == "No" for r in rows)
    app.click("[data-flip=finance]")
    assert "Earned" not in read_csv(app)[0]


def test_spreadsheet_adds_up_to_everything_earned(new_app, server):
    app = new_app(json.dumps(sample_state()))
    shown = app.total()
    assert f"${sum(float(r['Earned']) for r in read_csv(app)):.2f}" == shown


def test_spreadsheet_projects_and_weeks(new_app, server):
    s = plan(december(31))
    first = "2026-12-01"
    pays = {"2026-12": {"amount": 30, "pct": 100}}
    s["habits"][0].update(created=first, bonus=pays)
    s["habits"].append({"id": "wk", "name": "Swim", "groupId": s["habits"][0]["groupId"], "value": 0, "order": 8, "archived": False, "created": first, "cadence": "weekly", "bonus": pays})
    s["habits"].append({"id": "pr", "name": "Shed", "groupId": s["habits"][0]["groupId"], "value": 0, "order": 9, "archived": False, "created": first, "kind": "okr", "bonus": pays, "finished": "2026-12-20",
                        "tasks": [{"id": "a", "name": "Sort", "from": first, "done": "2026-12-05"}, {"id": "b", "name": "Sweep", "from": first, "done": "2026-12-05"}, {"id": "c", "name": "Paint", "from": first}]})
    s["log"]["2026-12-09"] = [*s["log"].get("2026-12-09", []), "wk"]
    app = new_app(json.dumps(s), committed=True, now=MONTH_END)
    shown = app.total()
    rows = read_csv(app)
    assert f"${sum(float(r['Earned']) for r in rows):.2f}" == shown
    assert [(r["Date"], r["Item"], r["Type"], r["Earned"]) for r in rows if "Shed" in r["Item"]] == [("2026-12-05", "Shed / Sort", "Task", "10.00"), ("2026-12-05", "Shed / Sweep", "Task", "10.00"), ("2026-12-20", "Shed", "Project", "10.00")]
    assert [(r["Date"], r["Done"]) for r in rows if r["Item"] == "Swim"] == [("2026-12-05", "No"), ("2026-12-09", "Yes"), ("2026-12-19", "No"), ("2026-12-26", "No")]


def test_preview_saves_files(new_app, server):
    app = new_app(json.dumps(sample_state()))
    page = app.page
    page.add_init_script("window.claude = { use: async () => ({ save: async r => { if (top.fail) throw { code: top.fail }; top.saved = [r.filename, r.data]; } }) }")
    page.evaluate("document.body.innerHTML = '<iframe id=fr src=./ style=\"width:375px;height:800px\"></iframe>'")
    frame = page.frame_locator("#fr")
    frame.locator("[data-tab=settings]").click()
    assert frame.locator("[data-a=export]").inner_text().strip() == "Export Backup"
    page.evaluate("top.fail = 'declined'")
    frame.locator("[data-a=export]").click()
    page.wait_for_timeout(100)
    assert frame.locator("#ask").is_hidden() and frame.locator("[data-a=export] .m").inner_text() == ""  # not saved, so not used
    page.evaluate("top.fail = ''")
    frame.locator("[data-a=export]").click()
    page.wait_for_function("top.saved")
    name, text = page.evaluate("top.saved")
    assert name == f"habits-{day(0)}.json" and json.loads(text) == {**sample_state(), "mixed": True}
    today = page.evaluate("new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })")
    assert frame.locator("[data-a=export] .m").inner_text() == today and frame.locator("[data-a=csv] .m").inner_text() == ""
    frame.locator("[data-a=csv]").click()
    page.wait_for_function("top.saved[0].endsWith('.csv')")
    assert frame.locator("[data-a=csv] .m").inner_text() == today
    assert page.evaluate("top.saved[1]").startswith("\ufeffDate,Group,Item")


def test_editing_text_moves_nothing(new_app, server):
    for width in [360, 430]:
        app = new_app(json.dumps({**sample_state(), "me": "Samantha Quigley"}), width=width)
        page = app.page
        app.click("[data-tab=settings]")
        page.add_style_tag(content="*{caret-color:transparent!important}")
        page.evaluate("document.fonts.ready")
        page.mouse.move(0, 0)
        row = page.locator(".r:has([name=me])").bounding_box()
        clip = {**row, "width": row["width"] - 20}  # all but the icon, which changes
        before = page.screenshot(clip=clip)
        page.mouse.click(row["x"] + 60, row["y"] + 22)  # anywhere in the row
        page.mouse.move(0, 0)
        assert page.evaluate("document.activeElement.name") == "me"
        assert page.screenshot(clip=clip) == before
        page.keyboard.type("!")
        assert app.stored()["me"] == "Samantha Quigley!"


def test_add_says_what_is_missing(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-21T12:00:00")
    page = app.page
    toast = lambda: page.locator("#toast").inner_text()
    app.new_item()
    assert page.locator("main").inner_text().count("Required") >= 3 and page.locator("[data-pick=putin][aria-pressed=true]").count() == 0  # nothing is chosen ahead
    app.click("[data-a=additem]")
    assert "name" in toast() and page.evaluate("document.activeElement.name") == "name"
    page.fill("[name=name]", "Stretch")
    app.click("[data-a=additem]")
    assert "group" in toast()
    page.click("[data-set=g1]")  # its menu is already open
    app.click("[data-a=additem]")
    assert "how often" in toast()
    page.click("[data-set=weekly]")
    app.click("[data-a=additem]")
    assert "where to put it" in toast() and len(app.stored()["habits"]) == 1
    app.click("[data-pick=putin][data-v=now]", "[data-a=additem]")
    item = app.stored()["habits"][1]
    assert (item["name"], item["groupId"], item["cadence"]) == ("Stretch", "g1", "weekly") and "kind" not in item

    # leaving with a name typed asks first
    app.new_item()
    page.fill("[name=name]", "Half")
    page.click("[data-a=back]")
    assert "Leave Without Adding It?" in page.locator("#ask").inner_text()
    app.click("[data-a=yes]")
    assert len(app.stored()["habits"]) == 2


def test_due_month(new_app, server):
    def due(now):
        app = new_app(json.dumps(plan([], kind="okr", due="2027-01-31")), now=f"{now}T12:00:00")
        app.view("projects")
        return " ".join(app.page.locator("#today .r .nm").first.inner_text().split())

    assert due("2027-01-10") == "Walk Due Jan" and due("2027-01-26") == "Walk 5 days left" and due("2027-02-01") == "Walk Overdue"
    assert due("2026-12-10") == "Walk Due Jan 2027"


def test_names_are_unique(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "h2", "name": "Read"}, {**base, "id": "h3", "name": "Old", "archived": True}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    for name in ("  rEAD ", "old"):  # capitals, spaces, and the archive make no difference
        app.new_item()
        page.fill("[name=name]", name)
        assert page.locator(".left").first.inner_text() == "Already used"
        app.click("[data-a=additem]")
        assert "already named" in page.locator("#toast").inner_text() and len(app.stored()["habits"]) == 3
        page.click("[data-a=back]")
        app.click("[data-a=yes]")
    app.all_items("[data-edit=h2]", "[data-field=name]")
    page.fill("[name=name]", "walk")
    app.click("[data-a=typed]")
    assert app.stored()["habits"][1]["name"] == "Read" and page.locator("[name=name]").input_value() == "Read"
    app.choose("group", "new")
    page.fill("[name=group]", "health")  # picks the group that is already here
    page.keyboard.press("Enter")
    assert len(app.stored()["groups"]) == 1 and app.stored()["habits"][1]["groupId"] == "g1"


def test_delete_only_without_history(new_app, server):
    state = plan(["2026-12-05"])
    state["habits"].append({**state["habits"][0], "id": "h2", "name": "Typo"})
    state["groups"].append({"id": "g2", "name": "Empty", "order": 1, "archived": False})
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    app.all_items("[data-edit=h1]")
    assert page.locator("[data-a=delete]").count() == 0 and page.locator("[data-arch=h1]").count() == 1
    page.click("[data-a=back]")
    app.click("[data-edit=h2]", "[data-a=delete]", "[data-a=yes]")
    assert [h["id"] for h in app.stored()["habits"]] == ["h1"] and app.stored()["log"] == {"2026-12-05": ["h1"]}
    app.click("[data-gedit=g1]")
    assert page.locator("[data-a=delete]").count() == 0  # it still holds an item


def committed_plan(days=(), items=("h1", "h2"), **fields):
    """Two habits at $30 each in December, committed on the 1st."""
    state = plan(days, **bonus(30))
    base = {**state["habits"][0], "priority": 2}
    state["habits"] = [{**base, "id": i, "name": f"Item {i[1]}", "order": n} for n, i in enumerate(items)]
    state["plans"] = {"2026-12": {"amount": 30 * len(items), "misses": {"daily": 3, "weekly": 0}, "items": {i: 2 for i in items}, "on": "2026-12-01", **fields}}
    return state


def test_a_late_commit_counts_from_that_day(new_app, server):
    app = new_app(json.dumps(plan(december(20), priority=2)), now="2026-12-21T12:00:00")
    app.commit(50)
    assert app.stored()["plans"]["2026-12"]["from"] == "2026-12-21"
    assert app.earned()[-1] == "$0.00 of $50.00 Earned"  # the 20 days before it don't count
    app.view("day")
    app.click("#today [data-t=h1]")
    assert app.earned()[-1] == "$5.00 of $50.00 Earned"  # 11 days left, less 1 miss

    app = new_app(json.dumps(plan(december(3), priority=2)), now="2026-12-03T12:00:00")
    app.commit(56)
    assert "from" not in app.stored()["plans"]["2026-12"] and app.earned()[-1] == "$6.00 of $56.00 Earned"  # through the 3rd, the whole month counts


def test_a_plan_locks_after_the_third(new_app, server):
    app = new_app(json.dumps(committed_plan(december(14))), now="2026-12-15T12:00:00")
    page = app.page
    foot = lambda: page.locator("#pfoot").inner_text()
    earned = lambda: app.earned()[-1]
    assert earned() == "$15.00 of $60.00 Earned"
    app.view("month")
    assert page.locator("[data-wt=h1][data-v='4']").is_disabled() and page.locator("[data-field=total]").count() == 0

    # something new is only tracked, and never uses the fix
    app.add_item("Stretch")
    stored = app.stored()
    new = stored["habits"][2]["id"]
    assert stored["plans"]["2026-12"]["items"] == {"h1": 2, "h2": 2, new: 0} and "fixed" not in stored["plans"]["2026-12"]
    assert earned() == "$15.00 of $60.00 Earned"

    # taking something out keeps what it earned and shares the rest
    app.view("month")
    page.click("[data-pick=plan][data-v=month]")
    app.ideas("h2")
    assert "This won't change" in foot()
    app.click("[data-a=commit]")
    # the other had already missed 11 days more than allowed, so its $11.79 is gone
    assert earned() == "$15.00 of $48.21 Earned" and "h2" not in app.stored()["plans"]["2026-12"]["items"] and "h2" in app.stored()["plans"]["2026-12"]["gone"]


def test_one_plan_fix_a_month(new_app, server):
    app = new_app(json.dumps(committed_plan(december(14))), now="2026-12-15T12:00:00")
    page = app.page
    app.view("month")
    app.click("[data-a=fix]", "[data-a=yes]", "[data-wt=h1][data-v='4']")
    assert "$15.00 becomes $20.00" in page.locator("#pfoot").inner_text()
    app.click("[data-a=commit]")
    assert app.earned()[-1] == "$20.00 of $60.00 Earned"  # recalculated from the start of the month
    app.view("month")
    assert app.stored()["plans"]["2026-12"]["fixed"] == "2026-12-15" and page.locator("[data-a=fix]").count() == 0


def project_line(**fields):
    """A daily habit and a project at $30 each, with two more projects that follow it."""
    state = committed_plan(december(14), items=("h1", "o1"), **fields)
    walk, gate = state["habits"]
    gate.update(kind="okr", name="Gate")
    fence = {**{k: v for k, v in gate.items() if k != "bonus"}, "id": "o2", "name": "Fence", "spans": [], "follows": "o1", "order": 2}
    state["habits"] += [fence, {**fence, "id": "o3", "name": "Patio", "order": 3, "follows": "o2"}]
    return state


def test_the_next_project_joins_as_a_free_fix(new_app, server):
    app = new_app(json.dumps(project_line()), now="2026-12-15T12:00:00")
    page = app.page
    foot = lambda: page.locator("#pfoot").inner_text()
    asked = lambda: " ".join(page.locator("#ask").inner_text().split())
    december_plan = lambda: app.stored()["plans"]["2026-12"]
    app.all_items()
    assert "After Gate" in page.locator("[data-edit=o2]").inner_text() and "After Fence" in page.locator("[data-edit=o3]").inner_text()
    app.view("projects")
    app.click("[data-finish=o1]")
    assert asked() == "Gate Is Complete Fence is next. Starting it now doesn't use your plan fix. Start Now Start in January Not Now"
    app.click("#ask [data-a=no]")
    assert app.earned()[-1] == "$45.00 of $60.00 Earned" and "drafts" not in app.stored()
    app.view("projects")
    app.click("[data-h=o1]", "[data-a=next]", "#ask [data-a=yes]")  # the offer stays on its page

    # only the new project's weight can change
    assert "$45.00 becomes $30.00" in foot() and "doesn't use your plan fix" in foot()
    assert page.locator("[data-wt=h1]").first.is_disabled() and page.locator("[data-field=total]").count() == 0 and page.locator("[data-drop=daily]").count() == 0
    app.click("[data-wt=o2][data-v='1']")
    assert "$45.00 becomes $36.00" in foot()
    app.ideas("h1")
    assert "first" in page.locator("#toast").inner_text()
    app.view("today")
    assert "December has changes to commit." in foot()
    page.reload()
    app.view("month")
    app.click("[data-a=commit]")
    assert december_plan()["items"] == {"h1": 2, "o1": 2, "o2": 1} and "fixed" not in december_plan() and "drafts" not in app.stored()
    assert app.stored()["habits"][2]["spans"] == [{"from": "2026-12-15"}] and app.earned()[-1] == "$36.00 of $60.00 Earned"
    app.view("month")
    assert page.locator("[data-a=fix]").count() == 1  # the month's own fix is still there

    # it earns right away, and the next in line is offered
    app.view("projects")
    app.click("[data-finish=o2]")
    assert "Patio is next" in asked()
    app.click("#ask [data-a=also]")
    assert app.stored()["drafts"] == {"2027-01": {"out": [], "add": ["o3"]}} and "o3" not in december_plan()["items"]
    assert app.earned()[-1] == "$48.00 of $60.00 Earned"


def test_joining_keeps_what_was_waiting(new_app, server):
    state = project_line(fixed="2026-12-10")
    state["drafts"] = {"2026-12": {"out": ["h1"], "add": []}}
    app = new_app(json.dumps(state), now="2026-12-15T12:00:00")
    app.view("projects")
    app.click("[data-finish=o1]", "#ask [data-a=yes]")
    assert app.stored()["drafts"]["2026-12"]["free"] == ["o2"]
    app.click("[data-a=discard]")
    assert app.stored()["drafts"] == {"2026-12": {"out": ["h1"], "add": []}}
    app.view("projects")
    app.click("[data-h=o1]", "[data-a=next]", "#ask [data-a=yes]", "[data-a=commit]")
    plan_ = app.stored()["plans"]["2026-12"]
    assert plan_["fixed"] == "2026-12-10" and plan_["items"] == {"h1": 2, "o1": 2, "o2": 2} and app.stored()["drafts"] == {"2026-12": {"out": ["h1"], "add": []}}


def test_the_next_project_before_the_month_locks(new_app, server):
    for finance in (True, False):
        state = {**project_line(), "log": {}, **({} if finance else {"finance": False})}
        app = new_app(json.dumps(state), now="2026-12-02T12:00:00" if finance else "2026-12-15T12:00:00")
        app.view("projects")
        app.click("[data-finish=o1]")
        assert "Add it to December's plan to start." in app.page.locator("#ask").inner_text() and app.page.locator("#ask [data-a=also]").count() == 0
        app.click("#ask [data-a=yes]", "[data-a=commit]")
        assert "o2" in app.stored()["plans"]["2026-12"]["items"]


def test_what_a_project_can_come_after(new_app, server):
    app = new_app(json.dumps(project_line()), now="2026-12-15T12:00:00")
    page = app.page

    def choices(item):
        app.all_items(f"[data-edit={item}]", "[data-drop=follows]")
        found = page.locator("[data-set]").all_inner_texts()
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        return found

    assert choices("o3") == ["None", "Fence"]  # Gate already has one after it
    app.all_items("[data-edit=o1]")
    assert page.locator("[data-drop=follows]").count() == 0  # everything else already comes after it
    page.keyboard.press("Escape")
    app.all_items("[data-edit=o3]")
    app.choose("follows", "")
    assert "follows" not in app.stored()["habits"][3]
    page.keyboard.press("Escape")
    app.new_item("project")
    assert page.locator("[data-drop=follows]").count() == 1


def test_how_often_changes_next_month(new_app, server):
    app = new_app(json.dumps(committed_plan(december(14))), now="2026-12-15T12:00:00")
    app.all_items("[data-edit=h1]")
    app.choose("cadence", "weekly")
    habit = app.stored()["habits"][0]
    assert habit["next"] == {"cadence": "weekly", "from": "2027-01-01"} and habit.get("cadence", "daily") == "daily"
    assert app.earned()[-1] == "$15.00 of $60.00 Earned"
    app.page.clock.set_fixed_time("2027-01-02T12:00:00")
    app.page.reload()
    habit = app.stored()["habits"][0]
    assert habit["cadence"] == "weekly" and "next" not in habit
    assert app.total() == "$15.00"  # December stays daily


def test_default_weights(new_app, server):
    state = plan([])
    base = state["habits"][0]
    del base["priority"]
    state["habits"] += [{**base, "id": "w1", "cadence": "weekly"}, {**base, "id": "m1", "cadence": "monthly"}, {**base, "id": "h2", "priority": 4}]
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    app.commit(110)
    assert app.stored()["plans"]["2026-12"]["items"] == {"h1": 1, "w1": 2, "m1": 4, "h2": 4}  # a weight that was set wins


def test_older_plans_can_still_change(new_app, server):
    # a plan from an older version has no last day of its own
    state = committed_plan(december(1))
    state["drafts"] = {"2026-12": {"parts": {"h1": 4}}}
    app = new_app(json.dumps(state), now="2026-12-02T12:00:00")
    assert "Commit them by December 3." in app.page.locator("#pfoot").inner_text()


def test_empty_groups_can_be_found(new_app, server):
    state = plan([])
    state["groups"] += [{"id": "g2", "name": "Mind", "order": 1, "archived": False}, {"id": "g3", "name": "Old", "order": 2, "archived": True}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    app.all_items()
    heads = lambda: page.locator("#plist [data-gedit]").all_inner_texts()
    assert heads() == ["Health", "Mind"]
    app.click("[data-gedit=g2]", "[data-a=delete]", "[data-a=yes]")
    assert heads() == ["Health"]
    app.click("[data-pick=show][data-v=archived]")
    assert heads() == ["Old"]


def test_it_opens_on_the_punch_card(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-21T12:00:00")
    assert app.page.locator("h1").inner_text() == "Punch Card"
    app.page.click("[data-tab=month]")
    assert app.page.locator("[data-pick=plan][aria-pressed=true]").inner_text() == "Commitment"


def test_new_plan_fields_survive_a_backup(new_app, server):
    state = committed_plan(december(14))
    state["plans"]["2026-12"].update({"from": "2026-12-04", "until": "2026-12-04", "fixed": "2026-12-09", "changed": "2026-12-12", "gone": {"h3": 2}, "spare": 3, "tasks": {"o1": ["t1"]}})
    state["habits"][0].update(was=[{"cadence": "weekly", "to": "2026-11-30"}], next={"cadence": "weekly", "from": "2027-01-01"})
    state["habits"].append({**state["habits"][0], "id": "h3", "name": "Gone"})
    state["drafts"] = {"2026-12": {"fix": True}}
    app = new_app(json.dumps(state), now="2026-12-15T12:00:00")
    stored = app.stored()
    assert stored["plans"]["2026-12"]["gone"] == {"h3": 2} and stored["drafts"] == {"2026-12": {"fix": True}}
    target = new_app(now="2026-12-15T12:00:00")
    target.import_file(json.dumps(stored).encode())
    target.click("[data-a=yes]")
    assert target.stored() == stored


def test_service_worker(new_app, server):  # last, because it stops the server
    """Must run last: it stops the server."""
    app = new_app(json.dumps(sample_state()))
    page = app.page
    page.evaluate("caches.open('other-app').then(() => caches.open('habit-tree-old'))")
    # the app registers its worker on https only, so register it here
    page.evaluate("navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)")
    page.wait_for_function("navigator.serviceWorker.controller")
    page.evaluate("fetch('missing.txt')")
    page.wait_for_timeout(300)
    assert "other-app" in page.evaluate("caches.keys()")
    assert "habit-tree-old" not in page.evaluate("caches.keys()")
    assert not page.evaluate("caches.match('missing.txt').then(r => !!r)")
    server.shutdown()
    server.server_close()
    page.reload()
    assert app.names() == ["Walk", "Read"]
    assert page.evaluate("document.fonts.load('17px \"Archivo Narrow\"').then(f => f.map(x => x.status))") == ["loaded"]  # the font works offline too


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://localhost:{server.server_port}/"
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for name, test in [(n, f) for n, f in globals().items() if n.startswith("test_") and (len(sys.argv) < 2 or any(a in n for a in sys.argv[1:]))]:
            apps = []

            def new_app(raw=None, url=url, **options):
                apps.append(App(browser, url, raw, **options))
                return apps[-1]

            test(new_app, server)
            assert not any(a.errors for a in apps), [a.errors for a in apps]
            print("ok", name)
        browser.close()


if __name__ == "__main__":
    main()
