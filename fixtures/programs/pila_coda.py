class Pila:
    def __init__(self):
        self.elementi = []

    def push(self, x):
        self.elementi.append(x)

    def pop(self):
        return self.elementi.pop()

    def vuota(self):
        return len(self.elementi) == 0


class Coda:
    def __init__(self):
        self.elementi = []

    def accoda(self, x):
        self.elementi.append(x)

    def estrai(self):
        return self.elementi.pop(0)


p = Pila()
q = Coda()
for parola in ["uno", "due", "tre"]:
    p.push(parola)
    q.accoda(parola.upper())
inverso = []
while not p.vuota():
    inverso.append(p.pop())
primo = q.estrai()
print(inverso, primo)
