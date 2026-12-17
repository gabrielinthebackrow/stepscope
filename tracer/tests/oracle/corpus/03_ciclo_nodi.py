# trappola: cycle a->b->c->a and a self-containing list; trap: after the last assignment (prossimo of c points back to a)
class Nodo:
    def __init__(self, valore):
        self.valore = valore
        self.prossimo = None

a = Nodo("A")
b = Nodo("B")
c = Nodo("C")
a.prossimo = b
b.prossimo = c
c.prossimo = a
loop = [1, 2]
loop.append(loop)
print(a.prossimo.prossimo.prossimo is a, len(loop))
# ruff: noqa
