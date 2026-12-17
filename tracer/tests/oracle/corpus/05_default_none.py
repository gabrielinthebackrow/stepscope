# trappola: the fix for mutable default (None sentinel) vs a default evaluated once at def time; trap: line with d2 = ora(), the default 5 was fixed at def
valore = 5

def ora(x=valore, lista=None):
    if lista is None:
        lista = []
    lista.append(x)
    return lista

valore = 99
d1 = ora()
d2 = ora()
d3 = ora(lista=d1)
print(d1, d2, d3, d1 is d3)
# ruff: noqa
