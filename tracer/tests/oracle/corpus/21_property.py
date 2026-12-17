# trappola: property hides a private attribute and runs code on assignment; trap: c.gradi = -300 raises ValueError caught
class Temperatura:
    def __init__(self, gradi):
        self._gradi = gradi
    @property
    def gradi(self):
        return self._gradi
    @gradi.setter
    def gradi(self, v):
        if v < -273:
            raise ValueError("troppo freddo")
        self._gradi = v

c = Temperatura(20)
c.gradi = 25
try:
    c.gradi = -300
except ValueError as e:
    print(e, c.gradi)
# ruff: noqa
