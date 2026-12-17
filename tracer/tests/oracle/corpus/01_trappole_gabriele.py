# trappola: mutable default + lambda default vs late binding + module-level comprehension (PEP 709); trap: steps inside lines 7, 8 (globals must stay visible)
def aggiungi(x, target=[]):
    target.append(x)
    return target

r1 = aggiungi(1)
r2 = aggiungi(2)
funcs = [lambda i=i: i * 10 for i in range(3)]
funcs_bug = [lambda: i * 10 for i in range(3)]

print(r1, r2, r1 is r2)
print([f() for f in funcs], [f() for f in funcs_bug])
# ruff: noqa
