def countdown(n):
    print(f"  [countdown] Starting from {n}")
    try:
        while n > 0:
            yield n
            n -= 1
        yield "Liftoff!"
    finally:
        print("  [countdown] Generator closed/finished.")


def fibonacci():
    a, b = 0, 1
    while True:
        yield a
        a, b = b, a + b


def take(count, iterable):
    it = iter(iterable)
    for _ in range(count):
        yield next(it)


def filter_even(numbers):
    for num in numbers:
        if num % 2 == 0:
            yield num


def square_all(numbers):
    for num in numbers:
        yield num * num


def combined_stream():
    yield "--- Header ---"
    yield from countdown(3)
    yield "--- Even Squared Fibs ---"
    # Chaining lazy generator pipelines together
    fibs = take(10, fibonacci())
    evens = filter_even(fibs)
    squared = square_all(evens)
    yield from squared
    yield "--- Footer ---"


# --- Running the Simulation ---
print("--- Generator & Yield Test ---")

# 1. Manual stepping with next()
gen = countdown(2)
print("Manual next 1:", next(gen))
print("Manual next 2:", next(gen))
print("Manual next 3:", next(gen))

# 2. Chained pipelines + yield from in a for-loop
print("\nRunning combined_stream():")
for item in combined_stream():
    print(" ->", item)

# 3. Exhaustion check (StopIteration)
print("\nTesting StopIteration:")
try:
    next(gen)
except StopIteration:
    print("Caught expected StopIteration on exhausted generator!")
