class A:
    kind = "a"
    def __init__(self):
        self.log = ["A"]
class B(A):
    def __init__(self):
        super().__init__()
        self.log.append("B")
class C(B):
    def __init__(self):
        super().__init__()
        self.log.append("C")
print(C().log, C.kind)

def repeat(n):
    def deco(f):
        def w(*a, **k):
            for _ in range(n):
                f(*a, **k)
        return w
    return deco

@repeat(2)
def hi(name, mark="!"):
    print(f"hi {name}{mark}")

hi(*["bo"], **{"mark": "?"})
print([i * j for i in range(3) for j in range(3) if i < j])
print({k: v for k, v in [("a", 1)]}, (1,), True, None, 2.0 + 1, 7 / 2)
print(f"{3.14159:.2f}|{42:05d}|{'x':^5}|{1234567:,}|{{ok}} {True}")
data = [
    3,
    1,
]
print(sorted(data), "-".join(str(d) for d in data), data[0:1])
