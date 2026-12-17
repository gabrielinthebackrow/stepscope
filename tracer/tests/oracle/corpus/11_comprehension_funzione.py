# trappola: comprehension inside a function with a local that has the same name as the loop variable; trap: inside the comprehension, local x stays 100
def f(lista):
    x = 100
    totale = 0
    doppi = [x * 2 for x in lista]
    dizionario = {k: x for k in lista}
    for t in [x + y for y in lista]:
        totale += t
    return doppi, dizionario, totale, x

print(f([1, 2, 3]))
# ruff: noqa
