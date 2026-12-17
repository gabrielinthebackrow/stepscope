# trappola: modifying a dict while iterating raises RuntimeError; iterate over a copy instead; trap: the first del inside the for over d
d = {"a": 1, "b": 2, "c": 3}
try:
    for k in d:
        if d[k] == 2:
            d["z"] = 0
except RuntimeError as e:
    errore = "RuntimeError"
for k in list(d):
    if d[k] < 2:
        del d[k]
s = {3, 1, 2, 3}
s.add(1)
print(d, sorted(s), errore)
# ruff: noqa
