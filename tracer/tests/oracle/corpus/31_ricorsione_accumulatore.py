# trappola: recursion with a shared accumulator list (permutations); trap: risultato.append(corrente) appends the same list, copy needed
def subset(elementi, i, corrente, risultato):
    if i == len(elementi):
        risultato.append(corrente[:])
        return
    subset(elementi, i + 1, corrente, risultato)
    corrente.append(elementi[i])
    subset(elementi, i + 1, corrente, risultato)
    corrente.pop()

ris = []
subset(["a", "b", "c"], 0, [], ris)
print(ris)
# ruff: noqa
