# trappola: list/dict/set comprehensions at module level (inlined, PEP 709); trap: steps inside each comprehension, globals nome/voti must remain visible
voti = [7, 5, 9, 4]
nome = "Anna"
quadrati = [v * v for v in voti]
mappa = {v: nome for v in voti if v > 4}
insieme = {v % 3 for v in voti}
coppie = [(x, y) for x in range(2) for y in "ab"]
print(quadrati, mappa, sorted(insieme), coppie)
# ruff: noqa
