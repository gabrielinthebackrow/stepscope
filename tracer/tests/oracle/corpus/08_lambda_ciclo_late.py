# trappola: lambda in a loop, late binding (free i is 2 for all) vs default i=i; trap: the print line, tardi gives [2, 2, 2]
tardi = []
subito = []
for i in range(3):
    tardi.append(lambda: i)
    subito.append(lambda i=i: i)
print([f() for f in tardi])
print([f() for f in subito])
i = 50
print(tardi[0](), subito[0]())
# ruff: noqa
