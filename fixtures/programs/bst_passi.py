class Nodo:
    def __init__(self, chiave):
        self.chiave = chiave
        self.sx = None
        self.dx = None


def inserisci(radice, chiave):
    if radice is None:
        return Nodo(chiave)
    if chiave < radice.chiave:
        radice.sx = inserisci(radice.sx, chiave)
    else:
        radice.dx = inserisci(radice.dx, chiave)
    return radice


def minimo(nodo):
    while nodo.sx is not None:
        nodo = nodo.sx
    return nodo


def elimina(radice, chiave):
    if radice is None:
        return None
    if chiave < radice.chiave:
        radice.sx = elimina(radice.sx, chiave)
    elif chiave > radice.chiave:
        radice.dx = elimina(radice.dx, chiave)
    else:
        if radice.sx is None:
            return radice.dx
        if radice.dx is None:
            return radice.sx
        succ = minimo(radice.dx)
        radice.chiave = succ.chiave
        radice.dx = elimina(radice.dx, succ.chiave)
    return radice


def in_ordine(nodo, out):
    if nodo is not None:
        in_ordine(nodo.sx, out)
        out.append(nodo.chiave)
        in_ordine(nodo.dx, out)


radice = None
radice = inserisci(radice, 50)
radice = inserisci(radice, 30)
radice = inserisci(radice, 70)
radice = inserisci(radice, 20)
radice = inserisci(radice, 40)
radice = inserisci(radice, 60)
radice = inserisci(radice, 80)
radice = elimina(radice, 30)
radice = elimina(radice, 50)
visita = []
in_ordine(radice, visita)
print(visita)
