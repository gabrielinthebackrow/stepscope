# trappola: __exit__ runs even on exception and can swallow it; trap: the raise inside the with, __exit__ returns True
class Contesto:
    def __init__(self, nome):
        self.nome = nome
        self.log = []
    def __enter__(self):
        self.log.append("entra")
        return self
    def __exit__(self, tipo, valore, tb):
        self.log.append("esce")
        return tipo is ValueError

with Contesto("uno") as c:
    c.log.append("dentro")
with Contesto("due") as d:
    raise ValueError("ignorato")
print(c.log, d.log)
# ruff: noqa
