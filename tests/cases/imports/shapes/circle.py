import math
from . import helper
class Circle:
    def __init__(self, r):
        self.r = r
    def area(self):
        return helper.fmt(math.pi * self.r ** 2)
