# trappola: mutable default argument shared between calls; trap: second call of aggiungi (lista already holds "mela")
def aggiungi(elemento, lista=[]):
    lista.append(elemento)
    return lista

a = aggiungi("mela")
b = aggiungi("pera")
c = aggiungi("kiwi", [])
print(a, b, c, a is b)
print(aggiungi.__defaults__)
# ruff: noqa
