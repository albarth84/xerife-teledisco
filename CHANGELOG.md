# Novità di T-Disk

## 0.14.0 — 1 gennaio 2027

### Nuovo
- **Backup più veloci**: i blocchi piccoli dei backup (Proxmox Backup Server, restic) viaggiano riuniti in un solo messaggio, fino a 32 MB. Telegram limita il numero di messaggi, non i MB: prima, dopo circa 1.900 blocchi in un'ora, imponeva mezz'ora di pausa. Un blocco risulta salvato solo quando è davvero su Telegram.
- **Precedenza ai tuoi file**: mentre carichi qualcosa dal Mac, da Windows o dal server, i backup rallentano e lasciano libera quasi tutta la linea.
- T-Disk Server: con molti file l'elenco dell'unità si salva su Telegram meno spesso, per non togliere linea ai backup.

### Corretto
- Dopo una caduta della connessione T-Disk poteva ritentare centinaia di volte al secondo, fino a esaurire la memoria e riavviarsi. Ora fa un tentativo alla volta, con pause crescenti, e riprende da solo.
- Rileggere molti file piccoli, per esempio ripristinare un backup, era lentissimo: T-Disk faceva una richiesta a Telegram per ogni file e subiva pause di 30 secondi. Ora ne chiede fino a 100 insieme.
- La scheda Trasferimenti consumava quasi tutte le letture concesse da Telegram, controllando gli altri computer ogni 12 secondi anche a riposo. Ora controlla ogni 20 secondi durante i trasferimenti e ogni minuto quando è tutto fermo.

### Da sapere
- Aggiorna tutti i computer: le versioni precedenti non sanno leggere i blocchi raggruppati della cartella Backup. Tutti gli altri file non cambiano.
- Un computer con una versione precedente può credere eliminati i blocchi raggruppati e toglierli dall'elenco: la 0.14.0 riconosce questo caso e li tiene.

## 0.13.3 — 28 dicembre 2026

### Corretto
- T-Disk Server: con molti file in arrivo insieme (Proxmox Backup Server) la memoria cresceva fino a bloccare il servizio e, su Proxmox, lo stato di tutte le macchine. Ora invia al massimo 4 file alla volta e gli altri aspettano; il limite si cambia con `TDISK_INVII` in `/etc/tdisk/tdisk.env`.
- Quando Telegram impone una pausa per i troppi messaggi (succede con migliaia di file piccoli), gli invii aspettano e riprendono da soli invece di dare errore.

## 0.13.2 — 28 dicembre 2026

### Corretto
- Windows: possibile errore all'apertura della finestra facendo clic più volte sull'icona nell'area di notifica.

## 0.13.1 — 24 dicembre 2026
### Nuovo
- Windows: **simboli in Esplora file**, come sul Mac. Nuvola per ciò che è solo su Telegram, spunta verde per ciò che è anche sul computer, freccia arancione per ciò che si sta caricando. Si attivano da Impostazioni › Simboli in Esplora file.
### Corretto
- Mac: anche i file inviati direttamente, senza cache, mostrano il simbolo del caricamento.

## 0.13.0 — 24 dicembre 2026
### Nuovo
- **App nativa per Mac** (Swift), senza Electron: più leggera, con simboli nel Finder per i file su Telegram, sul Mac o in caricamento.
- **App nativa per Windows** (C#), senza Electron, con installer e versione portatile.
- **T-Disk Server si aggiorna dalla pagina web** (Impostazioni › Aggiornamenti). Se la versione nuova non parte, torna da solo alla precedente; durante un backup di Proxmox non si avvia.
- Mac: nella barra laterale del Finder l'unità può comparire come **T-Disk** invece di "fuse-t".
- **Trasferimenti di tutti i computer**: si vede cosa sta caricando ognuno, a che velocità e cosa ha in coda.
- T-Disk Server: anche nella pagina web ci sono i trasferimenti di tutti i computer e il cestino.
- Ripristino dal backup: si sceglie tra **posizione originale** e un'altra cartella. Se il file esiste già si può sostituire o tenere entrambi.
- Windows: nei backup non compaiono più i finti Immagini, Musica e Video dentro Documenti.
- Backup: non si può più scegliere l'intero disco, che su Mac salvava il sistema ma non i documenti.
- **Cestino**: ciò che elimini dall'unità resta nell'app per 30 giorni. Si può sfogliare, ripristinare (anche un solo file) o svuotare; dopo 30 giorni si cancella da solo. La cancellazione definitiva vale anche per Telegram, canali compresi.
- **Italiano come lingua principale.** Il portoghese non c'è più; resta l'inglese come seconda lingua.
- Le cartelle dei file sincronizzati dalle chat hanno nomi italiani: Foto, Video, Musica, Documenti, Programmi, Archivi, Altro.
### Da sapere
- Mac: ora serve **macOS 14** o successivo.
- Aggiorna tutti i computer: le versioni precedenti non conoscono il cestino.

## 0.12.0 — 23 dicembre 2026
### Nuovo
- **Backup del computer** su Mac e Windows: scegli cartelle, giorni e ora. I dati sono cifrati, parte solo ciò che cambia e restano le versioni precedenti.
- **Recupero dei file**: scegli la data, apri le cartelle o cerca per nome, guarda l'anteprima e ripristina anche un solo file.
- **T-Disk Server**: dalla pagina web si sfogliano i backup, con anteprima di foto (anche HEIC), video, audio, PDF e testi.
### Corretto
- Windows: "Avvia con Windows" resta attivo dopo aver salvato.

## 0.11.7 — 23 dicembre 2026
### Nuovo
- Nome del dispositivo mostrato in Telegram a scelta (Impostazioni › Generali).
- **T-Disk Server** per Proxmox: i backup delle VM vanno direttamente su Telegram, senza passare dal disco.
### Corretto
- **Invio diretto**: i file non vengono più copiati prima in una cartella temporanea del computer.

## 0.11.6 — 23 dicembre 2026
- Rimossa la sezione Time Machine: macOS non accetta i dischi creati da un'immagine.

## 0.11.5 — 23 dicembre 2026
### Corretto
- L'app per Mac non si blocca più quando una cartella montata smette di rispondere.
- Due computer con lo stesso account non si rimandano più l'indice di continuo.

## 0.11.4 — 22 dicembre 2026
### Corretto
- Due computer che salvano nello stesso momento non si cancellano più i file a vicenda.

## 0.11.3 — 22 dicembre 2026
- Le modifiche fatte su un computer compaiono sull'altro in pochi secondi.
- Mac: Time Machine sperimentale (poi rimosso nella 0.11.6).

## 0.11.2 — 22 dicembre 2026
### Corretto
- Windows: l'unità si monta correttamente anche con la versione portatile.
- Mac: FUSE-T si installa con un clic.

## 0.11.1 — 22 dicembre 2026
- L'app si chiama **T-Disk**; gli installer sono `T-Disk.exe` e `T-Disk-Portatile.exe`.

## 0.11.0 — 22 dicembre 2026
- Prima versione per **Mac**, in italiano e inglese, con aggiornamenti dalle impostazioni.
