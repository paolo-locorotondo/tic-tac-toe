# Test & demo

Test automatici e dimostrazioni didattiche per il server multiplayer WebSocket ([../server.js](../server.js)).

## Prerequisiti

Installa le dipendenze una volta sola, dalla root del progetto:

```bash
npm install
```

(Serve il pacchetto `ws`, usato dai client di test.)

## Eseguire i test

Ogni test **avvia da solo** un'istanza del server su una porta dedicata (8101–8103) e la spegne al termine: **non** devi lanciare `npm start` a parte, e i test non interferiscono con un eventuale server di sviluppo sulla porta 8000.

Tutti in sequenza (dalla root):

```bash
npm test
```

Oppure singolarmente:

```bash
node test/e2e.js
node test/rematch-alternation.js
node test/heartbeat.js
```

Ogni test stampa `✓` per ogni asserzione superata ed esce con **codice ≠ 0** se qualcosa fallisce (così `npm test` si ferma al primo errore).

## Cosa verifica ciascun test

| File | Verifica |
|------|----------|
| `e2e.js` | Flusso completo del protocollo: creazione stanza + join, validazione autoritativa (mossa fuori turno / dopo fine partita ignorate), vittoria + punteggi, rematch, quick match, abbandono (`opponentLeft`), errore su codice inesistente. |
| `rematch-alternation.js` | Il rematch alterna il primo di mano (X → O → X) mantenendo i simboli fissi. |
| `heartbeat.js` | Il server rileva una connessione *half-open* — client "congelato" mettendo in pausa il socket, così smette di rispondere ai ping — la termina e avvisa l'avversario. Usa un `HEARTBEAT_MS` corto per essere rapido. |

## Dimostrazione didattica (non è un test)

```bash
npm run demo:atomicity      # oppure: node test/atomicity-demo.js
```

`atomicity-demo.js` mostra **perché** gli handler del server devono restare sincroni: inserendo un `await` nella sezione critica del quick match, il read-modify-write non è più atomico e due richieste simultanee producono una *race* (un giocatore resta orfano, nessuna stanza creata). Confronta la versione sincrona (reale) con quella "rotta". Approfondimento in §6 di [../WebSocket.md](../WebSocket.md).

## Note

- I test usano un piccolo helper condiviso, [`helpers.js`](helpers.js), che avvia/ferma il server e fornisce le utility client (`connect`, `next`, `assert`).
- Non c'è un framework di test esterno: sono script Node autonomi, per restare in linea con lo spirito "vanilla, zero dipendenze superflue" del progetto (l'unica dipendenza è `ws`).
