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
