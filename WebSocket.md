# Lezione: WebSocket e multiplayer autoritativo

## 1. Il problema di partenza: HTTP non basta

HTTP è un protocollo **request/response** e **half-duplex a iniziativa del client**: il client chiede, il server risponde, la connessione (logicamente) si chiude. Il server **non può parlare per primo**. Per un gioco in tempo reale questo è fatale: quando l'avversario muove, il *tuo* browser deve esserne informato *senza* averlo chiesto.

Le soluzioni storiche (polling, long-polling, Server-Sent Events) sono tutti *workaround* su un canale nato unidirezionale. Il **WebSocket** (RFC 6455) risolve il problema alla radice: stabilisce un canale **full-duplex, persistente, bidirezionale** su una singola connessione TCP. Entrambi i lati possono inviare in qualsiasi momento.

## 2. L'handshake: come nasce un WebSocket da una richiesta HTTP

Il colpo di genio del protocollo è che **riusa HTTP per aprirsi**, così passa attraverso firewall e proxy come traffico web normale. Il client manda una GET speciale:

```http
GET / HTTP/1.1
Host: localhost:8000
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==
Sec-WebSocket-Version: 13
```

Il server risponde con lo status **101 Switching Protocols**, dimostrando di aver capito il protocollo tramite un hash della chiave (`Sec-WebSocket-Accept` = base64(SHA1(key + GUID magico))). Da quel momento **la stessa connessione TCP smette di parlare HTTP** e diventa un canale di *frame* WebSocket.

Nel nostro codice questo è tutto racchiuso in una riga:

```js
const wss = new WebSocketServer({ server });
```

Passando l'oggetto `server` HTTP, la libreria `ws` intercetta l'evento `upgrade` di quel server. Ecco perché **lo stesso processo sulla stessa porta 8000** serve sia i file statici (via `http.createServer`) sia i WebSocket: le richieste normali ottengono file, quelle con header `Upgrade: websocket` vengono dirottate a `wss`. Un solo *origin*, zero problemi di CORS.

## 3. Cosa viaggia dopo: i frame (e perché non ci pensiamo)

Dopo l'handshake i dati viaggiano in **frame** binari con: un *opcode* (testo, binario, ping, pong, close), un bit FIN (per messaggi frammentati), e — regola di sicurezza — **i frame client→server sono sempre "mascherati"** con XOR (per prevenire certi attacchi ai proxy).

La bellezza è che `ws` gestisce tutto questo. Il nostro codice vede solo eventi semantici:

```js
ws.on('message', (raw) => { ... });   // un messaggio completo è arrivato
ws.on('close',   () => { ... });      // la connessione si è chiusa
```

Noi lavoriamo a livello di **messaggi applicativi**, non di byte.

## 4. Sotto tutto c'è TCP: due garanzie che sfruttiamo

WebSocket vive su TCP, che ci regala due proprietà su cui il nostro design fa affidamento silenzioso:

1. **Consegna affidabile e ordinata**: i messaggi di *una singola connessione* arrivano nell'ordine di invio, senza perdite. Quindi se un giocatore manda `move A` poi `move B`, il server li vede in quest'ordine. Non dobbiamo numerare i messaggi.
2. **Orientato alla connessione**: quando cade, TCP (di solito) genera un evento `close`. È il nostro segnale per smontare la room.

Attenzione al "di solito" — ci torno nei limiti (§10).

## 5. L'architettura: il server autoritativo

Questo è un **principio cardine del multiplayer**, non un dettaglio implementativo. Esistono due filosofie:

- **Peer-to-peer / client autoritativo**: i client si scambiano le mosse e ognuno calcola il proprio stato. Semplice, ma fragile: i due stati possono **divergere** (bug, latenza) e un client modificato può **barare**.
- **Server autoritativo** (la nostra scelta): esiste **una sola copia vera** dello stato, sul server. I client sono "terminali stupidi": inviano *intenzioni* ("vorrei giocare nella cella 4") e **disegnano ciò che il server dice**.

Nel nostro `handleMove` questo è esplicito: il client non decide nulla. Manda `{type:'move', index}` e il server **valida e decide**:

```js
if (player.mark !== room.current) return;   // non è il tuo turno → ignorato
if (room.board[index] !== '') return;        // cella occupata → ignorato
```

Conseguenza didattica: **è impossibile barare** dal client (giocare fuori turno, sovrascrivere una cella, muovere per l'avversario). Anche se modifichi `online.js` nel browser, il server rifiuta. E i due client **non possono divergere**, perché entrambi ricevono lo *stesso* messaggio `update` con lo *stesso* stato.

Il "linguaggio" tra client e server è il nostro **protocollo a messaggi** — di fatto un'API su WebSocket:

```
Client → Server:  create · join · quick · move · rematch · leave
Server → Client:  waiting · start · update · rematchOffered · opponentLeft · error
```

## 6. Il cuore della tua domanda: perché NON ci sono race condition

Qui arriva la parte più importante, e la ragione per cui puoi dormire sonni tranquilli sul quick match e sulle room. La risposta sta nel **modello di concorrenza di Node.js**.

### 6.1 Node è single-threaded con event loop

Contrariamente a un server threaded classico (un thread per connessione, in Java/C++), **Node esegue tutto il tuo JavaScript su un solo thread**. Gli eventi — un messaggio WebSocket, una connessione, una `close` — vengono messi in **coda** ed eseguiti **uno alla volta**.

### 6.2 La semantica "run-to-completion"

Questa è la proprietà chiave. Quando l'event loop preleva un evento e chiama il tuo handler, **quell'handler viene eseguito fino alla fine senza interruzioni** prima che qualsiasi altro evento venga processato. Non esiste *preemption*: nessun altro handler può "intromettersi" a metà del tuo.

L'unica eccezione è quando incontri un `await` (o una callback asincrona): lì la funzione **cede** il controllo all'event loop, che può eseguire altro. **Questo è il punto critico:**

> **Tutti i nostri handler (`handleCreate`, `handleJoin`, `handleQuick`, `handleMove`, `handleRematch`, `leaveCurrentRoom`) sono completamente sincroni. Nessuno contiene `await`.**

Verifica pure: non c'è un solo `await` dentro quelle funzioni. `send()` stesso è sincrono (`ws.send` accoda il byte e ritorna). Di conseguenza **ogni handler è atomico rispetto agli altri**: si comporta come una sezione critica protetta da un lock, *senza* aver bisogno di alcun lock.

### 6.3 Perché questo elimina le race classiche

La race condition canonica è il **read-modify-write concorrente**: due thread leggono `x`, entrambi calcolano `x+1`, entrambi scrivono → un incremento perso. Richiede che due flussi di esecuzione tocchino la stessa memoria *nello stesso istante*.

Nel nostro server ci sono stati mutabili condivisi: la `Map rooms` e la variabile `waiting`. In un server threaded, accedervi da due connessioni richiederebbe **mutex, semafori, strutture lock-free**. Da noi **no**, perché non esistono "due flussi nello stesso istante": c'è un solo thread e gli handler non cedono mai a metà. L'event loop **serializza** naturalmente ogni accesso.

Lo dico come slogan da ricordare: **in Node, la concorrenza è cooperativa e a grana di "turno dell'event loop", non preventiva a grana di istruzione.** Finché non metti un `await` in mezzo, la tua funzione è una transazione atomica.

> 🧪 **Provalo**: `npm run demo:atomicity` (script `test/atomicity-demo.js`) mette a confronto la versione sincrona con una che inserisce un `await` nella sezione critica del quick match, mostrando dal vivo la *race* che ne risulta.

## 7. Il ciclo di vita di una Room (macchina a stati)

Una room è un piccolo automa. Stati: `VUOTA → IN_ATTESA (1 giocatore) → IN_GIOCO (2 giocatori) → [fine partita] → IN_GIOCO (rematch)…`, e in qualsiasi momento → `DISTRUTTA` (su `leave`/`close`).

### Creazione (`handleCreate`)

```js
leaveCurrentRoom(ws);          // (a) esci da un'eventuale room precedente
const code = makeRoomCode();   // (b) codice 4 cifre univoco
const room = createRoom(code); // (c) crea e inserisce in `rooms`
room.players.push({ ws, mark: 'X', name });
ws._roomCode = code;           // (d) "etichetta" il socket con la sua room
send(ws, { type: 'waiting', code });
```

Due dettagli didattici importanti:

- **(a) Invariante "un socket, una room"**: ogni handler di ingresso inizia con `leaveCurrentRoom`. È una *precondizione difensiva* che garantisce che un giocatore non possa trovarsi simultaneamente in due room (es. clicca Create e poi Join).
- **(d) La "backreference" `ws._roomCode`**: attacchiamo al socket il codice della sua room. È il modo O(1) per ritrovare la room a partire dal socket in `handleMove`/`leave`, senza scandire la Map. È un pattern comune: *annotare l'oggetto-connessione con il contesto di sessione*.

**L'unicità del codice — un caso da manuale di "atomicità gratuita"**

```js
function makeRoomCode() {
  let code;
  do { code = String(Math.floor(1000 + Math.random()*9000)); }
  while (rooms.has(code));   // ripeti finché non è libero
  return code;
}
```

Ti chiederai: *"e se due `create` arrivano insieme e generano lo stesso codice?"* Non può succedere. `handleCreate` fa `makeRoomCode()` **e** `rooms.set(code, room)` **all'interno dello stesso handler sincrono**, senza `await` in mezzo. Quindi tra il controllo `rooms.has(code)` e l'inserimento nessun altro handler può girare. In un mondo threaded servirebbe un lock ("check-then-act" è la ricetta classica delle race); qui l'event loop te lo regala.

### Join (`handleJoin`)

```js
const room = rooms.get(code);
if (!room) return send(ws, {type:'error', message:'No room with that code.'});
if (room.players.length >= 2) return send(ws, {type:'error', message:'That room is full.'});
room.players.push({ ws, mark:'O', name });
startGame(room);
```

**Il caso di concorrenza più istruttivo**: due sconosciuti provano a entrare nella stessa stanza nello stesso momento. I due messaggi `join` finiscono in coda e vengono eseguiti **in sequenza**:

- 1° join: `players.length` è 1 → entra come O, `startGame`, ora sono 2.
- 2° join: `players.length` è 2 → `error: room full`.

Nessun blocco, nessun terzo giocatore intrufolato, nessuna corruzione. Di nuovo: atomicità dell'handler.

### Distruzione (`leaveCurrentRoom`)

```js
if (waiting === ws) waiting = null;      // se ero in coda quick, esco
const code = ws._roomCode;
ws._roomCode = null;
const room = rooms.get(code);
if (!room) return;
const opp = opponentOf(room, ws);
rooms.delete(code);                       // la room muore appena uno esce
if (opp) { opp.ws._roomCode = null; send(opp.ws, {type:'opponentLeft'}); }
```

Scelta di design: **la room si distrugge non appena un giocatore esce** (niente "attesa di riconnessione"). L'avversario riceve `opponentLeft`. È una macchina a stati semplice e priva di stati-zombie.

## 8. Quick match: la coda a slot singolo

```js
function handleQuick(ws, name) {
  leaveCurrentRoom(ws);
  if (waiting && waiting.readyState === waiting.OPEN && waiting !== ws) {
    const other = waiting;
    waiting = null;                 // (1) consuma lo slot PRIMA di appaiare
    /* crea room, push(other=X), push(ws=O), startGame */
  } else {
    waiting = ws;                   // (2) diventa tu l'attesa
    ws._pendingName = name;
    send(ws, { type:'waiting', code:null });
  }
}
```

Il modello mentale: `waiting` è **una casella con un posto solo**. O è vuota (`null`) o contiene *l'unico* giocatore in attesa. Analizziamo le insidie che il codice evita:

**a) Auto-appaiamento.** Il guard `waiting !== ws` impedisce che un giocatore che clicca Quick due volte venga appaiato **con se stesso**. Senza quel controllo creeresti una room con lo stesso socket due volte: un bug sottile e insidioso.

**b) Il socket in attesa nel frattempo si è disconnesso.** Due difese in profondità:

- Quando quel socket chiude, il suo handler `close` → `leaveCurrentRoom` → `waiting = null`. La casella si svuota da sola.
- In più, `handleQuick` ricontrolla `waiting.readyState === OPEN`. Se per qualche motivo l'evento `close` non è ancora stato processato ma il socket è già in chiusura, `readyState` (aggiornato sincronicamente dalla libreria) non è `OPEN` e non lo appaiamo. È la classica **cintura + bretelle**.

**c) Race di pairing?** Immagina A, B, C che cliccano quasi insieme. I messaggi si serializzano:

```
quick(A):  waiting vuota → waiting = A,  A riceve "waiting"
quick(B):  waiting = A (aperto, ≠ B) → appaia A–B, waiting = null
quick(C):  waiting vuota → waiting = C,  C riceve "waiting"
```

Sempre coerente. E nota il punto **(1)**: azzeriamo `waiting = null` **prima** di costruire la room. Anche se costruire la room lanciasse un'eccezione, non resteremmo con un `waiting` che punta a un socket già appaiato. (In un design con `await` tra "leggi waiting" e "azzera waiting" ci sarebbe invece una vera finestra di race — ecco perché la sincronicità è preziosa.)

## 9. Validazione della mossa e sincronizzazione dello stato

```js
function handleMove(ws, index) {
  const room = rooms.get(ws._roomCode);
  if (!room || room.players.length < 2 || room.over) return;
  const player = room.players.find(p => p.ws === ws);
  if (!player) return;
  if (player.mark !== room.current) return;   // turno
  if (!Number.isInteger(index) || index<0 || index>8) return; // input
  if (room.board[index] !== '') return;        // cella libera
  /* applica mossa, calcola win/draw/turno */
  broadcastState(room);                         // stessa verità a entrambi
}
```

Osserva la **cascata di validazioni**: esistenza della room, partita non finita, mittente legittimo, è il suo turno, indice valido, cella libera. Solo se *tutte* passano la mossa viene applicata. Poi `broadcastState` invia a **entrambi** lo stesso `{board, current, over, winningLine, scores}`.

Questo realizza il pattern di **state synchronization**: il server non manda "l'avversario ha giocato in 4", manda **l'intero stato risultante**. I client fanno un semplice *replace-and-render* (in `online.js`, la funzione `applyState`). È più robusto degli "eventi incrementali": se anche un messaggio andasse perso (non con TCP, ma in generale), il successivo stato completo risana tutto. Nessuna deriva possibile.

E la mossa dopo un `opponentLeft`? La room è stata `delete`-ata e `ws._roomCode = null`, quindi `rooms.get(undefined)` → `undefined` → `handleMove` ritorna subito. Nessun crash.

## 10. Onestà intellettuale: dove il modello ha dei limiti

Un buon corso dice anche cosa il sistema **non** garantisce:

1. **Connessioni half-open.** Se un client sparisce brutalmente (cavo staccato, Wi-Fi morto) **senza** un `close` TCP pulito, il server potrebbe non accorgersene per molto tempo (finché un `send` non fallisce o TCP va in timeout, anche minuti). La room resterebbe "appesa". La cura standard è un **heartbeat ping/pong** (la libreria `ws` offre `ws.ping()` e l'evento `pong`): mandi un ping periodico e chiudi i socket che non rispondono. **Non l'abbiamo implementato** — coerente con lo scope "lean" e "niente riconnessione" del piano.

2. **Nessuna persistenza.** `rooms` e `waiting` vivono in memoria. Riavvii il server → tutte le partite svaniscono. Per produzione servirebbe uno store esterno (es. Redis), che però **reintrodurrebbe** i problemi di concorrenza (più processi/macchine che toccano lo stesso stato) e richiederebbe operazioni atomiche lato Redis o lock distribuiti.

3. **Un solo processo.** Tutta l'argomentazione "niente lock" **vale perché c'è un solo event loop**. Il giorno in cui scalassi con il modulo `cluster` di Node o più istanze dietro un load balancer, due processi potrebbero servire i due giocatori della stessa room: lì `rooms` in memoria locale **non basta più** e i ragionamenti di §6 crollano. È il compromesso classico: *la semplicità della concorrenza cooperativa in cambio del non poter scalare orizzontalmente banalmente*.

4. **Nessun rate-limiting.** Un client malevolo può inondare di messaggi. Gli handler li validano tutti, ma un `while(true) send(move)` consuma CPU. In produzione: throttling.

## 11. Il lato client: `online.js` come "specchio"

Per chiudere il cerchio: il client incarna il principio "disegna ciò che il server dice".

- Apre **un** WebSocket (lazy, alla prima azione online) e ne ascolta i `message`.
- Non calcola **mai** vittorie o turni. Alla ricezione di `update`, la sua `applyState` copia lo stato del server nell'oggetto `state` condiviso e chiama `renderBoard()` — la stessa funzione di rendering della modalità locale. **Un solo motore di disegno, alimentato dal server.**
- Il click su una cella non modifica nulla localmente: chiama `OnlineClient.handleMove` che si limita a `send({type:'move', index})`. La cella si "riempie" solo quando torna l'`update`. (C'è un micro-costo di latenza percepita — il round-trip — che nei giochi veloci si maschera con la *client-side prediction*, un argomento avanzato che qui non ci serve.)

---

## Appendice — Diagramma di sequenza completo

Il ciclo `create → join → move → rematch → leave`. `A` = creatore (diventa X), `B` = chi si unisce (diventa O).

```mermaid
sequenceDiagram
    participant A as Client A
    participant S as Server
    participant B as Client B
    A->>S: {create, name}
    Note over S: leaveCurrentRoom(A)<br/>code = makeRoomCode()<br/>rooms[code] = {players:[A:X]}
    S-->>A: {waiting, code}
    Note over A,B: A condivide il codice con B (fuori banda)
    B->>S: {join, code, name}
    Note over S: push(B:O); startGame()<br/>current = startingMark ("X")
    S-->>A: {start, mark:X, opp:B, state}
    S-->>B: {start, mark:O, opp:A, state}
    A->>S: {move, index:0}
    Note over S: valida turno + cella<br/>board[0]=X; switch → O
    S-->>A: {update, state}
    S-->>B: {update, state}
    B->>S: {move, index:4}
    Note over S: board[4]=O; switch → X
    S-->>A: {update, state}
    S-->>B: {update, state}
    Note over S: … finché findWin() o pareggio …
    S-->>A: {update, over, winningLine, scores}
    S-->>B: {update, over, winningLine, scores}
    A->>S: {rematch}
    Note over S: rematch = {X} (size 1)
    S-->>B: {rematchOffered}
    B->>S: {rematch}
    Note over S: size 2 → startGame<br/>startingMark → O (alterna)
    S-->>A: {start, current:O}
    S-->>B: {start, current:O}
    A->>S: {leave} (oppure socket close)
    Note over S: rooms.delete(code)
    S-->>B: {opponentLeft}
```

Versione testuale (per editor senza rendering Mermaid):

```
   Client A            Server (rooms, waiting)             Client B
      │  {create, name:"A"}    │                              │
      │───────────────────────▶│  leaveCurrentRoom(A)         │
      │                        │  code="4821"; rooms[code]={A:X}
      │   {waiting, "4821"}    │                              │
      │◀───────────────────────│                              │
      │        (A condivide "4821" con B, fuori banda)        │
      │                        │      {join,"4821",name:"B"}  │
      │                        │◀─────────────────────────────│
      │                        │  push(B:O); startGame        │
      │  {start,X,opp:B,state} │       {start,O,opp:A,state}  │
      │◀───────────────────────│─────────────────────────────▶│
      │   {move, index:0}      │                              │
      │───────────────────────▶│  valida; board[0]=X; →O      │
      │      {update}          │        {update}              │
      │◀───────────────────────│─────────────────────────────▶│
      │                        │      {move, index:4}         │
      │                        │◀─────────────────────────────│
      │                        │  board[4]=O; →X              │
      │      {update}          │        {update}              │
      │◀───────────────────────│─────────────────────────────▶│
      │            … finché findWin() o pareggio …            │
      │   {update, over}       │        {update, over}        │
      │◀───────────────────────│─────────────────────────────▶│
      │   {rematch}            │                              │
      │───────────────────────▶│  rematch={X} (size 1)        │
      │                        │   {rematchOffered} ─────────▶│
      │                        │      {rematch}               │
      │                        │◀─────────────────────────────│
      │                        │  size 2 → startGame; →O      │
      │  {start, current:O}    │    {start, current:O}        │
      │◀───────────────────────│─────────────────────────────▶│
      │   {leave} (o close)    │                              │
      │───────────────────────▶│  rooms.delete("4821")        │
      │                        │   {opponentLeft} ───────────▶│
```

**Variante quick match** (sostituisce `create` + `join`): entrambi mandano `{quick}`. Il primo riceve `{waiting, code:null}` e occupa lo slot `waiting`; il secondo trova lo slot pieno → il server crea la room al volo, assegna X (chi attendeva) e O (l'ultimo arrivato) e manda `start` a entrambi. Da lì in poi il flusso è identico.

---

## In una frase da esame

> Il WebSocket ci dà un **canale full-duplex persistente** (nato da un upgrade HTTP, su TCP affidabile e ordinato); il pattern **server-autoritativo** garantisce coerenza e anti-cheat perché esiste una sola copia dello stato e i client la specchiano; e la **correttezza rispetto alla concorrenza** deriva non da lock, ma dal **modello single-thread + run-to-completion di Node**, che rende ogni handler sincrono una transazione atomica sullo stato condiviso `rooms`/`waiting` — a condizione (fondamentale) di non introdurre mai un `await` a metà di una sezione critica.
