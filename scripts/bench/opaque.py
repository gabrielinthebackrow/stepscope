"""A few dozen library objects (Path, Fraction, date, Decimal) alive in a list during a loop."""
import datetime
import decimal
import fractions
import pathlib

objects = []
for i in range(8):
    objects.append(pathlib.Path("/tmp/%d" % i))
    objects.append(fractions.Fraction(i + 1, 7))
    objects.append(datetime.date(2020, 1, i + 1))
    objects.append(decimal.Decimal("%d.5" % i))
total = 0
for i in range(10_000):
    total += i % 7
print(total, len(objects))
