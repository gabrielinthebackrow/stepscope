import weakref

class NodoCiclico:
    def __init__(self, nome):
        self.nome = nome
        self.collegato = None

class ScudoErrori:
    def __enter__(self):
        self.log = ["aperto"]
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        if exc_type is ZeroDivisionError:
            self.log.append(f"intercettato: {exc_type.__name__}")
            return True
        return False

a = NodoCiclico("A")
b = NodoCiclico("B")
a.collegato = b
b.collegato = a
rif_debole = weakref.ref(a)

with ScudoErrori() as scudo:
    del a, b
    vivo_prima = rif_debole() is not None
    x = 10 / 0
    scudo.log.append("mai eseguito")

print("Log:", scudo.log, "| Rif debole attivo:", vivo_prima)
