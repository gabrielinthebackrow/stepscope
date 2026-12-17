# trappola: comprehension in a class body cannot see class variables (except the first iterable); trap: line with lista2, NameError caught
class Prova:
    base = 10
    valori = [1, 2, 3]
    ok = [v + 1 for v in valori]
    try:
        lista2 = [v + base for v in valori]
    except NameError as e:
        lista2 = "NameError"

print(Prova.ok, Prova.lista2)
# ruff: noqa
