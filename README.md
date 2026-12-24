<p align="center"><img src="assets/icon.png" width="112" alt="Logo di T-Disk"></p>
<h1 align="center">T-Disk</h1>
<p align="center"><b>Telegram come disco, su Mac e Windows.</b><br>Un'unità nel Finder o in Esplora file, con i file salvati in un canale privato del tuo account Telegram.</p>
<p align="center"><a href="../../releases/latest"><b>Scarica l'ultima versione</b></a> · <a href="CHANGELOG.md">Novità</a></p>

> [!WARNING]
> T-Disk è in fase di prova e non è un prodotto di Telegram. Non usarlo come unica copia di file importanti.

## Cosa fa
- **Unità senza limiti di spazio**: copi, apri e cancelli i file come su un disco normale. Si scaricano solo quando li apri.
- **Più computer**: con lo stesso account vedi gli stessi file ovunque, in pochi secondi.
- **Cartelle = canali privati**: ogni cartella diventa un canale privato e viceversa, anche dal telefono.
- **Cestino**: ciò che elimini resta recuperabile dall'app per 30 giorni, poi viene cancellato anche da Telegram.
- **File delle chat**: porta nell'unità i file che hai già su Telegram, senza ricaricarli.
- **Cifratura facoltativa** (AES-256): nemmeno Telegram può aprire i file. Se perdi la password non si recuperano.
- **Backup del computer**: cifrato, invia solo ciò che cambia e conserva le versioni precedenti. Puoi recuperare un singolo file di una certa data.

## Installazione
**Mac** (macOS 14 o successivo): apri il `.dmg` (`arm64` per Apple Silicon, `x64` per Intel) e trascina T-Disk in Applicazioni. L'app non è firmata con un account Apple: al primo avvio vai in *Impostazioni di Sistema › Privacy e sicurezza* e scegli **Apri comunque**. Se macOS chiede la password per il portachiavi, inseriscila e **non** scegliere "Ripristina predefiniti".

**Windows** (10 o 11, 64 bit): avvia `T-Disk.exe`, oppure `T-Disk-Portatile.exe` senza installare nulla. Se compare SmartScreen: *Ulteriori informazioni › Esegui comunque*.

Poi inquadra il QR code dal telefono: *Telegram › Impostazioni › Dispositivi › Collega dispositivo*.

## T-Disk Server
In `server/` c'è la versione senza finestra per Linux, pensata per un container Proxmox:
- **Proxmox**: un archivio "T-Disk" su cui i backup delle VM vanno direttamente su Telegram (`server/host`).
- **Altri computer e servizi**, per esempio Immich: backup con restic (`server/restic`).
- **Pagina web** protetta da password: stato, programmazione, ricerca e anteprima dei file nei backup.

Installazione, in un container Debian 13: copia il progetto in `/opt/tdisk`, esegui `sh /opt/tdisk/server/installa.sh` e poi `tdisk-server pagina`. In alternativa scarica `T-Disk-Server.tar.gz` dalla release. Gli aggiornamenti successivi si fanno dalla pagina web, in *Impostazioni › Aggiornamenti*. Usala solo nella rete di casa: la connessione non è cifrata.

## Limiti
- Il limite è la tua linea: per caricare e scaricare serve Internet.
- Telegram può cambiare regole o limitare gli account che ne fanno un uso eccessivo.
- Un file oltre 1,9 GB viene diviso in più messaggi, in modo trasparente.

## Compilare
Serve Node 20 o successivo e una chiave personale di [my.telegram.org](https://my.telegram.org) (mai quella di altre app):

```sh
npm install
node build/definir-chave.js <api_id> <api_hash>
npm test                       # prove, anche con l'unità montata davvero
sh build/baixar-rclone-mac.sh && sh build/baixar-restic-mac.sh
npm run mac                    # app per Mac (bastano gli strumenti da riga di comando)
```

Su Windows servono .NET 9 e NSIS: `bash build/baixar-win.sh`, poi `pwsh nativo/win/compila.ps1`. Compila fuori da iCloud Drive, altrimenti la firma dell'app per Mac non riesce.

**Lingue**: la chiave è il testo in italiano, le traduzioni in inglese sono in `src/idiomas/en.js`. `node build/chaves-idiomas.js` elenca quelle mancanti.

**Pubblicare**: aggiorna `package.json` e `CHANGELOG.md`, poi invia il tag `v<versione>`. GitHub compila e prova la versione Windows e prepara la release come bozza; `bash build/publicar-mac.sh` aggiunge quella per Mac e la pubblica. Il testo viene dal changelog.

## Struttura
| Percorso | Contenuto |
|---|---|
| `src/` | motore: Telegram, indice, unità, cifratura, sincronizzazione, backup |
| `nativo/` | app native per Mac (Swift) e Windows (C#) e il motore che usano |
| `server/` | T-Disk Server e pagina web |
| `test/` | prove automatiche |

## Origine e licenza
T-Disk nasce da [Xerife TeleDisco](https://github.com/XerifeTech-code/xerife-teledisco) di Xerife Tech. Licenza in [LICENCA.txt](LICENCA.txt). Include [rclone](https://rclone.org) (MIT), [restic](https://restic.net) (BSD) e, su Windows, [WinFsp](https://winfsp.dev) (GPLv3 con eccezione FLOSS).
