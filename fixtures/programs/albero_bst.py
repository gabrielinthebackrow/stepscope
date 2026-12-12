class Nodo:
    def __init__(self, valore):
        self.valore = valore
        self.sinistra = None
        self.destra = None

def inserisci(radice, valore):
    if radice is None:
        return Nodo(valore)
    if valore < radice.valore:
        radice.sinistra = inserisci(radice.sinistra, valore)
    else:
        radice.destra = inserisci(radice.destra, valore)
    return radice

def visita_ordinata(nodo, risultato):
    if nodo is not None:
        visita_ordinata(nodo.sinistra, risultato)
        risultato.append(nodo.valore)
        visita_ordinata(nodo.destra, risultato)

radice = None
for num in [10, 5, 15, 3, 7]:
    radice = inserisci(radice, num)

ordinati = []
visita_ordinata(radice, ordinati)
print("Albero ordinato:", ordinati)
