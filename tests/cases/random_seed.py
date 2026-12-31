import random
for s in [0, 42, -7, 123456789012, "ali"]:
    random.seed(s)
    print(random.random(), random.randint(1, 100), random.randrange(0, 50, 5), random.uniform(1, 2))
    a = list(range(10))
    random.shuffle(a)
    print(a, random.choice("abcdef"), random.sample(range(1000), 6), random.sample([1, 2, 3], 2))
    print(random.choices("xyz", k=5), random.choices([1, 2, 3], weights=[1, 5, 1], k=6))
