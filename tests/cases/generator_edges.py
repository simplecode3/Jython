def f(*a):
    for x in a:
        if x == 2:
            continue
        try:
            yield x
        finally:
            print("fin", x)

for v in f(1, 2, 3):
    print(v)

def r():
    try:
        return 1
    finally:
        print("cleanup")

print(r())

class Box:
    def __init__(self):
        self.items = [1, 2]
    def __iter__(self):
        for i in self.items:
            yield i

for v in Box():
    print(v)

def outer():
    def inner():
        yield 1
    return 5

print(outer())

def w():
    i = 0
    while i < 3:
        i += 1
        if i == 2:
            break
        yield i
    else:
        yield 9
    yield 10

for v in w():
    print(v)
