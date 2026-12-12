class Positivo:
    def __set_name__(self, owner, name):
        self.nome = f"_{name}"

    def __get__(self, instance, owner):
        if instance is None:
            return self
        return getattr(instance, self.nome, 0)

    def __set__(self, instance, value):
        if value < 0:
            raise ValueError("Valore negativo non ammesso")
        setattr(instance, self.nome, value)

class MetaRegistro(type):
    classi_create = []
    def __new__(mcs, name, bases, namespace):
        cls = super().__new__(mcs, name, bases, namespace)
        mcs.classi_create.append(cls.__name__)
        return cls

class Conto(metaclass=MetaRegistro):
    saldo = Positivo()
    def __init__(self, iniziale):
        self.saldo = iniziale

c = Conto(100)
c.saldo += 50
print("Saldo:", c.saldo, "| Classi:", MetaRegistro.classi_create)
