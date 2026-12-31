def g():
    try:
        x = yield 1
        print("got", x)
        yield 2
    finally:
        print("closed")
a = g()
print(next(a), a.send("hi"))
a.close()
def sub():
    yield 1
    return 9
def o():
    r = yield from sub()
    print(r)
print(list(o()))
