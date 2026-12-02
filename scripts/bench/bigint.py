"""Two huge ints (beyond the str() digit limit) alive for ~30k steps."""
import math

big = math.factorial(20000)
near = 10 ** 1_000_000 + 12345  # close to a power of ten
total = 0
for i in range(10_000):
    total += i
print(len(str(total)), big > 0)
