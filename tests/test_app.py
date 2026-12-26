"""Browser checks for Habit Tree. Run from anywhere: python tests/test_app.py [part of a test name ...]"""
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


class App:
    def __init__(self, browser, url, raw=None, width=375, now=None, ticking=None):
        context = browser.new_context(viewport={"width": width, "height": 812}, accept_downloads=True)
        self.page = context.new_page()
        self.page.set_default_timeout(8000)
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        if now:
            self.page.clock.set_fixed_time(now)
        if ticking:
            self.page.clock.install(time=ticking)
        if raw is not None:
            self.page.goto(url + "README.md")  # same origin, without starting the app
            self.page.evaluate("([k, r]) => localStorage.setItem(k, r)", [KEY, raw])
        self.page.goto(url)

    def click(self, *selectors):
        for selector in selectors:
            self.find(selector)
            if ".cheer" not in selector:  # reaching a goal opens a popover over the page
                self.page.evaluate("(() => { const d = document.querySelector('dialog.cheer[open]'); if (d) d.close() })()")
            self.page.click(selector)

    def view(self, name):
        """Today (as a list or the tree), Month, or Progress."""
        if name in ("list", "tree"):
            self.view("today")
            switch = self.page.locator(f"[data-pick=view][data-v={name}][aria-pressed=false]")
            if switch.count():
                switch.evaluate("x => x.click()")
        elif not self.page.locator(f"[data-tab={name}][aria-current]").count():
            self.page.locator(f"[data-tab={name}]").evaluate("x => x.click()")

    def find(self, selector):
        """Open the view that holds the selector."""
        if self.page.locator(selector).count() or "#sheet" in selector:
            return
        for name, parts in [("tree", [".tree", ".tc"]), ("progress", ["weekday", "alltime", "payouts", "data-week", "data-v=earned"])]:
            if any(part in selector for part in parts):
                return self.view(name)
        self.view("list")
        if not self.page.locator(selector).count():
            self.view("tree")

    def commit(self, total=None, month=None):
        self.view("month")
        if month:
            self.click(f"[data-pick=planmonth][data-v='{month}']")
        if total is not None:
            self.page.fill("[name=total]", str(total))
        self.click("[data-a=commit]", ".cheer [data-a=no]")

    def stored(self):
        return json.loads(self.page.evaluate("k => localStorage.getItem(k)", KEY))

    def total(self):
        # the card opens on Done; this reads Earned
        self.view("progress")
        self.page.mouse.move(0, 0)  # a mouse over the line shows that week instead
        self.page.evaluate("(() => { const b = document.querySelector('#app [data-v=earned][aria-pressed=false]'); if (b) b.click() })()")
        return self.page.locator("#app .total").inner_text()

    def earned(self):
        """Today's bars, then the month's, with its money last."""
        read = lambda: [" ".join(t.split()) for t in self.page.locator(".mt .mh").all_inner_texts()]
        self.view("today")
        rows = read()
        self.view("progress")
        month = read()
        return rows + sorted(month, key=lambda row: "Payouts" in row)

    def names(self):
        self.view("tree")
        return self.page.locator(".nm").all_inner_texts()

    def set_value(self, habit_id, value):
        self.click(f"[data-h={habit_id}]", f"[data-edit={habit_id}]")
        self.click(".opts summary")
        self.page.fill("[name=value]", str(value))
        self.click("[type=submit]", "[data-a=close]")

    def import_file(self, content):
        self.click("[data-tab=settings]")
        self.page.set_input_files("#imp", files=[{"name": "b.json", "mimeType": "application/json", "buffer": content}])
        self.page.wait_for_timeout(300)

    def download(self, selector):
        with self.page.expect_download() as info:
            self.click(selector)
        return Path(info.value.path()).read_bytes()


def test_value_change_keeps_past(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.set_value("h1", 5)
    assert app.total() == "$8.00 past year"
    app.click("[data-t=h1]")
    assert app.total() == "$13.00 past year"
    app.set_value("h1", 4)
    assert app.total() == "$12.00 past year"
    assert app.stored()["habits"][0]["past"] == [{"to": day(-1), "value": 2}]
    app.click("[data-go='-1']")
    assert app.earned()[:2] == ["2 of 2 Done", "$3.00 of $3.00 Earned"]


def test_past_day_is_locked(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-go='-1']")
    app.view("tree")
    assert app.page.locator(".tree [data-t=h1]").is_disabled()
    app.click("[data-a=unlock]", "[data-t=h1]")
    assert app.stored()["log"][day(-1)] == ["h2"]


def test_archived_habit_stays_in_past(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-h=h2]", "[data-edit=h2]", "[data-arch=h2]", "[data-a=yes]", "[data-a=close]")
    assert app.names() == ["Walk"] and app.total() == "$8.00 past year"
    app.click("[data-go='-1']")
    assert app.names() == ["Walk", "Read"]


def test_archived_group_stays_in_past_and_restores(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.click("[data-a=manage]", "[data-gedit=g1]", "[data-arch=g1]", "[data-a=yes]", "[data-a=close]")
    assert app.names() == []
    app.click("[data-go='-1']")
    assert app.names() == ["Walk", "Read"]
    app.click("[data-a=manage]", "[data-unarch=g1]", "[data-a=close]", "[data-a=today]")
    assert app.names() == ["Walk", "Read"]


def test_bad_import_changes_nothing(new_app, server):
    app = new_app(json.dumps(sample_state()))
    app.import_file(b'{"v":1,"habits":[]}')
    assert app.stored() == sample_state()


def test_backup_round_trip(new_app, server):
    source = new_app(json.dumps(sample_state()))
    source.click("[data-tab=settings]")
    target = new_app()
    target.import_file(source.download("[data-a=export]"))
    target.click("[data-a=yes]")
    assert target.stored() == sample_state()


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
    assert "Export Backup" in app.page.locator("#ask p").inner_text()
    target = new_app()
    target.import_file(text.encode())
    target.click("[data-a=yes]")
    assert target.stored() == sample_state()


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
    assert app.names() == [] and app.stored() == {"v": 1, "sample": False, "groups": [], "habits": [], "log": {}}
    app.click(".empty [data-a=newhabit]")
    app.page.fill("[name=name]", "Walk")
    app.click("[type=submit]")
    assert app.stored()["habits"] == []  # the first item needs a group
    app.page.fill("[name=group]", "Health")
    app.click("[type=submit]", "[data-a=close]")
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
    habit = {"id": "h1", "name": "Walk", "groupId": "g1", "value": 0, "order": 0, "archived": False, "created": "2026-11-01", **fields}
    groups = [{"id": "g1", "name": "Health", "order": 0, "archived": False}]
    return {"v": 1, "sample": False, "groups": groups, "habits": [habit], "log": {d: ["h1"] for d in days}}


def bonus(amount, **full):
    return {"bonus": {"2026-12": {"amount": amount, **full}}}


def test_bonus_pays_a_daily_rate_up_to_the_cap(new_app, server):
    # 50 / 27.9 (90% of 31 days) for each day done, rounded as a running total; a perfect month pays no more
    for count, total in [(1, "$1.79"), (20, "$35.84"), (27, "$48.39"), (28, "$50.00"), (31, "$50.00")]:
        app = new_app(json.dumps(plan(december(count), **bonus(50, pct=90))), now=MONTH_END)
        assert app.total() == f"{total} past year", (count, app.total())
    app = new_app(json.dumps(plan(december(25), **bonus(30, days=20))), now=MONTH_END)
    assert app.total() == "$30.00 past year"


def test_bonus_counts_a_week_once(new_app, server):
    app = new_app(json.dumps(plan(["2026-12-07", "2026-12-08"], cadence="weekly", **bonus(20, days=4))), now=MONTH_END)
    assert app.total() == "$5.00 past year"


def test_bonus_change_keeps_past_months(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50, pct=90))), now="2027-01-05T12:00:00")
    app.commit(100)
    assert app.total() == "$35.84 past year"
    assert app.stored()["habits"][0]["bonus"] == {"2026-12": {"amount": 50, "pct": 90}, "2027-01": {"amount": 100, "pct": 90}}


def test_status(new_app, server):
    def label(state, now="2026-12-20T12:00:00"):
        app = new_app(json.dumps(state), now=now)
        app.view("tree")
        return app.page.locator(".tree .mk").first.get_attribute("aria-label").split(", ")[-1]

    assert label(plan(december(19))) == "On track"
    assert label(plan(december(18))) == "At risk"  # yesterday was missed; today is not over yet
    assert label(plan(december(17))) == "Off track"
    assert label(plan(["2026-12-10", "2026-12-20"])) == "On track"  # done today, whatever came before
    assert label(plan(["2026-12-10", "2026-12-19"])) == "On track"
    assert label(plan([], spans=[])) == "Inactive"
    assert label(plan([], spans=[{"from": "2026-12-20"}])) == "On track"
    assert label(plan(["2026-12-14"], cadence="weekly")) == "On track"
    assert label(plan(["2026-12-07"], cadence="weekly")) == "At risk"
    assert label(plan(["2026-11-30"], cadence="weekly")) == "Off track"
    assert label(plan([], kind="okr")) == "In progress"
    assert label(plan([], kind="okr", due="2026-12-19")) == "Off track"


def test_activate_and_pause(new_app, server):
    app = new_app(json.dumps(plan([], spans=[])), now=MONTH_END)
    app.view("tree")
    assert app.page.locator(".tree [data-t=h1]").count() == 0
    app.click("[data-h=h1]", "[data-activate=h1]", "[type=submit]", "[data-a=close]")
    assert app.stored()["habits"][0]["spans"] == [{"from": "2026-12-31"}]
    app.click("[data-t=h1]", "[data-h=h1]", "[data-pause=h1]")
    assert app.stored()["habits"][0]["spans"] == [{"from": "2026-12-31", "to": "2026-12-31"}]
    assert app.stored()["log"] == {"2026-12-31": ["h1"]}


def test_project_tasks(new_app, server):
    app = new_app(json.dumps(plan([], kind="okr")), now=MONTH_END)
    page = app.page
    row = lambda: page.locator(".tasks .sh span").inner_text()
    tasks = lambda: app.stored()["habits"][0]["tasks"]
    assert app.earned()[1] == "0 of 1 Projects"  # without tasks, the project counts as one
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
    page.locator("#sheet [data-task]").first.click()
    assert page.locator("[name=note]").input_value() == "Half typed"
    assert row() == "1 of 2"
    assert [task.get("done") for task in tasks()] == ["2026-12-31", None]
    app.click("[data-finish]")
    assert "1 task is still open" in page.locator("#ask").inner_text()
    app.click("[data-a=yes]")
    assert "Complete" in page.locator(".st").inner_text()
    app.click("[data-finish]")
    assert app.earned()[1] == "1 of 2 Projects" and page.evaluate("[...document.querySelectorAll('.seg i')].map(x => x.className)") == ["f", ""]
    assert app.stored()["habits"][0]["finished"] == ""


def test_old_percent_reports_still_load(new_app, server):
    def state(pct):
        return json.dumps({**plan([], kind="okr"), "reports": {"2026-12-10": {"h1": {"pct": pct, "note": "Old"}}}})

    app = new_app(state(100), now="2026-12-23T12:00:00")
    app.click("[data-h=h1]")
    assert "Complete" in app.page.locator(".st").inner_text()
    app = new_app(state(60), now="2026-12-10T12:00:00")
    app.click("[data-h=h1]")
    assert "%" not in app.page.locator("#sheet").inner_text()
    app.page.fill("[name=note]", "New")
    assert app.stored()["reports"]["2026-12-10"]["h1"] == {"note": "New", "pct": 60}


def test_finance_mode(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50, pct=90))), now="2026-12-21T12:00:00")
    page = app.page
    before = app.stored()["habits"]
    assert len(app.earned()) == 3 and "$" in page.locator("#app").inner_text()
    app.view("today")
    app.click("[data-tab=settings]", "[data-pick=finance][data-v=off]")
    page.reload()
    assert app.earned() == ["0 of 1 Done Today"]
    for name in ["progress", "month", "tree"]:
        app.view(name)
        assert "$" not in page.locator("#app").inner_html(), name
    app.click("[data-h=h1]")
    assert "20 of 28" in page.locator("#sheet").inner_text()
    app.click("[data-edit=h1]")
    assert "$" not in page.locator("#sheet").inner_html()
    app.click("[type=submit]")  # saving without the amount field must not clear the amount
    assert "$" not in page.locator("#sheet").inner_html()
    app.click("[data-a=close]")
    after = app.stored()["habits"]
    assert after[0]["bonus"] == before[0]["bonus"] and after[0]["value"] == before[0]["value"]
    app.click("[data-tab=settings]", "[data-pick=finance][data-v=on]")
    assert app.total() == "$35.84 past year" and len(app.earned()) == 3


def test_first_plan(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "h2"}, {**base, "id": "w1", "cadence": "weekly"}, {**base, "id": "o1", "kind": "okr"}, {**base, "id": "x1", "spans": []}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    amounts = lambda: {h["id"]: h["bonus"]["2026-12"]["amount"] for h in app.stored()["habits"] if h.get("bonus")}
    app.click("#today [data-t=h1]")  # counts once the month is committed to
    app.click(".bell", "[id='note-plan-2026-12'] [data-a=plan]")
    app.click("[data-a=commit]")
    assert "plans" not in app.stored() and "Set a total" in page.locator("#toast").inner_text()
    app.commit(100)
    assert amounts() == {"h1": 25, "h2": 25, "w1": 25, "o1": 25}  # not inactive items
    assert app.stored()["plans"]["2026-12"] == {"amount": 100, "tolerance": 10, "items": {"h1": 2, "h2": 2, "w1": 2, "o1": 2}, "on": "2026-12-21"}
    assert page.locator("#pstate").inner_text() == "Committed Dec 21" and page.locator("[data-a=commit]").count() == 0
    assert app.earned()[-1] == "$0.90 of $100.00 Payouts"
    app.view("today")
    assert page.locator(".card.ask").count() == 0

    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    app.view("month")
    app.click("[data-pick=finance]")
    app.commit()  # without money, a plan is just the items
    assert app.stored()["finance"] is False and "amount" not in app.stored()["plans"]["2026-12"]
    app = new_app(json.dumps(plan([], spans=[])), now="2026-12-21T12:00:00")
    app.click(".bell")
    assert app.page.locator("[id^=note-plan]").count() == 0  # nothing active to plan


def test_changes_wait_for_a_commit(new_app, server):
    state = {**plan(december(20)), "plans": {"2026-12": {"amount": 60, "tolerance": 10, "items": {"h1": 2, "h2": 2}, "on": "2026-12-01"}}}
    base = {**state["habits"][0], **bonus(30, pct=90)}
    state["habits"] = [base, {**base, "id": "h2", "name": "Read"}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    foot = lambda: page.locator("#pfoot").inner_text()
    amounts = lambda: [h.get("bonus", {}).get("2026-12", {}).get("amount") for h in app.stored()["habits"]]
    earned = lambda: app.earned()[-1]
    assert earned() == "$21.51 of $60.00 Payouts"

    # a habit added during the month is active, and changes nobody's pay until it is added
    app.click(".plus")
    page.fill("[name=name]", "Stretch")
    app.click("#f [type=submit]")
    assert "does not earn yet" in page.locator("#sheet").inner_text() and amounts() == [30, 30, None]
    app.click("[data-a=addplan]")
    assert amounts() == [30, 30, None] and page.locator("#pstate").inner_text() == "Not Committed Yet"
    assert "was $30.00" in page.locator("[data-amt=h1]").inner_text() and "from $21.51 to $14.34" in foot()
    app.page.reload()  # a draft is kept
    app.view("month")
    assert "from $21.51 to $14.34" in foot()
    app.click("[data-a=discard]")
    assert "drafts" not in app.stored() and page.locator(".wait [data-stage]").count() == 1
    assert earned() == "$21.51 of $60.00 Payouts"
    app.view("month")
    app.click(".wait [data-stage]")
    app.commit()
    assert amounts() == [20, 20, 20] and earned() == "$14.34 of $60.00 Payouts"

    # taking an item out pauses it, once committed
    app.view("month")
    app.click("[data-a=items]", "#sheet [data-stage=h2]", "#sheet .foot [data-a=close]")
    assert "Paused from today: Read" in foot() and "spans" not in app.stored()["habits"][1]
    app.commit()
    assert app.stored()["habits"][1]["spans"] == [{"from": "2026-11-01", "to": "2026-12-20"}] and amounts()[0] == 30


def test_next_month_needs_its_own_commit(new_app, server):
    state = {**plan(december(20)), "plans": {"2026-12": {"amount": 60, "tolerance": 10, "items": {"h1": 4.5, "h2": 2}, "on": "2026-12-01"}}}
    base = state["habits"][0]
    state["habits"] = [{**base, "priority": 3, **bonus(40, pct=90)}, {**base, "id": "h2", "name": "Read", **bonus(20, pct=90)}, {**base, "id": "x1", "name": "Chess", "spans": []}]
    app = new_app(json.dumps(state), now="2026-12-28T12:00:00")
    page = app.page
    app.click(".bell", "[id='note-plan-2027-01'] [data-a=plan]")
    assert page.locator("[name=total]").input_value() == "60.00" and page.locator("#pstate").inner_text() == "Draft"
    pressed = lambda i: page.locator(f"[data-pri={i}][aria-pressed=true]").get_attribute("data-v")
    assert pressed("h1") == "3" and "Boosted in December" in page.locator("#plan").inner_text()  # a boost is not carried over
    app.click("[data-a=items]", "#sheet [data-stage=x1]", "#sheet [data-stage=h2]", "#sheet .foot [data-a=close]")
    app.commit(100, "2027-01")
    habits = app.stored()["habits"]
    assert habits[1]["spans"] == [{"from": "2026-11-01", "to": "2026-12-31"}] and habits[2]["spans"] == [{"from": "2027-01-01"}]
    assert habits[0]["bonus"] == {"2026-12": {"amount": 40, "pct": 90}, "2027-01": {"amount": 60, "pct": 90}}
    assert app.earned()[-1].endswith("of $60.00 Payouts")  # December stays as it was
    page.clock.set_fixed_time("2027-01-02T12:00:00")
    page.reload()
    assert app.names() == ["Walk", "Chess"] and app.earned()[-1] == "$0.00 of $100.00 Payouts"

    # a month without a commitment earns nothing, and committing later counts it all
    page.clock.set_fixed_time("2027-02-01T12:00:00")
    page.reload()
    app.click("#today [data-t=h1]")
    assert page.locator("#today .amt").count() == 0 and page.locator(".card.ask").count() == 1
    page.clock.set_fixed_time("2027-03-02T12:00:00")
    page.reload()
    app.click(".bell", "[id='note-plan-2027-02'] [data-a=plan]")
    assert "earns $2.38" in page.locator("#pfoot").inner_text()  # 60 of 100, over 25.2 days
    app.commit()
    assert app.stored()["plans"]["2027-02"]["amount"] == 100
    app.click(".month-card [data-a=payouts]")
    rows = [" ".join(x.split()) for x in page.locator(".pay li").all_inner_texts()]
    assert "February 2027 $2.38" in rows, rows


def test_older_totals_become_a_plan(new_app, server):
    state = {**plan(december(20)), "budget": {"amount": 60, "through": "2026-12"}, "tolerance": 15}
    base = {**state["habits"][0], "bonus": {"2026-11": {"amount": 25, "pct": 85}, "2026-12": {"amount": 30, "pct": 85}}}
    state["log"]["2026-11-10"] = ["h1"]
    state["habits"] = [{**base, "boost": "2026-12", "priority": 1}, {**base, "id": "h2", "name": "Read", "priority": 3}, {**base, "id": "x1", "spans": [], "bonus": {"2026-12": {"amount": 0, "pct": 85}}}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    stored = app.stored()
    assert stored["plans"] == {"2026-12": {"amount": 60, "items": {"h1": 4.5, "h2": 3}, "on": "2026-12-21"}} and "budget" not in stored and "boost" not in stored["habits"][0]
    assert app.earned()[-1] == "$22.77 of $60.00 Payouts"  # 20 of 26.35 days
    assert app.total() == "$23.75 past year"  # November keeps its amounts too
    app.view("month")
    assert app.page.locator("#pstate").inner_text() == "Committed Dec 21"
    source = json.dumps(stored).encode()
    target = new_app(now="2026-12-21T12:00:00")
    target.import_file(source)
    target.click("[data-a=yes]")
    assert target.stored() == stored


def test_done_by_week(new_app, server):
    state = plan(["2026-12-14", "2026-12-15", "2026-12-21"], **bonus(50, pct=90))
    state["habits"].append({**state["habits"][0], "id": "o1", "kind": "okr", "bonus": {}})
    state["log"]["2026-12-15"].append("o1")  # worked on, not done
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    app.view("progress")
    total, week = app.page.locator("#app .total"), app.page.locator("#app [data-week]")
    assert total.inner_text() == "3 done past year"
    assert [week.nth(n).get_attribute("title") for n in [51, 52]] == ["Dec 13 to Dec 19: 2 done", "Dec 20 to Dec 26: 1 done"]
    app.click("#app [data-v=earned]")
    app.page.reload()
    app.view("progress")
    assert total.inner_text() == "$5.38 past year"
    app.click("[data-a=alltime]", "#sheet [data-v=done]")
    assert app.page.locator("#sheet .total").inner_text() == "3 done all time"
    app.click("#sheet [data-v=earned]", "#sheet [data-a=close]", "[data-tab=settings]", "[data-pick=finance][data-v=off]")
    app.view("progress")
    app.page.mouse.move(0, 0)
    app.page.wait_for_timeout(50)
    assert total.inner_text() == "3 done past year" and app.page.locator("#app [data-pick=line]").count() == 0


def test_notifications(new_app, server):
    app = new_app(json.dumps(plan(december(20), **bonus(50, pct=90))), now="2026-12-21T12:00:00")
    ids = lambda: [x.get_attribute("id")[5:] for x in app.page.locator(".note").all()]
    app.click(".bell")
    assert ids() == ["plan-2026-12", "backup", "tabs", "weekday", "payouts", "name"]
    app.click("[id^=note-plan] [data-later]", "#note-backup [data-later]", "#note-tabs .btn:not(.p)", "#note-weekday .btn:not(.p)")
    assert ids() == ["payouts", "name"]
    app.click("#note-payouts [data-a=payouts]")  # opening it settles it too
    assert app.page.locator("#sheet h2").inner_text() == "Payouts"
    app.click("[data-a=close]", ".bell", "#note-name .btn:not(.p)")
    assert app.page.locator("#sheet").is_hidden() and app.page.locator(".bell").is_hidden()
    app.page.reload()
    assert app.page.locator(".bell").is_hidden()
    app.page.clock.set_fixed_time("2026-12-28T12:00:00")  # Not Now lasts a week
    app.page.reload()
    app.click(".bell")
    assert ids() == ["plan-2026-12", "backup"]
    app.commit()
    app.click(".bell", "[id='note-plan-2027-01'] [data-later]")
    app.download("#note-backup [data-a=export]")
    assert app.page.locator(".bell").is_hidden()
    app.page.clock.set_fixed_time("2027-01-27T12:00:00")
    app.page.reload()
    app.click(".bell")
    assert "Your last backup was Dec 28." in app.page.locator("#note-backup").inner_text()

    app = new_app(now="2026-12-21T12:00:00")
    assert app.page.locator(".bell").is_hidden()  # nothing to say to someone new


def test_payouts(new_app, server):
    app = new_app(json.dumps(plan(december(31), **bonus(50, pct=90))), now="2027-01-05T12:00:00")
    rows = lambda: [" ".join(x.split()) for x in app.page.locator(".pay li").all_inner_texts()]
    app.click(".bell")
    assert "$50.00 earned" in app.page.locator("#note-pay-2026-12").inner_text()
    app.click("[data-paid='2026-12']")
    assert app.stored()["paid"] == {"2026-12": {"amount": 50, "on": "2027-01-05"}} and app.page.locator("#note-pay-2026-12").count() == 0
    app.click("[data-a=close]", ".month-card [data-a=payouts]")
    assert rows() == ["January 2027 So far $0.00", "December 2026 Paid Jan 5 $50.00"]
    app.click("[data-paid='2026-12']")  # tap again to undo
    assert app.stored()["paid"] == {} and rows()[1] == "December 2026 $50.00"
    assert "$50.00 to pay" in app.page.locator("#sheet .tip").inner_text()

    # a month that earns more after it was paid owes only the difference
    app = new_app(json.dumps({**plan(december(20), **bonus(50, pct=90)), "paid": {"2026-12": {"amount": 30, "on": "2027-01-01"}}}), now="2027-01-05T12:00:00")
    app.click(".month-card [data-a=payouts]")
    assert rows()[1] == "December 2026 $5.84 to pay $35.84"
    app.click("[data-paid='2026-12']")
    assert app.stored()["paid"]["2026-12"]["amount"] == 35.84


def test_by_weekday(new_app, server):
    # every day from Tuesday, December 1 to Sunday, December 20, except two Saturdays
    app = new_app(json.dumps(plan([d for d in december(20) if d not in ("2026-12-12", "2026-12-19")])), now="2026-12-21T12:00:00")
    app.click("[data-a=weekday]")
    rows = [" ".join(x.split()) for x in app.page.locator(".wd li").all_inner_texts()]
    assert rows == ["Sun 3 of 3", "Mon 2 of 2", "Tue 3 of 3", "Wed 3 of 3", "Thu 3 of 3", "Fri 3 of 3", "Sat 1 of 3"]  # today is left out
    assert "You miss Saturday most." in app.page.locator("#sheet").inner_text()
    app = new_app(json.dumps(plan(december(20))), now="2026-12-21T12:00:00")
    app.click("[data-a=weekday]")
    assert "No single day stands out." in app.page.locator("#sheet").inner_text()


def test_plan_name(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-21T12:00:00")
    app.view("tree")
    names = lambda: [app.page.locator("h1").inner_text(), app.page.locator("[data-root] .gn").inner_text(), app.page.title(), app.page.locator("meta[name=apple-mobile-web-app-title]").get_attribute("content")]
    assert names() == ["Habit Tree"] * 4
    app.click("[data-tab=settings]")
    app.page.fill("[name=plan]", "  My <Wellness> Plan ")
    app.click("[data-pick=finance][data-v=off]")  # the tap that ends the typing also lands
    app.view("tree")
    assert names() == ["My <Wellness> Plan"] * 4 and app.stored()["finance"] is False
    app.page.reload()
    assert names() == ["My <Wellness> Plan"] * 4
    app.click("[data-tab=settings]")
    app.page.fill("[name=plan]", "")
    app.view("tree")
    assert names() == ["Habit Tree"] * 4


def test_tolerance(new_app, server):
    state = plan(december(20))
    base = {**state["habits"][0]}
    state["habits"] = [{**base, "bonus": {"2026-11": {"amount": 50, "pct": 90}}}, {**base, "id": "h2", "bonus": {"2026-11": {"amount": 30, "days": 20}}},
                       {**base, "id": "h3", "bonus": {"2026-11": {"amount": 30, "pct": 60}}}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    app.view("month")
    assert app.page.locator("[data-pick=tolerance][aria-pressed=true]").inner_text() == "10%"
    app.click("[data-pick=tolerance][data-v='20']")
    assert "2026-12" not in app.stored()["habits"][0]["bonus"]
    app.commit()
    stored = app.stored()
    assert stored["plans"]["2026-12"]["tolerance"] == 20 and stored["plans"]["2026-12"]["amount"] == 110
    goals = [{k: v for k, v in habit["bonus"]["2026-12"].items() if k != "amount"} for habit in stored["habits"]]
    assert goals == [{"pct": 80}, {"days": 20}, {"pct": 60}]  # the others have their own goal
    app.click("[data-h=h1]")
    assert "20 of 25" in app.page.locator("#sheet").inner_text()  # 80% of 31 days


def test_activity_has_four_levels(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] = [{**base, "id": f"h{n}"} for n in range(6)]
    state["log"] = {f"2026-12-{n + 10}": [f"h{i}" for i in range(n)] for n in range(1, 7)}
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    app.view("progress")
    shades = [app.page.locator(f".hm [data-day='2026-12-{n + 10}']").evaluate("x => getComputedStyle(x).backgroundColor") for n in range(7)]
    assert [shades.index(shade) for shade in shades] == [0, 1, 1, 3, 3, 5, 5]


def test_priority_splits_the_total(new_app, server):
    state = plan([], **bonus(50, days=20))
    base = {**state["habits"][0], "bonus": {}}
    state["habits"] += [{**base, "id": "h2"}, {**base, "id": "h3"}, {**base, "id": "late", "spans": [{"from": "2026-12-28"}]}, {**base, "id": "x1", "spans": [], **bonus(70, pct=90)}]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    app.view("month")
    assert app.page.locator("[name=total]").input_value() == "50.00"  # an inactive item's old amount is left out
    amounts = lambda m="2026-12": {h["id"]: h["bonus"][m]["amount"] for h in app.stored()["habits"] if h.get("bonus", {}).get(m) and h["id"] != "x1"}
    app.view("month")
    app.page.fill("[name=total]", "100")
    app.click("[data-pri=h2][data-v='3']", "[data-pri=h3][data-v='1']")
    assert app.page.locator("[data-amt=h2]").inner_text() == "$37.50\n~$1.34 per day"  # 3 of 8 parts, over 27.9 days
    assert amounts() == {"h1": 50}  # nothing changes before the commit
    app.click(".info summary")
    text = app.page.locator("#info").inner_text()
    assert "$100.00 × 2 ÷ 8 parts = $25.00" in text and "$25.00 ÷ 20 = $1.25 per day" in text  # this habit has its own goal
    app.click("[data-pri=h1][data-v='3']")
    assert "$100.00 × 3 ÷ 9 parts = $33.33" in app.page.locator("#info").inner_text()  # stays open and follows the choices
    app.click("[data-pri=h1][data-v='2']")
    app.commit()
    assert amounts() == {"h1": 25, "h2": 37.5, "h3": 12.5, "late": 25}
    assert app.stored()["habits"][0]["bonus"]["2026-12"]["days"] == 20  # a habit's own goal stays
    assert app.earned()[-1] == "$0.00 of $100.00 Payouts"
    app.click(".tree [data-h=h2]", "[data-pause=h2]", "[data-a=close]")
    assert amounts() == {"h1": 25, "h2": 37.5, "h3": 12.5, "late": 25}  # a committed month does not move by itself
    app.view("month")
    assert app.page.locator("#pstate").inner_text() == "Not Committed Yet"
    app.commit()
    assert amounts() == {"h1": 40, "h2": 37.5, "h3": 20, "late": 40} and "h2" not in app.stored()["plans"]["2026-12"]["items"]
    assert app.earned()[-1] == "$0.00 of $100.00 Payouts"


def test_priority_boost(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": f"h{n}", "name": f"Item {n}", "order": n} for n in (2, 3, 4)]
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    pressed = lambda i: page.locator(f"[data-pri={i}][aria-pressed=true]").get_attribute("data-v")
    app.view("month")
    page.fill("[name=total]", "100")
    app.click("[data-pri=h1][data-v='4.5']", ".info summary")
    assert "Walk, boosted" in page.locator("#info").inner_text() and "× 4.5 ÷ 10.5 parts = $42.86" in page.locator("#info").inner_text()
    app.click("[data-pri=h2][data-v='4.5']", "[data-pri=h3][data-v='4.5']")
    assert "Up to 2 items" in page.locator("#toast").inner_text() and pressed("h3") == "2"  # the limit
    app.click("[data-pri=h2][data-v='4.5']")
    assert pressed("h2") == "2"  # a second tap takes the boost off
    app.click("[data-pri=h2][data-v='1']", "[data-pri=h3][data-v='4.5']")
    app.commit()
    habits = lambda: app.stored()["habits"]
    assert app.stored()["plans"]["2026-12"]["items"] == {"h1": 4.5, "h2": 1, "h3": 4.5, "h4": 2} and [h.get("priority", 2) for h in habits()] == [2, 1, 2, 2]
    assert round(sum(h["bonus"]["2026-12"]["amount"] for h in habits()), 2) == 100 and habits()[0]["bonus"]["2026-12"]["amount"] == 37.5
    app.click("#today .kid[data-h=h1]")
    assert "Boosted" in page.locator("#sheet").inner_text()


def test_notes_save_and_stay_in_view(new_app, server):
    reports = {f"2026-12-{n:02d}": {"h1": {"note": f"Note {n}"}} for n in range(1, 7)}
    app = new_app(json.dumps({**plan(december(3)), "reports": reports}), now="2026-12-23T12:00:00")
    app.click("#today .kid[data-h=h1]")
    app.page.fill("[name=note]", "  Long walk ")
    assert app.stored()["reports"]["2026-12-23"] == {"h1": {"note": "Long walk"}} and app.page.locator("#saved").inner_text() == "Saved"
    assert app.page.locator(".log p:visible").all_inner_texts() == ["Note 6", "Note 5", "Note 4"]
    app.click(".notes summary")
    assert app.page.locator(".log p:visible").count() == 6
    app.page.fill("[name=note]", "")
    assert "2026-12-23" not in app.stored()["reports"]


def test_tabs(new_app, server):
    app = new_app(json.dumps(sample_state()))
    page = app.page
    box = lambda item: page.locator(item).bounding_box()
    assert box(".tabs")["y"] + box(".tabs")["height"] == 812  # along the bottom of a phone
    app.view("month")
    page.evaluate("window.scrollTo(0, 1e6)")
    assert box(".plus")["y"] < 56  # the top stays in reach
    app.view("progress")
    app.click(f".hm [data-day='{day(-1)}']")  # a day opens where it can be checked
    assert page.locator("[data-tab=today][aria-current]").count() == 1 and page.locator(".top-card").count() == 1
    app.click("[data-v=tree]")
    page.reload()
    assert page.locator(".tree").count() == 1 and page.locator("#today").count() == 0  # the choice is kept
    page.set_viewport_size({"width": 1200, "height": 812})
    page.wait_for_selector("#today")
    assert page.locator(".tree").count() == 1 and page.locator("#today").count() == 1  # room for both
    assert box(".tabs")["y"] < 56


def test_add_a_project_with_tasks(new_app, server):
    app = new_app(json.dumps(plan([])), now="2026-12-21T12:00:00")
    app.click(".plus", "[data-pick=type][data-v=okr]")
    assert app.page.locator("[name=cadence]").is_hidden()
    app.page.fill("[name=name]", "Paint Room")
    app.page.fill("[name=tasks]", "Buy paint\n\n  First coat ")
    app.page.select_option("[name=groupId]", "new")
    app.page.fill("[name=group]", "Home")
    app.click("#f [type=submit]")
    item, group = app.stored()["habits"][1], app.stored()["groups"][1]
    assert [t["name"] for t in item["tasks"]] == ["Buy paint", "First coat"] and item["kind"] == "okr"
    assert group["name"] == "Home" and item["groupId"] == group["id"]


def test_payouts_add_up_in_cents(new_app, server):
    # 13 habits sharing 100: what each day shows as paid must add up to the month, with no hidden fractions
    state = plan([])
    state["habits"] = [{**state["habits"][0], "id": f"h{n}", "priority": n % 3 + 1} for n in range(13)]
    state["log"] = {d: [f"h{n}" for n in range(13)] for d in december(31)}
    state["budget"] = {"amount": 100, "through": "2026-12"}
    app = new_app(json.dumps(state), now=MONTH_END)
    total = 0
    for d in december(31):
        app.view("progress")
        app.page.evaluate("d => document.querySelector(`.hm [data-day='${d}']`).click()", d)
        paid = sum(round(float(x[1:]) * 100) for x in app.page.locator("#today .amt").all_inner_texts())
        bar = app.page.locator(".top-card .mh").nth(1).inner_text()
        assert bar.startswith(f"${paid / 100:.2f}"), (d, paid, bar)
        total += paid
    assert total == 10000


def test_small_payouts_are_even(new_app, server):
    app = new_app(json.dumps(plan(december(31), **bonus(1, pct=90))), now=MONTH_END)
    paid = []
    for d in december(31):
        app.view("progress")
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
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    page = app.page
    amounts = lambda: {h["id"]: h["bonus"]["2026-12"]["amount"] for h in app.stored()["habits"] if h.get("bonus")}
    month = lambda: app.earned()[-1]
    app.view("month")
    page.fill("[name=total]", "40")
    app.click("[data-pri=o1][data-v='3']", "[data-pri=h1][data-v='3']")
    assert page.locator("[data-amt=o1]").inner_text() == "$15.00\n$5.00 per task" and page.locator("[data-amt=o2]").inner_text() == "$10.00\nwhen complete"
    app.commit()
    assert amounts() == {"h1": 15, "o1": 15, "o2": 10}  # a project finished earlier takes no part
    app.view("tree")

    # tasks are nodes below the project; the one finished last month is only in the panel
    assert page.locator(".tree [data-task]").count() == 3
    app.click(".tree [data-task=t1]")
    assert page.locator(".tree [data-h=o1] .v").first.inner_text() == "$5.00" and month() == "$5.00 of $40.00 Payouts"
    assert app.total() == "$5.00 past year"  # counted although nothing was checked off that day
    app.view("list")
    assert page.locator("#today .tk .amt").all_inner_texts() == ["$5.00"] * 3
    app.click("#today [data-task=t2]", "#today [data-task=t3]")
    assert month() == "$15.00 of $40.00 Payouts"
    app.click(".tree [data-h=o2]", "[data-finish=o2]")
    assert month() == "$25.00 of $40.00 Payouts"

    # nothing left to do, so the next month goes to the habit alone
    page.clock.set_fixed_time("2027-01-05T12:00:00")
    page.reload()
    app.commit()
    assert app.stored()["plans"]["2027-01"]["items"] == {"h1": 3} and app.stored()["habits"][0]["bonus"]["2027-01"]["amount"] == 40
    app.click(".month-card [data-a=payouts]")
    assert "December 2026" in page.locator(".pay").inner_text() and "$25.00 to pay" in page.locator("#sheet .tip").inner_text()


def test_unpaid_months_stay(new_app, server):
    state = plan(["2026-10-05", "2026-11-05", "2026-12-05"], created="2026-10-01", bonus={"2026-10": {"amount": 20, "days": 20}})
    app = new_app(json.dumps(state), now="2027-01-05T12:00:00")
    note = app.page.locator("[id^=note-pay-]")
    app.click(".bell")
    assert "Pay Yourself for 3 Months" in note.inner_text() and "$3.00 earned" in note.inner_text()
    app.click("[id^=note-pay-] [data-a=payouts]", "[data-paid='2026-12']", "[data-paid='2026-11']", "[data-a=close]", ".bell")
    assert "Pay Yourself for October" in note.inner_text()  # an older month is not forgotten


def test_today_amounts(new_app, server):
    state = plan(december(20), **bonus(50, pct=90))
    state["habits"].append({**state["habits"][0], "id": "w1", "name": "Movie", "cadence": "weekly", "bonus": {"2026-12": {"amount": 20, "days": 4}}})
    app = new_app(json.dumps(state), now="2026-12-21T12:00:00")
    amount = app.page.locator("#today .amt")
    assert amount.all_inner_texts() == ["$1.79", "$5.00"]
    app.click("#today [data-t=h1]", "#today [data-t=w1]")
    assert amount.all_inner_texts() == ["$1.79", "$5.00"]
    app.click("[data-tab=settings]", "[data-pick=finance][data-v=off]")
    assert amount.count() == 0


def test_today_list(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "w1", "name": "Movie", "cadence": "weekly"}, {**base, "id": "m1", "name": "Budget", "cadence": "monthly"},
                        {**base, "id": "o1", "name": "Book", "kind": "okr", "due": "2026-12-26"}, {**base, "id": "x1", "name": "Later", "spans": []}]
    app = new_app(json.dumps(state), now="2026-12-24T12:00:00")
    rows = lambda: [" ".join(x.split()) for x in app.page.locator("#today li").all_inner_texts()]
    heads = lambda: [" ".join(x.split()) for x in app.page.locator("#today .part .sh").all_inner_texts()]
    assert rows() == ["Walk", "Movie 2 days left", "Budget 7 days left", "Book 2 days left"]
    assert heads() == ["Daily", "Weekly and Monthly 1 due soon", "Projects 1 due soon"]
    app.view("month")
    app.page.fill("[name=total]", "40")
    assert app.page.locator("[data-amt=m1]").inner_text() == "$10.00\n$10.00 per month"  # never more than its amount
    app.view("list")
    app.click("#today [data-t=w1]")
    assert rows()[1] == "Movie Done on this day" and heads()[1] == "Weekly and Monthly"  # still there, so it can be undone
    app.view("tree")
    assert app.page.locator(".tree [data-t=w1]").get_attribute("aria-pressed") == "true"
    app = new_app(json.dumps(plan([], spans=[{"from": "2026-12-20"}])), now="2026-12-20T12:00:00")
    app.click("[data-go='-1']")
    assert "Nothing was active on this day" in app.page.locator("#today").inner_text()


def test_filter_and_theme(new_app, server):
    state = plan([])
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "o1", "name": "Book", "kind": "okr", "due": "2026-12-26"}, {**base, "id": "x1", "name": "Later", "spans": []}]
    app = new_app(json.dumps(state), now="2026-12-24T12:00:00")
    page = app.page
    theme = lambda: page.evaluate("[document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]")
    app.click(".tc [data-v=soon]")
    # the page ends where the tree ends, with no blank space left from the longer one
    assert page.evaluate("document.querySelector('#app').getBoundingClientRect().bottom - document.querySelector('.tc').getBoundingClientRect().bottom") <= 12
    assert app.names() == ["Book"]
    app.click("[data-v=active]")
    assert "Later" not in app.names() and len(app.names()) == 2
    app.click("[data-v=all]")
    assert "Later" in app.names()
    app.click("[data-a=theme]")
    assert theme() == ["dark", "rgb(17, 20, 24)"]
    page.reload()
    assert theme()[0] == "dark"
    assert "theme" not in json.dumps(app.stored())
    app.click("[data-a=theme]")  # back to the device's own look, so it follows the device again
    page.reload()
    assert theme() == [None, "rgb(246, 247, 249)"]


def test_top_card(new_app, server):
    state = plan(december(3), **bonus(50, pct=90))
    base = state["habits"][0]
    state["habits"] += [{**base, "id": "w1", "name": "Movie", "cadence": "weekly", "bonus": {}}, {**base, "id": "o1", "name": "Book", "kind": "okr", "bonus": {}}]
    app = new_app(json.dumps(state), now="2026-12-23T12:00:00")
    height = lambda: app.page.locator(".top-card").bounding_box()["height"]
    today = height()
    assert app.earned() == ["0 of 1 Done Today", "$0.00 of $1.79 Earned Today", "0 of 5 Weekly and Monthly", "0 of 1 Projects", "$5.38 of $50.00 Payouts"]
    app.click(".month-card [data-a=month]", "#today [data-t=w1]", "#today [data-t=o1]")
    assert app.earned()[0] == "0 of 1 Done Today" and app.earned()[2] == "1 of 5 Weekly and Monthly"
    assert app.stored()["log"]["2026-12-23"] == ["w1", "o1"]
    app.view("today")
    for step in ["[data-go='-1']", "[data-a=unlock]", "[data-a=lock]", "[data-a=today]"]:
        app.click(step)
        assert height() == today, step


def test_due_soon(new_app, server):
    def side(now, days=(), **fields):
        app = new_app(json.dumps(plan(days, **fields)), now=f"{now}T12:00:00")
        app.view("progress")
        return app.page.locator("[data-a=month], [data-a=projects]").inner_text()

    assert side("2026-12-23", cadence="weekly") == "Weekly and Monthly"  # Wednesday
    assert side("2026-12-24", cadence="weekly") == "Weekly and Monthly · 1 due soon"
    assert side("2026-12-24", ["2026-12-21"], cadence="weekly") == "Weekly and Monthly"
    assert side("2026-12-25", cadence="monthly") == "Weekly and Monthly"
    assert side("2026-12-26", cadence="monthly") == "Weekly and Monthly · 1 due soon"
    assert side("2026-12-23", kind="okr", due="2026-12-30") == "Projects · 1 due soon"
    assert side("2026-12-23", kind="okr") == "Projects"


def test_midnight_moves_to_the_new_day(new_app, server):
    app = new_app(json.dumps(plan(december(3))), ticking="2026-12-23T23:58:00")
    app.page.clock.run_for(3 * 60 * 1000)
    assert "December 24, 2026" in app.page.locator(".day .d").inner_text()
    app.click("[data-t=h1]")
    assert app.stored()["log"]["2026-12-24"] == ["h1"]
    app.click("[data-go='-1']")  # a past day stays put
    app.page.clock.run_for(24 * 60 * 60 * 1000)
    assert "December 23, 2026" in app.page.locator(".day .d").inner_text()


def test_midnight_keeps_an_unsaved_note(new_app, server):
    app = new_app(json.dumps(plan(december(3))), ticking="2026-12-23T23:58:00")
    app.click("[data-h=h1]")
    app.page.fill("[name=note]", "Long walk")
    app.page.clock.run_for(3 * 60 * 1000)
    assert app.page.locator("[name=note]").input_value() == "Long walk"
    assert app.stored()["reports"] == {"2026-12-23": {"h1": {"note": "Long walk"}}}


def test_win(new_app, server):
    app = new_app(json.dumps(plan(december(26), **bonus(50, pct=90))), now="2026-12-28T12:00:00")
    cheer = app.page.locator(".cheer")
    app.click("[data-t=h1]")
    text = " ".join(cheer.inner_text().split())
    assert text == "Today Complete 1 day streak Your daily habit is done. Best streak 26 days Full days in December 27 Done all time 27 Earned in December $48.39 See Progress Keep Going", text
    assert app.page.locator(".mt.win").count() == 2 and app.page.locator(".mt.full").count() == 2
    app.page.wait_for_timeout(700)  # let the check finish its animation
    gaps = app.page.evaluate("""[...document.querySelectorAll('.mt.full .mh')].map(m => {
        const p = document.createElement('i'); p.style.display = 'inline-block'; m.querySelector('span').append(p);
        const gap = m.querySelector('svg').getBoundingClientRect().bottom - p.getBoundingClientRect().bottom; p.remove(); return Math.abs(gap); })""")
    assert len(gaps) == 2 and max(gaps) < 0.5, gaps  # the check sits on the text's baseline
    app.click(".cheer [data-a=no]", "[data-t=h1]")
    assert app.page.locator(".mt.full").count() == 0
    app.click("[data-t=h1]")
    assert app.page.locator(".mt.full").count() == 2 and cheer.is_hidden()  # once a day, even after unchecking or reloading
    app.click("[data-t=h1]")
    app.page.reload()
    app.click("[data-t=h1]")
    assert app.page.locator("dialog[open]").count() == 0
    app.page.clock.set_fixed_time("2026-12-29T12:00:00")
    app.page.reload()
    app.click("[data-t=h1]")
    text = cheer.inner_text()  # a new day, which also reaches the month's amount
    assert "Full Amount Earned" in text and "Your daily habit is done." in text
    app = new_app(json.dumps(plan(december(27), **bonus(50, pct=90))), now="2026-12-28T12:00:00")
    app.click("[data-t=h1]")
    text = app.page.locator(".cheer").inner_text()
    assert "Full Amount Earned" in text and "all $50.00 for December" in text and "Your daily habit is done." in text  # one popover for both
    app.page.mouse.click(5, 5)  # a tap outside closes it
    assert app.page.locator("dialog[open]").count() == 0
    app.click("[data-a=manage]", "[data-a=close]")
    assert app.page.locator(".mt.full").count() == 2
    app.view("progress")
    assert app.page.locator(".mt.full").count() == 1


def test_start_date(new_app, server):
    app = new_app(json.dumps(plan([], spans=[{"from": "2026-12-01"}])), now="2026-12-23T12:00:00")

    def move(date):
        app.click("[data-h=h1]", "[data-edit=h1]")
        app.click(".opts summary")
        app.page.fill("[name=from]", date)
        app.click("[type=submit]", "[data-a=close]")
        return app.stored()["habits"][0]

    assert move("2027-01-01")["spans"] == [{"from": "2027-01-01"}]
    app.view("tree")
    assert app.page.locator(".tree .hn").count() == 0  # not active until it starts
    app.click(".tc [data-v=all]")
    assert app.page.locator(".tree [data-t=h1]").count() == 0
    habit = move("2026-10-15")
    assert habit["spans"] == [{"from": "2026-10-15"}] and habit["created"] == "2026-10-15"
    assert app.page.locator(".tree [data-t=h1]").count() == 1


def test_calendar(new_app, server):
    app = new_app(json.dumps(plan(december(3))), now="2026-12-23T12:00:00")
    app.click("[data-a=calendar]")
    assert app.page.locator(".cal [data-day='2026-12-24']").is_disabled()
    assert app.page.locator("[data-month='1']").is_disabled()
    looks = app.page.evaluate("[...document.querySelectorAll('.cal button')].map(b => { const c = getComputedStyle(b); return c.color + c.fontWeight + c.fontSize + c.opacity; })")
    assert len(looks) == 31 and len(set(looks)) == 1
    app.click("[data-month='-1']", ".cal [data-day='2026-11-15']")
    assert "November 15, 2026" in app.page.locator(".day .d").inner_text()
    assert app.page.locator("#sheet").is_hidden()


def test_monthly_bar_counts_each_week_once(new_app, server):
    def kept(now, days=(), **fields):
        app = new_app(json.dumps(plan(days, **{"cadence": "weekly", **fields})), now=f"{now}T12:00:00")
        return app, app.earned()[1].split(" of ")[0] + "/" + app.earned()[1].split()[2]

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
    app = new_app(json.dumps(plan([], cadence="weekly", **bonus(20, days=5))), now="2027-01-01T12:00:00")
    count = lambda: app.earned()[2]
    assert count().startswith("0 of 4")
    app.click("[data-t=h1]")  # this week is mostly December
    assert "Counts toward December" in app.page.locator("#toast").inner_text()
    assert count().startswith("0 of 4") and app.earned()[3] == "$0.00 of $20.00 Payouts"
    app.click("[data-go='-1']")  # December 31 shows how December ended
    assert count().startswith("1 of 5") and app.earned()[3] == "$4.00 of $20.00 Payouts"
    app.click("[data-go='-1']")  # December 30 stays as it was
    assert count().startswith("0 of 5")
    assert app.total() == "$4.00 past year"


def test_daily_bar_is_segmented(new_app, server):
    def segments(count):
        state = plan([])
        base = state["habits"][0]
        state["habits"] = [{**base, "id": f"h{n}", "order": n} for n in range(count)] + [{**base, "id": "w1", "cadence": "weekly"}]
        app = new_app(json.dumps(state), now="2026-12-23T12:00:00")
        return app, lambda: (app.page.locator(".day + .mt .seg i").count(), app.page.locator(".day + .mt .seg .f").count())

    app, now = segments(6)
    assert now() == (6, 0)
    app.click("[data-t=h4]", "[data-t=h1]", "[data-t=w1]")  # weekly habits have no segment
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
    app.page.wait_for_timeout(400)  # let the sheet finish sliding in
    seen = set()
    for _ in range(7):  # August has six rows of days, February has four
        box = app.page.locator("#sheet").bounding_box()
        seen.add((box["y"], box["height"], app.page.locator("[data-month='-1']").bounding_box()["y"]))
        app.click("[data-month='-1']")
    assert len(seen) == 1, seen


def test_sheets_stay_clear_of_the_keyboard(new_app, server):
    app = new_app(json.dumps(sample_state()))
    page, sheet = app.page, app.page.locator("#sheet")
    box = lambda item: page.locator(item).last.bounding_box()
    for opener in ["[data-a=calendar]", "[data-a=manage]", ".plus", "[data-h=h1]"]:
        app.click(opener)
        page.wait_for_timeout(300)
        assert sheet.bounding_box()["y"] == 0, opener
        page.keyboard.press("Escape")
    app.click("[data-h=h1]", "[data-edit=h1]", ".opts summary")
    # a keyboard shrinks the visual viewport and leaves the page's own size alone
    page.locator("#f textarea, #f input").last.focus()
    page.evaluate("Object.defineProperty(visualViewport, 'height', { value: 420, configurable: true }); visualViewport.dispatchEvent(new Event('resize'))")
    page.wait_for_timeout(300)
    assert sheet.bounding_box()["y"] + sheet.bounding_box()["height"] <= 420
    field = page.evaluate("(r => [r.top, r.bottom])(document.activeElement.getBoundingClientRect())")
    assert field[0] >= 0 and field[1] <= 420, field
    page.evaluate("document.getElementById('sheet').scrollTo(0, 1e6)")
    save = box("#f [type=submit]")
    assert save["y"] + save["height"] <= 420, save


def test_locked_day_explains_itself(new_app, server):
    app = new_app(json.dumps(plan(december(3))), now="2026-12-23T12:00:00")
    app.click("[data-go='-1']")
    app.view("tree")
    app.page.locator(".tree [data-t=h1]").click(force=True)
    assert "2026-12-22" not in app.stored()["log"]
    app.click("#toast [data-a=unlock]", "[data-t=h1]")
    assert app.stored()["log"]["2026-12-22"] == ["h1"]


def test_reorder(new_app, server):
    state = sample_state()
    state["groups"].append({"id": "g2", "name": "Mind", "order": 1, "archived": False})
    state["habits"].insert(1, {**state["habits"][0], "id": "h3", "name": "Old", "archived": True, "order": 1})
    state["habits"][2]["order"] = 1  # duplicate order numbers are repaired
    app = new_app(json.dumps(state))
    total = app.total()
    app.click("[data-a=manage]", "[data-a=reorder]")
    assert app.page.locator("[data-id=h1][data-move='-1']").is_disabled()
    app.click("[data-id=h1][data-move='1']", "[data-id=g2][data-move='-1']")
    assert app.page.locator("[data-id=h1][data-move='1']").is_disabled()
    app.click("[data-a=close]")
    assert app.names() == ["Read", "Walk"] and app.total() == total
    app.view("tree")
    assert app.page.locator(".gn").all_inner_texts()[1:] == ["Mind", "Health"]
    assert sorted(h["order"] for h in app.stored()["habits"]) == [0, 1, 2]


def test_past_day_shows_progress_as_of_that_day(new_app, server):
    tasks = [{"id": f"t{n}", "name": f"Task {n}", "from": "2026-12-20"} for n in range(3)]
    app = new_app(json.dumps(plan([], kind="okr", tasks=tasks)), now="2026-12-23T12:00:00")
    app.view("tree")
    value = lambda: app.page.locator(".tree [data-h=h1] .v").first.inner_text()

    def report(task, note):
        app.click("[data-h=h1]", f"#sheet [data-task={task}]")
        app.page.fill("[name=note]", note)
        app.click("[data-a=close]")

    app.click("[data-go='-1']")
    app.click("[data-h=h1]")
    app.page.wait_for_timeout(400)  # let the sheet finish sliding in
    app.page.click("#sheet [data-task=t0]", force=True)  # marked as disabled, but a tap explains why
    assert "locked" in app.page.locator("#toast").inner_text() and value() == "0 of 3"
    app.click("[data-a=close]", "[data-a=unlock]")
    report("t0", "First draft")
    app.click("[data-a=today]")
    assert value() == "1 of 3"
    report("t1", "Second draft")
    app.click("[data-h=h1]", "[data-untask=t2]", "[data-a=yes]", "[data-a=close]")
    assert value() == "2 of 2"
    app.click("[data-go='-1']")
    assert value() == "1 of 3"  # the removed task is still there on earlier days
    app.click("[data-h=h1]")
    assert app.page.locator("[name=note]").input_value() == "First draft" and app.page.locator(".log p").count() == 0  # nothing from later days
    app.click("[data-a=close]", "[data-go='-1']")
    assert value() == "0 of 3"


def test_projects_follow_the_tree(new_app, server):
    state = plan([])
    base = {**state["habits"][0], "spans": [{"from": "2026-12-01"}]}
    state["groups"].append({**state["groups"][0], "id": "g2", "name": "Second", "order": 1})
    first = state["groups"][0]["id"]
    items = [("a", "g2", {"cadence": "weekly"}), ("b", first, {"kind": "okr", "due": "2026-12-24"}), ("c", first, {"cadence": "monthly"}), ("d", first, {"cadence": "weekly"})]
    state["habits"] += [{**base, "id": i, "name": i, "groupId": g, "order": n + 1, **more} for n, (i, g, more) in enumerate(items)]
    app = new_app(json.dumps(state), now="2026-12-23T12:00:00")
    ids = lambda box: app.page.evaluate("s => [...document.querySelectorAll(s + ' .mk[data-t]')].map(b => b.dataset.t).filter(t => t !== 'h1')", box)
    app.click("[data-t=d]")
    assert ids("#today") == ["d", "c", "a", "b"]
    app.view("tree")
    assert ids(".tree") == ["d", "c", "b", "a"]
    app.view("progress")
    # one segment per week, month, or task, filled from the left whichever item was done
    fills = lambda row: app.page.evaluate("n => [...document.querySelectorAll('.mt')[n].querySelectorAll('.seg i')].map(x => x.className)", row)
    assert fills(0) == ["f"] + [""] * 10
    assert fills(1) == [""]


def test_tree_groups_and_order(new_app, server):
    state = plan([])
    base = state["habits"][0]
    group = state["groups"][0]
    state["groups"] += [{**group, "id": "g2", "name": "Mind", "order": 1}, {**group, "id": "g3", "name": "Strength", "order": 0, "parent": "g1"}, {**group, "id": "g4", "name": "Deep", "order": 0, "parent": "g3"}]
    tasks = [{"id": "t1", "name": "Step", "from": "2026-12-01"}]
    state["habits"] += [{**base, "id": "x1", "name": "Later", "spans": []}, {**base, "id": "o1", "name": "Book", "kind": "okr", "tasks": tasks}, {**base, "id": "w1", "name": "Call", "cadence": "weekly"},
                        {**base, "id": "s1", "name": "Lift", "groupId": "g3"}, {**base, "id": "s2", "name": "Race", "groupId": "g3", "kind": "okr", "tasks": tasks}]
    app = new_app(json.dumps(state), now="2026-12-23T12:00:00")
    page = app.page
    groups = lambda: page.locator(".gn").all_inner_texts()[1:]
    app.click(".tc [data-v=all]")
    assert groups() == ["Health", "Strength", "Deep", "Mind"]  # a group two levels down would break the limit, so it stands alone
    assert [" ".join(n.split()) for n in app.names()] == ["Walk", "Call Weekly", "Book", "Step", "Later", "Lift", "Race"]
    lefts = page.evaluate("[...new Set([...document.querySelectorAll('.tree .pn, .tree .hn')].map(e => Math.round(e.querySelector('i,svg').getBoundingClientRect().left + e.querySelector('i,svg').getBoundingClientRect().width / 2)))]")
    assert len(lefts) == 5  # four layers, where tasks and inner items indent differently
    assert page.locator(".tree [data-h=s2] .v").inner_text() == "0 of 1"  # its tasks would be a fifth layer
    assert "4 of 6" not in page.locator(".pn[data-g=g1]").inner_text() and "5 of 6" in page.locator(".pn[data-g=g1]").inner_text()

    # only a group without groups inside can move into another
    app.click("[data-a=manage]", "[data-gedit=g1]")
    assert page.locator("[name=parent]").count() == 0
    app.click("[data-a=close]", "[data-a=manage]", "[data-gedit=g2]")
    assert page.locator("[name=parent] option").all_inner_texts() == ["No group", "Health", "Deep"]
    page.select_option("[name=parent]", "g1")
    app.click("[type=submit]", "[data-a=reorder]", "[data-id=g2][data-move='-1']", "[data-a=close]")
    assert groups() == ["Health", "Mind", "Strength", "Deep"]
    app.click(".plus")
    assert page.locator("[name=groupId] option").all_inner_texts() == ["Health", "Health / Mind", "Health / Strength", "Deep", "New Group"]
    app.click("[data-a=close]", "[data-a=manage]", "[data-gedit=g1]", "[data-arch=g1]", "[data-a=yes]", "[data-a=close]")
    assert groups() == ["Deep"] and app.names() == []  # archiving a group takes the groups inside with it
    app.click("[data-a=manage]", "[data-unarch=g1]", "[data-a=close]")
    assert groups() == ["Health", "Mind", "Strength", "Deep"]


def test_past_year(new_app, server):
    def open_with(first):
        state = sample_state()
        state["log"] = {day: ["h1"] for day in [first, "2026-12-20"]}
        for habit in state["habits"]:
            habit["created"] = first
        return new_app(json.dumps(state), now="2026-12-23T12:00:00")

    def chart(app):
        total = app.total()
        return app.page.locator("[data-week]").count(), total

    app = open_with("2025-03-10")
    assert chart(app) == (53, "$2.00 past year")
    bars = [week.get_attribute("title").split(": ")[1] for week in app.page.locator("[data-week]").all()]
    assert bars == ["$0.00"] * 52 + ["$2.00"]  # the check-off from 2025 is too old
    days = app.page.locator(".hm button")
    assert (days.first.get_attribute("data-day"), days.last.get_attribute("data-day")) == ("2025-12-21", "2026-12-23")
    off = lambda a, b: app.page.evaluate("([a, b]) => { const x = s => { const r = document.querySelector(s).getBoundingClientRect(); return r.x + r.width / 2 }; return Math.abs(x(a) - x(b)) }", [a, b])
    for width in [375, 1200]:
        app.page.set_viewport_size({"width": width, "height": 812})
        for week, sunday in [(1, "2025-12-21"), (30, "2026-07-12"), (53, "2026-12-20")]:
            assert off(f"[data-week]:nth-child({week})", f".hm [data-day='{sunday}']") < 0.5
        gap = app.page.evaluate("(() => { const p = document.querySelector('.ln path'), m = p.getScreenCTM(), e = p.getPointAtLength(p.getTotalLength()), r = document.querySelector('[data-week]:nth-child(53)').getBoundingClientRect(); return Math.abs(e.x * m.a + m.e - r.x - r.width / 2) })()")
        assert gap < 1, gap  # the line ends on this week's point
    app.page.set_viewport_size({"width": 375, "height": 812})
    app.click("[data-week]:nth-child(53)")
    assert app.page.locator("#app .total").inner_text() == "Dec 20 to Dec 26: $2.00"
    app.click("[data-a=alltime]")
    sheet = app.page.locator("#sheet")
    assert sheet.locator(".total").inner_text() == "$4.00 all time"
    assert sheet.locator(".hm button").first.get_attribute("data-day") == "2025-03-09"  # the week of the first check-off
    assert "2026" in sheet.locator(".hmm").inner_text() and sheet.locator("[data-week]").count() == 94
    sheet.locator("[data-week]").last.click()
    assert sheet.locator(".total").inner_text() == "Dec 20 to Dec 26: $2.00"
    app.page.reload()
    app.view("progress")
    edges = lambda day: set(app.page.locator(f".hm [data-day='{day}']").get_attribute("class").split())
    assert edges("2026-12-01") == {"et", "el"}  # a Tuesday: November is above and to the left
    assert edges("2026-11-30") == set() and edges("2026-12-09") == set()
    assert "er" in edges("2026-12-23") and "eb" in edges("2026-12-23")  # closed off at today
    grid = "document.querySelector('.hms')"
    assert days.last.bounding_box()["x"] < 375  # opens on this week
    app.page.evaluate(f"{grid}.scrollLeft = -300")
    app.click("#app [data-v=done]")
    assert app.page.evaluate(f"{grid}.scrollLeft") == -300  # a redraw does not move it


def test_wide_screen_uses_a_side_panel(new_app, server):
    app = new_app(json.dumps(sample_state()), width=1200)
    assert app.page.locator("#panel").count() == 0  # nothing open, so no panel
    app.click("[data-h=h2]")
    assert app.page.locator("#panel h2").inner_text() == "Read"
    assert app.page.locator("#sheet").is_hidden()
    app.click("#panel [data-a=close]")
    assert app.page.locator("#panel").count() == 0


def test_version_numbers_match(new_app, server):
    version = re.search(r'habit-tree-v(\d+)', (ROOT / "sw.js").read_text(encoding="utf-8")).group(1)
    for name in ["sw.js", "index.html"]:
        found = re.findall(r'app\.(?:css|js)\?v=(\d+)', (ROOT / name).read_text(encoding="utf-8"))
        assert found == [version] * 2, (name, found)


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
    page.click("[data-a=close]")
    page.evaluate(resume)
    page.wait_for_function("window.release === 3")
    assert json.loads(page.evaluate("k => localStorage.getItem(k)", KEY))["reports"]
    site.shutdown()


def test_service_worker(new_app, server):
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
