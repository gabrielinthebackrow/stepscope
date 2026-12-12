import heapq

compiti = []
heapq.heappush(compiti, (3, "studiare"))
heapq.heappush(compiti, (1, "colazione"))
heapq.heappush(compiti, (2, "palestra"))
heapq.heappush(compiti, (5, "dormire"))
primo = heapq.heappop(compiti)
numeri = [9, 4, 7, 1, 8, 2]
heapq.heapify(numeri)
piccoli = [heapq.heappop(numeri) for _ in range(3)]
print(primo, piccoli, compiti, numeri)
