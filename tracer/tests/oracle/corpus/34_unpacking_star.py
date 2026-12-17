# trappola: star unpacking always builds a list; swap by tuple; trap: mezzo is a list even for tuple input
primo, *mezzo, ultimo = (1, 2, 3, 4, 5)
a, b = 1, 2
a, b = b, a
(x, y), z = (10, 20), 30
testa, *coda = "ciao"
def f(*args, **kw):
    return args, kw
print(f(*mezzo, **{"k": 1}), a, b, x, y, z, testa, coda)
# ruff: noqa
