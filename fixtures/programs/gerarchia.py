class Animale:
    regno = "Animalia"
    conteggio = 0

    def __init__(self, nome, zampe):
        self.nome = nome
        self.zampe = zampe
        Animale.conteggio += 1

    def verso(self):
        return "..."

    def descrivi(self):
        return f"{self.nome} ({self.zampe} zampe) fa {self.verso()}"

class Cane(Animale):
    specie = "Canis"

    def __init__(self, nome, razza):
        super().__init__(nome, 4)
        self.razza = razza

    def verso(self):
        return "Bau"

class Uccello(Animale):
    def __init__(self, nome, vola=True):
        super().__init__(nome, 2)
        self.vola = vola

    def verso(self):
        return "Cip"

zoo = [Cane("Rex", "pastore"), Uccello("Tweety"), Animale("Lumaca", 0)]
for a in zoo:
    print(a.descrivi())
print(Animale.conteggio)
