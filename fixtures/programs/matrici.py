def crea_matrice(righe, colonne, valore=0):
    return [[valore] * colonne for _ in range(righe)]

def trasposta(m):
    t = []
    for j in range(len(m[0])):
        riga = []
        for i in range(len(m)):
            riga.append(m[i][j])
        t.append(riga)
    return t

def moltiplica(a, b):
    n, m, p = len(a), len(b), len(b[0])
    c = crea_matrice(n, p)
    for i in range(n):
        for j in range(p):
            for k in range(m):
                c[i][j] += a[i][k] * b[k][j]
    return c

A = [[1, 2, 3], [4, 5, 6]]
B = [[7, 8], [9, 10], [11, 12]]
At = trasposta(A)
C = moltiplica(A, B)
sbagliata = [[0] * 3] * 2
sbagliata[0][0] = 99
print(At, C, sbagliata)
