"""A few library objects (opaque in the display) alive for ~40k steps."""
import decimal
import fractions
import logging
import pathlib
import random

log = logging.getLogger("bench")
rng = random.Random(1)
path = pathlib.Path("/tmp")
price = decimal.Decimal("9.99")
ratio = fractions.Fraction(1, 3)
total = 0
for i in range(20_000):
    total += rng.randrange(10)
print(total, log.name, path, price, ratio)
