# trappola: closure with nonlocal, c1 and c2 look equal but capture different valore; trap: last line (cells 17 vs 110)
def crea_contatore(inizio):
    valore = inizio

    def incrementa(passo):
        nonlocal valore
        valore += passo
        return valore

    return incrementa

c1 = crea_contatore(10)
c2 = crea_contatore(100)
risultati = [c1(1), c1(5)]
risultati += [c2(10), c1(1)]
print(risultati)
# ruff: noqa
