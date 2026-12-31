import DOM
import random
import helper
import lib.js
from pkg import tool
import "./lib.js" as by_url

results = []

def check(name, passed):
    results.append(passed)
    item = DOM.create("li", "#results", text=("PASS  " if passed else "FAIL  ") + name)
    item.style.color = "green" if passed else "red"

def create_element():
    DOM.create("button", "#sandbox", text="go", id="go")
    return DOM.text("#go") == "go"

def events():
    clicks = []
    def handler():
        clicks.append(1)
    DOM.on("#go", "click", handler)
    DOM.get("go").click()
    DOM.off("#go", "click", handler)
    DOM.get("go").click()
    return len(clicks) == 1

def seeded():
    random.seed(42)
    a = random.randint(1, 1000)
    random.seed(42)
    return a == random.randint(1, 1000)

tests = [
    ("DOM.create and DOM.text", create_element),
    ("events: on and off", events),
    ("select_all", lambda: len(DOM.select_all("#sandbox button")) == 1),
    ("import .py file", lambda: helper.double(4) == 8),
    ("import folder", lambda: tool.name() == "tool"),
    ("import .js file", lambda: lib.hello("Ali") == "Hello, Ali"),
    ("import by URL string", lambda: by_url.hello("x") == "Hello, x"),
    ("seeded random", seeded),
]

for name, test in tests:
    try:
        check(name, test())
    except Exception as error:
        check(f"{name}: {error}", False)

DOM.text("#summary", f"{sum(results)} passed, {len(results) - sum(results)} failed")
