class Nodo:
    def __init__(self, chiave, valore):
        self.chiave = chiave
        self.valore = valore
        self.prec = None
        self.succ = None


class LRU:
    def __init__(self, capacita):
        self.capacita = capacita
        self.mappa = {}
        self.testa = Nodo(None, None)
        self.coda = Nodo(None, None)
        self.testa.succ = self.coda
        self.coda.prec = self.testa

    def _stacca(self, n):
        n.prec.succ = n.succ
        n.succ.prec = n.prec

    def _in_testa(self, n):
        n.succ = self.testa.succ
        n.prec = self.testa
        self.testa.succ.prec = n
        self.testa.succ = n

    def get(self, chiave):
        if chiave not in self.mappa:
            return -1
        n = self.mappa[chiave]
        self._stacca(n)
        self._in_testa(n)
        return n.valore

    def put(self, chiave, valore):
        if chiave in self.mappa:
            self._stacca(self.mappa[chiave])
        n = Nodo(chiave, valore)
        self.mappa[chiave] = n
        self._in_testa(n)
        if len(self.mappa) > self.capacita:
            vecchio = self.coda.prec
            self._stacca(vecchio)
            del self.mappa[vecchio.chiave]


cache = LRU(2)
cache.put("a", 1)
cache.put("b", 2)
print(cache.get("a"))
cache.put("c", 3)
print(cache.get("b"))
