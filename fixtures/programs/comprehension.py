scores = [7, 5, 9]
name = "Anna"
squares = [s * s for s in scores]


def total(values):
    x = 100
    doubled = [x * 2 for x in values]
    return x, doubled


class Box:
    base = 10
    items = [1, 2, 3]
    shifted = [v + 1 for v in items]


result = total(scores)
pairs = [[1, 2], [3, 4]]
firsts = [p[0] for p in pairs]
grid = [(x, y) for x in range(2) for y in "ab"]
nested = [[(j, i) for j in range(2)] for i in range(2)]


def mix(y):
    return [(x, y) for x in range(2) for y in "ab"]


mixed = mix(0)
