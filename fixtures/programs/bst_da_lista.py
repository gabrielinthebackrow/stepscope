class Nodo:
    def __init__(self, chiave, sx=None, dx=None):
        self.chiave = chiave
        self.sx = sx
        self.dx = dx


def costruisci(valori):
    if not valori:
        return None
    mezzo = len(valori) // 2
    return Nodo(valori[mezzo], costruisci(valori[:mezzo]), costruisci(valori[mezzo + 1:]))


def altezza(nodo):
    if nodo is None:
        return 0
    return 1 + max(altezza(nodo.sx), altezza(nodo.dx))


def in_ordine(nodo):
    if nodo is None:
        return []
    return in_ordine(nodo.sx) + [nodo.chiave] + in_ordine(nodo.dx)


numeri = [3, 8, 12, 17, 21, 26, 30]
albero = costruisci(numeri)
h = altezza(albero)
ordinati = in_ordine(albero)
print(h, ordinati)
