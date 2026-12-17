# trappola: global statement vs a local with the same name; trap: inside locale() the global contatore stays 0
contatore = 0
nomi = []

def globale():
    global contatore
    contatore += 1
    nomi.append("g")

def locale():
    contatore = 50
    nomi.append("l")
    return contatore

globale()
globale()
print(locale(), contatore, nomi)
# ruff: noqa
