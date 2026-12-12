class Nodo:
    def __init__(self, valore):
        self.valore = valore
        self.prossimo = None


class Lista:
    def __init__(self):
        self.testa = None
        self.lunghezza = 0

    def aggiungi(self, valore):
        nuovo = Nodo(valore)
        if self.testa is None:
            self.testa = nuovo
        else:
            cur = self.testa
            while cur.prossimo is not None:
                cur = cur.prossimo
            cur.prossimo = nuovo
        self.lunghezza += 1

    def inserisci_dopo(self, dopo, valore):
        cur = self.testa
        while cur is not None and cur.valore != dopo:
            cur = cur.prossimo
        if cur is not None:
            nuovo = Nodo(valore)
            nuovo.prossimo = cur.prossimo
            cur.prossimo = nuovo
            self.lunghezza += 1

    def inverti(self):
        prec = None
        cur = self.testa
        while cur is not None:
            succ = cur.prossimo
            cur.prossimo = prec
            prec = cur
            cur = succ
        self.testa = prec


lista = Lista()
for v in [1, 2, 3, 4]:
    lista.aggiungi(v)
lista.inserisci_dopo(2, 99)
lista.inverti()
print(lista.lunghezza)
