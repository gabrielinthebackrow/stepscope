def contatore(inizio=0):
    stato = {"n": inizio}
    def incrementa(passo=1):
        stato["n"] += passo
        return stato["n"]
    return incrementa

def memorizza(func):
    cache = {}
    chiamate = []
    def wrapper(x):
        chiamate.append(x)
        if x not in cache:
            cache[x] = func(x)
        return cache[x]
    wrapper.cache = cache
    return wrapper

@memorizza
def quadrato(x):
    return x * x

def moltiplicatori():
    return [lambda x, k=k: x * k for k in range(3)]

c1 = contatore()
c2 = contatore(10)
c1()
c1(5)
c2()
quadrato(3)
quadrato(3)
quadrato(4)
ms = moltiplicatori()
risultati = [m(2) for m in ms]
print(c1(), c2(), quadrato.cache, risultati)
