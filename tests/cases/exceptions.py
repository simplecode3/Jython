class MyError(ValueError):
    def __init__(self, code):
        super().__init__(f"code {code}")
        self.code = code
try:
    raise MyError(7)
except ValueError as e:
    print(e, e.code, repr(e), isinstance(e, Exception))
try:
    {}["x"]
except KeyError:
    print("KeyError")
except Exception as e:
    print("other", e)
try:
    [1][5]
except IndexError:
    print("IndexError")
