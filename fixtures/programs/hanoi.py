def hanoi(n, origine, destinazione, appoggio, pioli, mosse):
    if n == 0:
        return
    hanoi(n - 1, origine, appoggio, destinazione, pioli, mosse)
    disco = pioli[origine].pop()
    pioli[destinazione].append(disco)
    mosse.append((origine, destinazione))
    hanoi(n - 1, appoggio, destinazione, origine, pioli, mosse)

pioli = {"A": [3, 2, 1], "B": [], "C": []}
mosse = []
hanoi(3, "A", "C", "B", pioli, mosse)
print(len(mosse), pioli)
