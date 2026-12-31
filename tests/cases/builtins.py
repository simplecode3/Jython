def run_all_builtins_test():
    print("=== 1. CONSTANTS & DUNDER ATTRIBUTES ===")
    assert True is not False
    assert None is None
    assert Ellipsis == ...
    assert NotImplemented is not None
    assert isinstance(__debug__, bool)
    assert isinstance(__name__, str)
    print(f"Module: {__name__} | Debug: {__debug__} | Ellipsis: {Ellipsis}")

    print("\n=== 2. MATH, NUMBERS & CONVERSIONS ===")
    assert abs(-42) == 42
    assert divmod(17, 5) == (3, 2)
    assert pow(2, 3, 5) == 3  # (2**3) % 5
    assert round(3.14159, 2) == 3.14
    assert sum([10, 20, 30], 5) == 65
    assert max(4, 9, 2) == 9
    assert min(4, 9, 2) == 2
    assert int("1010", 2) == 10
    assert float("3.5") == 3.5
    assert complex(2, 3) == (2 + 3j)
    assert bool(1) is True and bool(0) is False
    print("Math & Numeric conversions: PASSED")

    print("\n=== 3. STRINGS, CHARACTERS & REPRESENTATIONS ===")
    assert bin(10) == "0b1010"
    assert oct(10) == "0o12"
    assert hex(255) == "0xff"
    assert chr(65) == "A"
    assert ord("A") == 65
    assert ascii("café") == "'caf\\xe9'"
    assert format(1234.5, ",.2f") == "1,234.50"
    assert repr("hello") == "'hello'"
    assert str(999) == "999"
    print("String & Radix built-ins: PASSED")

    print("\n=== 4. COLLECTIONS, BYTES & SLICING ===")
    lst = list((1, 2, 3))
    tup = tuple([4, 5, 6])
    st = set([1, 2, 2, 3])
    fz = frozenset([3, 4, 4])
    dct = dict(a=1, b=2)
    rng = range(0, 10, 2)
    slc = slice(1, 4)

    assert lst[slc] == [2, 3]
    assert len(tup) == 3
    assert st == {1, 2, 3} and len(fz) == 2
    assert dct["a"] == 1 and list(rng) == [0, 2, 4, 6, 8]

    b_immutable = bytes("ABC", "utf-8")
    b_mutable = bytearray(b_immutable)
    b_mutable[0] = 90  # 'Z'
    mv = memoryview(b_mutable)
    assert bytes(mv) == b"ZBC"
    print("Collections & Memoryview: PASSED")

    print("\n=== 5. ITERATION, FUNCTIONAL & SEQUENCES ===")
    nums = [1, 2, 3, 4]
    assert all(x > 0 for x in nums)
    assert any(x == 3 for x in nums)
    assert list(enumerate(["x", "y"], start=1)) == [(1, "x"), (2, "y")]
    assert list(filter(lambda x: x % 2 == 0, nums)) == [2, 4]
    assert list(map(lambda x: x * 10, nums)) == [10, 20, 30, 40]
    assert list(reversed([1, 2, 3])) == [3, 2, 1]
    assert sorted([3, 1, 2]) == [1, 2, 3]
    assert list(zip([1, 2], ["a", "b"])) == [(1, "a"), (2, "b")]

    it = iter([100, 200])
    assert next(it) == 100
    assert next(it, "END") == 200
    assert next(it, "END") == "END"
    print("Iteration & Functional tools: PASSED")

    print("\n=== 6. OBJECT-ORIENTED, ATTRIBUTES & INTROSPECTION ===")
    class Base(object):
        @staticmethod
        def stat_fn():
            return "static"

        @classmethod
        def cls_fn(cls):
            return cls.__name__

    class Child(Base):
        def __init__(self):
            super().__init__()
            self._val = 10

        def get_val(self):
            return self._val

        def set_val(self, v):
            self._val = v

        val = property(get_val, set_val)

    obj = Child()
    assert isinstance(obj, Child) and issubclass(Child, Base)
    assert callable(obj.get_val)
    assert obj.stat_fn() == "static" and Child.cls_fn() == "Child"

    setattr(obj, "dynamic_attr", 42)
    assert hasattr(obj, "dynamic_attr")
    assert getattr(obj, "dynamic_attr") == 42
    assert "dynamic_attr" in vars(obj)
    assert "val" in dir(obj)
    delattr(obj, "dynamic_attr")
    assert not hasattr(obj, "dynamic_attr")

    assert type(obj) is Child
    assert isinstance(id(obj), int)
    assert isinstance(hash("immutable_key"), int)
    assert "obj" in locals()
    assert "run_all_builtins_test" in globals()
    print("OOP, Introspection & Scope built-ins: PASSED")

    print("\n=== 7. DYNAMIC CODE EXECUTION & FILE I/O ===")
    expr_code = compile("a + b * 2", "<string>", "eval")
    assert eval(expr_code, {"a": 5, "b": 10}) == 25

    exec_ns = {}
    exec("result = [i**2 for i in range(4)]", {}, exec_ns)
    assert exec_ns["result"] == [0, 1, 4, 9]

    test_filename = "_builtin_test_temp.txt"
    with open(test_filename, "w", encoding="utf-8") as f:
        f.write("Zero-import file test!")
    with open(test_filename, "r", encoding="utf-8") as f:
        assert f.read() == "Zero-import file test!"
    print("compile/eval/exec & open() I/O: PASSED")

    print("\n=== 8. ASYNC ITERATION BUILT-INS (aiter, anext) ===")
    assert callable(aiter) and callable(anext)
    print("aiter & anext verified as callable built-ins: PASSED")

    print("\n=== 9. INTERACTIVE / REPL / SYSTEM BUILT-INS (Safe Verification) ===")
    repl_items = [input, help, breakpoint, exit, quit, copyright, credits, license]
    assert all(callable(item) for item in repl_items)
    assert callable(__import__) and callable(__build_class__)
    print("REPL & Runtime hooks verified: PASSED")

    print("\n=== 10. ALL BUILT-IN EXCEPTIONS & WARNINGS HIERARCHY ===")
    builtin_exceptions = [
        BaseException, Exception, ArithmeticError, BufferError, LookupError,
        AssertionError, AttributeError, EOFError, FloatingPointError,
        GeneratorExit, ImportError, ModuleNotFoundError, IndexError, KeyError,
        KeyboardInterrupt, MemoryError, NameError, NotImplementedError, OSError,
        OverflowError, RecursionError, ReferenceError, RuntimeError,
        StopIteration, StopAsyncIteration, SyntaxError, IndentationError,
        TabError, SystemError, SystemExit, TypeError, UnboundLocalError,
        UnicodeError, UnicodeEncodeError, UnicodeDecodeError,
        UnicodeTranslateError, ValueError, ZeroDivisionError, EnvironmentError,
        IOError, BlockingIOError, ChildProcessError, ConnectionError,
        BrokenPipeError, ConnectionAbortedError, ConnectionRefusedError,
        ConnectionResetError, FileExistsError, FileNotFoundError,
        InterruptedError, IsADirectoryError, NotADirectoryError,
        PermissionError, ProcessLookupError, TimeoutError, Warning,
        UserWarning, DeprecationWarning, PendingDeprecationWarning,
        SyntaxWarning, RuntimeWarning, FutureWarning, ImportWarning,
        UnicodeWarning, BytesWarning, ResourceWarning, EncodingWarning
    ]
    for exc_cls in builtin_exceptions:
        assert issubclass(exc_cls, BaseException)

    try:
        1 / 0
    except ZeroDivisionError as e:
        assert isinstance(e, ArithmeticError)
    print(f"Verified all {len(builtin_exceptions)} built-in Exception & Warning classes: PASSED")

    print("\n ALL PYTHON BUILT-INS TESTED SUCCESSFULLY!")


if __name__ == "__main__":
    run_all_builtins_test()
