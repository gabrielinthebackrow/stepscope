# Stepscope - Product Requirements Document

Stato: bozza per revisione
Data: 2026-12-02

## 1. Sintesi

Stepscope e' un'app desktop gratuita e open source (Windows, macOS, Linux) che esegue un programma Python e permette di ripercorrerne l'esecuzione passo per passo, avanti e indietro, mostrando stack delle chiamate, oggetti in memoria con riferimenti a frecce e output. Fa quello che fa Python Tutor, ma in locale, senza i limiti di passi e di lunghezza del codice, con supporto alle librerie installate e con un'interfaccia moderna.

## 2. Problema

Python Tutor e' lo strumento di riferimento per capire cosa succede in memoria durante l'esecuzione, ma:

- si ferma intorno ai 1.000 passi e va in timeout su programmi lunghi;
- non supporta la maggior parte delle librerie esterne (numpy, pandas, ...);
- non supporta progetti su piu' file;
- richiede connessione e gira su server condivisi;
- ha un'interfaccia datata e poco curata.

Thonny offre stepping e vista heap in locale, ma con un'interfaccia datata e senza una timeline navigabile in stile Python Tutor.

## 3. Utenti

- **Primario**: studenti universitari che imparano Python (corsi di programmazione, IA, algoritmi e strutture dati).
- **Secondario**: docenti e tutor che spiegano aliasing, mutabilita', ricorsione e strutture dati.

## 4. Obiettivi

1. Visualizzare l'esecuzione di qualsiasi programma Python a riga di comando, a thread singolo, senza tetti fissi di passi o lunghezza.
2. Navigazione istantanea verso qualsiasi passo, anche in tracce da milioni di passi.
3. Supporto alle librerie installate dall'utente, con viste dedicate per numpy e pandas.
4. Interfaccia moderna, chiara, in italiano e inglese, con tema chiaro e scuro.
5. Installazione in un clic su tutti e tre i sistemi operativi, funzionante anche senza Python installato.

## 5. Non obiettivi

- Linguaggi diversi da Python.
- Visualizzazione di piu' thread o processi. Viene tracciato solo il thread principale; gli altri thread girano senza essere tracciati.
- Debug di programmi con interfaccia grafica (tkinter, pygame, Qt).
- Modifica del codice durante l'esecuzione o modifica dei valori delle variabili.
- Sandbox di sicurezza: il codice gira con i permessi dell'utente, come se fosse eseguito da terminale.
- Account, cloud, condivisione online, collaborazione.
- Firma del codice a pagamento (Apple Developer ID, certificati Windows).

## 6. Requisiti funzionali

### 6.1 Editor e file

- F1. Editor Monaco con evidenziazione della sintassi Python, numeri di riga, ricerca, annullamento.
- F2. Apertura e salvataggio di file `.py`; elenco dei file recenti.
- F3. Apertura di una cartella come progetto, con albero dei file nella barra laterale e scelta del file di avvio. Gli import tra file dello stesso progetto funzionano e vengono tracciati.
- F4. Schede multiple per i file aperti.
- F5. Punti di interruzione con un clic sul margine dell'editor.
- F6. Durante la visualizzazione l'editor e' in sola lettura; modificarlo invalida la traccia, con avviso.

### 6.2 Esecuzione

- F7. Pulsante Esegui (Ctrl/Cmd+Enter) e pulsante Stop (Esc).
- F8. La traccia arriva in diretta: si possono navigare i passi gia' registrati mentre il programma e' ancora in esecuzione.
- F9. `input()` funziona: quando il programma chiede un input, la console mostra un campo per rispondere.
- F10. Argomenti da riga di comando configurabili per ogni file.
- F11. Soglia di passi configurabile (predefinita 10.000). Al raggiungimento l'esecuzione va in pausa e l'utente sceglie se continuare (raddoppiando la soglia) o fermarsi. Si puo' disattivare del tutto.
- F12. Un programma infinito non blocca l'app: Stop termina il processo in meno di 1 secondo e la traccia registrata fino a quel punto resta navigabile.

### 6.3 Interprete e pacchetti

- F13. L'app include un Python 3.13 proprio, usato di default.
- F14. Rileva gli interpreti Python presenti nel sistema (PATH, venv nella cartella del progetto, conda) e permette di scegliere un percorso personalizzato. Versione minima supportata: 3.9.
- F15. Gestione pacchetti per l'ambiente dell'app: campo "installa pacchetto" (pip) e lista dei pacchetti installati, cosi' chi non ha Python puo' comunque usare numpy o pandas.

### 6.4 Navigazione della timeline

- F16. Passo avanti e indietro, primo e ultimo passo, salto a un numero di passo.
- F17. Cursore della timeline trascinabile, con indicatori per eccezioni, output, chiamate e punti di interruzione.
- F18. Fascia della profondita' dello stack sotto il cursore, per vedere a colpo d'occhio ricorsione e chiamate annidate.
- F19. Riproduzione automatica con velocita' regolabile (0,5x - 10x).
- F20. Vai al prossimo o precedente punto di interruzione.
- F21. Clic su una riga dell'editor: salta alla prossima o precedente esecuzione di quella riga.
- F22. Step over / step out: passo successivo nello stesso frame, oppure ritorno al chiamante.
- F23. Nell'editor: freccia piena sulla riga da eseguire, freccia chiara sulla riga appena eseguita (convenzione Python Tutor).

### 6.5 Visualizzazione dello stato

- F24. Colonna Frame: frame globale e frame delle funzioni attive, con variabili locali; valore di ritorno nel passo di return.
- F25. Colonna Oggetti: oggetti raggiungibili dalle variabili, con frecce dai riferimenti agli oggetti.
- F26. Rappresentazioni dedicate per: int, float, bool, None, str, list, tuple, set, frozenset, dict, istanze di classi definite dall'utente, classi, funzioni, lambda, generatori, range, bytes.
- F27. numpy `ndarray`: griglia con forma e dtype; per piu' di due dimensioni, navigazione per sezioni.
- F28. pandas `DataFrame` e `Series`: tabella con intestazioni, indice e dtype per colonna.
- F29. Altri oggetti di librerie (torch, sklearn, ...): scheda con tipo, `repr` abbreviato e attributi pubblici, espandibile.
- F30. Contenitori grandi: si vedono i primi N elementi (predefinito 100, configurabile) piu' la lunghezza totale.
- F31. I valori cambiati rispetto al passo precedente vengono evidenziati.
- F32. Opzione "valori semplici dentro i frame" (default attivo) oppure "tutto come oggetti", per mostrare anche l'aliasing di int e str.
- F33. Zoom, panoramica, adatta alla finestra; clic su una variabile per evidenziare il suo oggetto e il percorso della freccia.
- F34. Layout stabile: un oggetto mantiene la posizione tra un passo e l'altro, finche' esiste.
- F35. Moduli importati, funzioni built-in e oggetti della libreria standard non vengono mostrati come variabili globali, salvo attivazione esplicita.

### 6.6 Pannelli

- F36. Console: output del programma fino al passo corrente, con l'output del passo corrente evidenziato; campo di input per `input()`.
- F37. Albero delle chiamate: tutte le chiamate di funzione come albero (utile per la ricorsione); clic su un nodo per saltare a quella chiamata.
- F38. Errori: eccezione con traceback, riga sottolineata nell'editor, salto al passo dell'eccezione. Eccezioni catturate e non catturate sono distinte.

### 6.7 Esportazione

- F39. Esportazione della visualizzazione del passo corrente in PNG e SVG.

### 6.8 Impostazioni e sistema

- F40. Lingua: italiano o inglese (predefinita: lingua del sistema, se e' una delle due, altrimenti inglese).
- F41. Tema chiaro, scuro o di sistema; dimensione del carattere dell'editor.
- F42. Tutte le impostazioni dei punti F11, F14, F30, F32 e F35.
- F43. Aggiornamento automatico dalle release GitHub, con conferma dell'utente.
- F44. Scorciatoie da tastiera per tutte le azioni della timeline (lista visibile nelle impostazioni).
- F45. Ripristino all'avvio delle schede e del progetto aperti.

## 7. Requisiti non funzionali

| ID | Requisito | Obiettivo |
|---|---|---|
| N1 | Navigazione a un passo qualsiasi, traccia da 1M passi | < 100 ms |
| N2 | Avanzamento di un passo con frecce o tastiera | < 16 ms per passo gia' in cache |
| N3 | Avvio dell'app | < 2 s |
| N4 | RAM dell'app a riposo | < 250 MB su Windows e macOS (verificato sul PC di riferimento). Su Linux il motore di sistema WebKitGTK porta da solo la memoria a riposo a circa 500 MB (misurati 493-513 MB di PSS in totale, di cui circa 376 MB nel processo WebKitWebProcess): e' il valore atteso su Linux, e in CI il limite e' 750 MB |
| N5 | Velocita' di tracciamento, programma con poche decine di oggetti | >= 10.000 passi/s con il Python incluso (3.13); sugli interpreti piu' vecchi (3.9-3.11) best effort |
| N6 | Stop | processo terminato entro 1 s |
| N7 | Dimensione dell'installer | circa 40-60 MB (include Python) per gli installer che usano il webview di sistema (deb, rpm, msi, nsis, dmg); l'AppImage include anche GTK e WebKit e ha un budget di 160 MB. Verifica: `npm run check-bundle` dopo `tauri build` (controlla anche che Python 3.13 sia nel pacchetto e che i file del tracer siano identici, per SHA-256, a quelli di `tracer/`) |
| N8 | Piattaforme | Windows 10+, macOS 12+ (Intel e Apple Silicon), Linux x86_64 (AppImage, deb, rpm) |
| N9 | Accessibilita' | navigabile da tastiera, contrasto AA in entrambi i temi |
| N10 | Privacy | nessuna telemetria, nessuna connessione di rete tranne il controllo degli aggiornamenti |

## 8. Interfaccia

### 8.1 Layout

```
+---------------------------------------------------------------------------+
| [file tree]  main.py  utils.py      [Python 3.13 v]   [Run] [Stop]   [*]  |
+----------------+---------------------------+------------------------------+
| Files          |  Editor (Monaco)          |  Frames      |  Objects      |
| (solo con      |  -> riga corrente         |  global      |  [list]       |
|  progetto      |  breakpoint nel margine   |  fact(n=3)   |  [dict]       |
|  aperto)       |                           |  ...  ------>|  ...          |
|                +---------------------------+------------------------------+
|                |  Console | Call tree | Problems                           |
+----------------+----------------------------------------------------------+
| |< < [>] > >|  1x   [====o==========|=====x=======]   1.204 / 58.330      |
|                     [stack depth band ___/\__/\/\___]                     |
+---------------------------------------------------------------------------+
```

- Barra superiore: schede dei file, selettore dell'interprete, Esegui/Stop come azione principale, impostazioni.
- Area centrale divisa in editor (sinistra) e visualizzazione (destra), con separatore trascinabile.
- Pannello inferiore a schede: Console, Albero delle chiamate, Problemi.
- Timeline a tutta larghezza in basso, sempre visibile.
- Barra laterale dei file solo quando e' aperto un progetto.

### 8.2 Linee guida visive

- Stile neutro: superfici grigio chiaro o scuro, un solo colore d'accento per l'azione principale e il passo corrente.
- Rosso solo per le eccezioni, ambra per i valori cambiati.
- Font: Inter per l'interfaccia, JetBrains Mono per codice e valori.
- Bordi sottili, angoli leggermente arrotondati, ombre minime.
- Canvas di visualizzazione con griglia di punti leggera e controlli di zoom fluttuanti.

### 8.3 Riferimenti (Mobbin)

| Riferimento | Cosa prendere |
|---|---|
| [Grok - editor e console Python](https://mobbin.com/screens/a9172fa2-a6bb-4125-b259-f61ac8d213a8) | Editor pulito con Run in alto e console in basso, molto spazio bianco |
| [Browserbase - playground](https://mobbin.com/screens/8fd030b5-9c49-43b4-8c2e-f422271a476e) | Banner "sola lettura durante l'esecuzione" con Stop evidente |
| [Bolt.new - editor](https://mobbin.com/screens/38707e43-1f98-49b6-9d21-7c607db610d3) | Albero dei file e pannello inferiore a schede |
| [Hex - notebook](https://mobbin.com/screens/25981136-f053-43b5-a2b1-1f69ee52dee6) | Tabella dati con tipo per colonna (vista pandas) e chip delle variabili |
| [Sentry - session replay](https://mobbin.com/screens/773f755a-fb69-41da-b630-2a65fe5afad2) | Timeline con marcatori colorati per evento e lista eventi cliccabile |
| [Hotjar - recording](https://mobbin.com/screens/f25b3dae-fffb-4492-a25e-902481ead9d3) | Barra di riproduzione con velocita' e segmenti di attivita' |
| [Mixpanel - replay](https://mobbin.com/screens/cec0ac25-0558-4e26-8268-cdb53cfdaf67) | Tracce multiple sotto il cursore (idea per la fascia di profondita') |
| [Runway - workflow canvas](https://mobbin.com/screens/16aa61e3-22ee-4ce3-be85-054705981f11) | Nodi collegati da curve, controlli di zoom fluttuanti |
| [fal - workflow canvas](https://mobbin.com/screens/281cb501-ce68-4719-9cec-d36e7fae0715) | Canvas con griglia di punti e barra strumenti minimale |

## 9. Distribuzione

- Repository pubblico GitHub, licenza MIT.
- Release generate da GitHub Actions per ogni tag `v*`: installer NSIS (Windows), DMG (macOS Intel e Apple Silicon), AppImage, deb e rpm (Linux).
- App non firmate: il README spiega come superare l'avviso SmartScreen su Windows e come aprire l'app su macOS (Impostazioni > Privacy e sicurezza > Apri comunque).
- Aggiornamenti automatici tramite il file `latest.json` delle release GitHub.

## 10. Criteri di accettazione

1. Un programma ricorsivo (per esempio fattoriale o Fibonacci ingenuo) da 500.000 passi viene tracciato fino alla fine; ogni passo e' raggiungibile dal cursore in meno di 100 ms.
2. `while True: pass` viene fermato con Stop e la traccia parziale resta navigabile.
3. Uno script che usa numpy e pandas da un venv dell'utente mostra array e DataFrame con le viste dedicate.
4. Un progetto con due moduli che si importano a vicenda viene tracciato attraversando entrambi i file.
5. `input()` riceve il valore digitato in console e il programma prosegue.
6. Un `IndexError` non catturato e' segnato sulla timeline, sottolineato nell'editor e mostrato con il traceback.
7. Due variabili che puntano alla stessa lista mostrano due frecce verso un solo oggetto; dopo `b = a.copy()` gli oggetti diventano due.
8. L'interfaccia e' completamente tradotta in italiano e inglese, senza stringhe mancanti. Sono tradotti i messaggi dell'applicazione che uno studente incontra nell'uso normale: Python non trovato, non utilizzabile o troppo vecchio; installazione rifiutata perche' un'esecuzione o un'installazione e' in corso; nome di pacchetto non valido; salvataggio non riuscito; cartella del progetto illeggibile; preparazione dell'ambiente alla prima esecuzione non riuscita; download o verifica della firma di un aggiornamento non riusciti. L'output di Python, i traceback, l'output di pip e il testo del sistema operativo restano come sono; gli altri messaggi interni (per esempio un errore dell'archivio della traccia o una risposta IPC corrotta) restano in inglese.
9. Gli installer si installano e avviano su Windows 11, macOS (Apple Silicon) e Ubuntu 24.04 su una macchina senza Python.
10. Un aggiornamento pubblicato su GitHub viene proposto e installato dall'app.

## 11. Rischi

| Rischio | Mitigazione |
|---|---|
| Il tracciamento di programmi con heap grandi e' lento | Delta tra passi, anteprime limitate dei contenitori, filtro dei moduli; benchmark nel TDD |
| Le tracce lunghe occupano molto disco | Compressione, una sola traccia per scheda, cancellata alla chiusura |
| macOS blocca l'app non firmata | Firma ad hoc e istruzioni nel README |
| Librerie con oggetti che rompono `repr` o l'introspezione | Introspezione protetta: in caso di errore si mostra solo il tipo |
| Le versioni di Python dell'utente differiscono | Tracer compatibile 3.9-3.14, test in CI su tutte le versioni |
