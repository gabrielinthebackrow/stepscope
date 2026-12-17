# trappola: del removes a name, not the object; trap: after del a the list is still alive through b, and del on a list item shifts the indexes
a = [1, 2, 3, 4]
b = a
del a
del b[1]
x = 10
y = x
x = 20
del y
try:
    print(y)
except NameError:
    print("y non esiste", b, x)
# ruff: noqa
