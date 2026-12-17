# trappola: f-string evaluates at that moment, later rebinding does not change it; trap: msg keeps the old nome
nome = "Anna"
eta = 20
msg = f"{nome} ha {eta} anni"
nome = "Luca"
msg2 = f"{nome!r:>8} {eta + 1:04d} {3.14159:.2f} {nome=}"
modello = "{} e {}".format(nome, eta)
print(msg, msg2, modello, sep="\n")
# ruff: noqa
