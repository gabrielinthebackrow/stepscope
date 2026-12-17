# trappola: lambdas created inside a function loop: cell variable i shared, changes when the loop goes on; trap: the call fs[0]() after the loop
def crea():
    fs = []
    for i in range(3):
        fs.append(lambda: i + 100)
    return fs

fs = crea()
print(fs[0](), fs[1](), fs[2]())
def crea2():
    return [lambda x, i=i: x + i for i in range(3)]
print([f(1) for f in crea2()])
# ruff: noqa
