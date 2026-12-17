# trappola: nonlocal modifies the enclosing cell; without it UnboundLocalError; trap: inside conta() after totale += 1
def contatore():
    totale = 0

    def conta():
        nonlocal totale
        totale += 1
        return totale

    def sbagliato():
        try:
            totale += 1
        except UnboundLocalError as e:
            return "errore"
    return conta, sbagliato

c, s = contatore()
print(c(), c(), s())
# ruff: noqa
