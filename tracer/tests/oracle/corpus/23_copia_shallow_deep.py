# trappola: shallow copy shares inner lists, deepcopy does not; trap: after piatta[0].append(99) copia1 changes too
import copy
originale = [[1, 2], [3, 4]]
copia1 = originale.copy()
copia2 = copy.deepcopy(originale)
copia1[0].append(99)
copia1.append([5])
print(originale, copia1, copia2)
# ruff: noqa
