# trappola: walrus inside a comprehension binds in the enclosing scope (module): ultimo and q leak out; trap: after the second comprehension
dati = [3, 8, 1, 9]
grandi = [y for x in dati if (y := x * 2) > 5]
print(ultimo := y, grandi)
if (n := len(dati)) > 3:
    print("lunga", n)
risultati = [q for x in dati if (q := x + 1) % 2 == 0]
print(q, risultati)
# ruff: noqa
