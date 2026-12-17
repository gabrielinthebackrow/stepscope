# trappola: nested comprehensions and matrix transpose; trap: inner comprehension runs once per row, a flattened list at the end
matrice = [[1, 2, 3], [4, 5, 6]]
trasposta = [[riga[j] for riga in matrice] for j in range(3)]
piatta = [x for riga in matrice for x in riga]
tabella = {i: [i * j for j in range(3)] for i in range(2)}
print(trasposta, piatta, tabella)
# ruff: noqa
