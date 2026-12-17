# trappola: generator expression is lazy and consumed once; trap: second sum(gen) is 0
voti = [6, 7, 8]
gen = (v * 2 for v in voti)
voti.append(10)
primo = next(gen)
resto = list(gen)
ancora = sum(gen)
print(primo, resto, ancora)
# ruff: noqa
