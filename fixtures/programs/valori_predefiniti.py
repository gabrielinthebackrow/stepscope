def conta(x, visti=[]):
    visti.append(x)
    return len(visti)

def scala(a, b=2, *, k=10, nome="s"):
    return a * b * k

n1 = conta(1)
n2 = conta(2)
print(n1, n2, scala(3))
fs = [lambda i=i: i for i in range(2)]
