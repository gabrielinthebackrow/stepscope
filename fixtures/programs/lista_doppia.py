class Nodo:
    def __init__(self, dato):
        self.dato = dato
        self.prec = None
        self.succ = None


class ListaDoppia:
    def __init__(self):
        self.testa = None
        self.coda = None

    def in_coda(self, dato):
        n = Nodo(dato)
        if self.coda is None:
            self.testa = self.coda = n
        else:
            n.prec = self.coda
            self.coda.succ = n
            self.coda = n

    def in_testa(self, dato):
        n = Nodo(dato)
        if self.testa is None:
            self.testa = self.coda = n
        else:
            n.succ = self.testa
            self.testa.prec = n
            self.testa = n

    def rimuovi(self, dato):
        cur = self.testa
        while cur is not None:
            if cur.dato == dato:
                if cur.prec:
                    cur.prec.succ = cur.succ
                else:
                    self.testa = cur.succ
                if cur.succ:
                    cur.succ.prec = cur.prec
                else:
                    self.coda = cur.prec
                return True
            cur = cur.succ
        return False


ld = ListaDoppia()
ld.in_coda("b")
ld.in_coda("c")
ld.in_testa("a")
ld.in_coda("d")
ld.rimuovi("c")
