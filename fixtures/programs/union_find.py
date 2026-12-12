class UnionFind:
    def __init__(self, n):
        self.padre = list(range(n))
        self.rango = [0] * n

    def trova(self, x):
        while self.padre[x] != x:
            self.padre[x] = self.padre[self.padre[x]]
            x = self.padre[x]
        return x

    def unisci(self, a, b):
        ra, rb = self.trova(a), self.trova(b)
        if ra == rb:
            return False
        if self.rango[ra] < self.rango[rb]:
            ra, rb = rb, ra
        self.padre[rb] = ra
        if self.rango[ra] == self.rango[rb]:
            self.rango[ra] += 1
        return True


uf = UnionFind(6)
coppie = [(0, 1), (2, 3), (1, 3), (4, 5)]
for a, b in coppie:
    uf.unisci(a, b)
gruppi = {}
for i in range(6):
    gruppi.setdefault(uf.trova(i), []).append(i)
print(gruppi)
