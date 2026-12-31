import sys
import os, json, math
import utils
import utils as u
from utils import *
from shapes import Circle, helper
import shapes.circle
sys.path.append(os.path.join(os.path.dirname(__file__), "lib"))
from mylib import (
    hello as hi,
)

print(utils.bump(), u.bump(), utils.count, PI, bump.__name__)
print(Circle(2).area(), shapes.circle.Circle is Circle, helper.fmt(1))
print(hi(), math.sqrt(16), math.floor(2.7))
data = {"a": [1, 2.5, True, None], "b": "é"}
text = json.dumps(data)
print(text, json.loads(text) == data)
print(json.dumps(data, indent=2))

def counter():
    n = 0
    def inc():
        nonlocal n
        n += 1
        return n
    return inc

c = counter()
c()
print(c(), "utils" in sys.modules, __import__("utils").PI)

for bad in ["nope"]:
    try:
        import nope
    except ModuleNotFoundError as e:
        print(e)
try:
    from utils import missing
except ImportError:
    print("ImportError")
