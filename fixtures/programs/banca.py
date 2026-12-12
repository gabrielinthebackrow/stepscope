class Conto:
    tasso = 0.02

    def __init__(self, titolare, saldo=0):
        self.titolare = titolare
        self.saldo = saldo
        self.movimenti = []

    def deposita(self, importo):
        self.saldo += importo
        self.movimenti.append(("dep", importo))

    def preleva(self, importo):
        if importo > self.saldo:
            self.bloccato = True
            return False
        self.saldo -= importo
        self.movimenti.append(("pre", importo))
        return True

class Banca:
    def __init__(self, nome):
        self.nome = nome
        self.conti = []

    def apri(self, titolare, iniziale=0):
        c = Conto(titolare, iniziale)
        self.conti.append(c)
        return c

    def interessi(self):
        for c in self.conti:
            c.interessi = round(c.saldo * c.tasso, 2)

banca = Banca("Popolare")
anna = banca.apri("Anna", 100)
luca = banca.apri("Luca")
banca.apri("Marta", 50)
anna.deposita(50)
luca.preleva(30)
anna.preleva(20)
luca.deposita(200)
luca.note = "cliente nuovo"
banca.interessi()
print([(c.titolare, c.saldo) for c in banca.conti])
