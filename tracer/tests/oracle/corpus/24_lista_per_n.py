# trappola: [[0]*3]*3 repeats the same inner list; trap: griglia[0][0] = 1 changes all rows
griglia = [[0] * 3] * 3
giusta = [[0] * 3 for _ in range(3)]
griglia[0][0] = 1
giusta[0][0] = 1
print(griglia, giusta, griglia[0] is griglia[1])
# ruff: noqa
