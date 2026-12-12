import copy

class Punto:
    def __init__(self, x, y):
        self.x = x
        self.y = y

p = Punto(1, 2)
q = p
coppia = [p, p]
q.x = 10
lista = [[1, 2], [3, 4]]
superficiale = copy.copy(lista)
profonda = copy.deepcopy(lista)
lista[0].append(99)
punti = [Punto(0, 0), p]
copia_punti = copy.copy(punti)
copia_profonda = copy.deepcopy(punti)
copia_profonda[1].y = -1
d = {"a": p, "b": coppia}
print(p.x, superficiale, profonda, copia_profonda[1].y)
