class NodoTrie:
    def __init__(self):
        self.figli = {}
        self.fine = False


class Trie:
    def __init__(self):
        self.radice = NodoTrie()

    def inserisci(self, parola):
        nodo = self.radice
        for c in parola:
            if c not in nodo.figli:
                nodo.figli[c] = NodoTrie()
            nodo = nodo.figli[c]
        nodo.fine = True

    def cerca(self, parola):
        nodo = self.radice
        for c in parola:
            if c not in nodo.figli:
                return False
            nodo = nodo.figli[c]
        return nodo.fine


t = Trie()
for p in ["re", "rete", "reti", "ama"]:
    t.inserisci(p)
print(t.cerca("rete"), t.cerca("ret"))
