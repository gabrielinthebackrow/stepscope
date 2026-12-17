def crea_contatore(valore):
    def incrementa(passo):
        nonlocal valore
        valore += passo
        return valore
    return incrementa

def coppia():
    totale = 0
    def aggiungi(n):
        nonlocal totale
        totale += n
    def leggi():
        return totale
    return aggiungi, leggi

def tardive():
    return [lambda: i for i in range(2)]

c1 = crea_contatore(10)
c2 = crea_contatore(100)
c1(7)
c2(10)
aggiungi, leggi = coppia()
aggiungi(5)
print(c1(0), c2(0), leggi())
fs = tardive()
