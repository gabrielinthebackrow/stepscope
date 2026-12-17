# trappola: class attribute shared vs instance attribute created by assignment; trap: b.conta += 1 creates an instance attribute, a list in the class is shared
class Cane:
    zampe = 4
    amici = []

    def __init__(self, nome):
        self.nome = nome

a = Cane("Rex")
b = Cane("Fido")
b.zampe = 3
a.amici.append("gatto")
Cane.zampe = 5
print(a.zampe, b.zampe, b.amici, Cane.amici is a.amici)
# ruff: noqa
