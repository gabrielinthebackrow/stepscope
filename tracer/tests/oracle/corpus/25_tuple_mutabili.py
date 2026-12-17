# trappola: tuple with a mutable item; t[0] += [3] raises TypeError but the list is changed anyway; trap: the line with the try
t = ([1, 2], "x")
try:
    t[0] += [3]
except TypeError as e:
    errore = str(e)
t[0].append(4)
u = (1, 2)
v = u + (3,)
print(t, errore, u, v)
# ruff: noqa
