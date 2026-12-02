"""60 dicts, a caught exception bound with "as e" and a retained closure over a 1000x1000 list."""
def make():
    grid = [[i] * 1000 for i in range(1000)]

    def cell(i, j):
        return grid[i][j]
    return cell


records = [{"id": i, "n": 0} for i in range(60)]
holder = [0] * 150 + [make()]
try:
    raise ValueError("x")
except ValueError as e:
    error = e
for round in range(1500):
    for rec in records[:20]:
        rec["n"] += 1
