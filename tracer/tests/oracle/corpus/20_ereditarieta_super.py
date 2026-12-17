# trappola: super() and method resolution order; trap: inside Figlio.__init__ after super().__init__ (dict of the instance)
class Base:
    def __init__(self, x):
        self.x = x
    def descrivi(self):
        return "Base " + str(self.x)

class Figlio(Base):
    def __init__(self, x, y):
        super().__init__(x)
        self.y = y
    def descrivi(self):
        return "Figlio/" + super().descrivi() + " " + str(self.y)

f = Figlio(1, 2)
print(f.descrivi(), [c.__name__ for c in Figlio.__mro__])
# ruff: noqa
