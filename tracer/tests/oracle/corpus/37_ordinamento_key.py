# trappola: sort() returns None and sorts in place, sorted() returns a new list; trap: ordinata = lista.sort() is None
parole = ["kiwi", "Mela", "arancia", "fico"]
ordinata = parole.sort()
copia = sorted(parole, key=len)
inversa = sorted(parole, key=lambda p: p.lower(), reverse=True)
studenti = [("Ada", 8), ("Bruno", 6), ("Carla", 8)]
studenti.sort(key=lambda s: (-s[1], s[0]))
print(ordinata, parole, copia, inversa, studenti)
# ruff: noqa
