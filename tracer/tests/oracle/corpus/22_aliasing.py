# trappola: aliasing, b = a is not a copy; trap: a.append(4) also changes b, but a = a + [5] rebinds only a
a = [1, 2, 3]
b = a
a.append(4)
a += [5]
c = a
a = a + [6]
def modifica(lista):
    lista.append("x")
    lista = []
    return lista
modifica(b)
print(a, b, c)
# ruff: noqa
