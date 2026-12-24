using System.IO;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace TDisk;

public sealed class PaginaAccesso : Pagina {
    readonly ContentControl c = new(); string fatto = ""; bool telefono; readonly Image qr = new() { Width = 220, Height = 220, Margin = new(10) }; string dati = "";
    public override FrameworkElement Vista => c;
    public PaginaAccesso() => RenderOptions.SetBitmapScalingMode(qr, BitmapScalingMode.NearestNeighbor);
    public override void Aggiorna() {
        var st = M.Stato.S("status"); var k = $"{(st == "aguardando-qr" ? "desconectado" : st)}{telefono}{M.Stato.B("semRede")}";
        if (k != fatto) { fatto = k; c.Content = Costruisci(st); }
        var d = M.Stato.V("qr").S("dataUrl");
        if (d != dati && d.Contains(',')) { dati = d; var b = new BitmapImage(); b.BeginInit(); b.StreamSource = new MemoryStream(Convert.FromBase64String(d[(d.IndexOf(',') + 1)..])); b.CacheOption = BitmapCacheOption.OnLoad; b.EndInit(); qr.Source = b; }
    }
    FrameworkElement Costruisci(string st) {
        var logo = new Image { Source = new BitmapImage(new Uri("pack://application:,,,/icon.png")), Width = 72, HorizontalAlignment = HorizontalAlignment.Left }; var t = U.Titolo("T-Disk"); t.Margin = new(0, 12, 0, 0);
        UIElement[] e;
        switch (st) {
            case "reconectando": e = [new ProgressBar { IsIndeterminate = true, Height = 4 }, U.Dica(M.Stato.B("semRede") ? T("Nessuna connessione a Internet o Telegram non ha risposto. Nuovo tentativo automatico... (l'accesso resta salvato)") : T("Uso l'accesso salvato. Non serve scansionare di nuovo.")), U.Azione(T("Entra con un altro account"), () => M.Fai("pararReconexao"))]; break;
            case "aguardando-codigo": { var x = new TextBox { MaxLength = 8 }; e = [U.Dica(T("Inserisci il codice arrivato nell'app di Telegram.")), x, U.Azione(T("Entra"), () => M.Fai("entrar", null, x.Text), true)]; break; }
            case "aguardando-senha": { var x = new PasswordBox(); e = [U.Dica(T("Il tuo account ha una password per la verifica in due passaggi. Inseriscila per completare.")), x, U.Azione(T("Conferma"), () => M.Fai("senha", null, x.Password), true)]; break; }
            default:
                if (telefono) { var x = new TextBox { Text = "+39 " }; e = [x, U.Riga(U.Azione(T("Invia codice"), async () => { await M.Fai("qrCancelar"); await M.Fai("enviarCodigo", null, x.Text); }, true), U.Azione("QR Code", () => { telefono = false; Aggiorna(); return Task.CompletedTask; }))]; }
                else {
                    e = [new Border { Background = Brushes.White, CornerRadius = new(12), Width = 240, Height = 240, Child = qr, HorizontalAlignment = HorizontalAlignment.Left }, U.Dica(T("Sul telefono: Telegram > Impostazioni > Dispositivi > Collega dispositivo, poi inquadra il QR code.")), U.Azione(T("Telefono"), () => { telefono = true; Aggiorna(); return Task.CompletedTask; })];
                    if (st == "desconectado") M.Fai("qrIniciar");
                }
                break;
        }
        return U.Pila([logo, t, .. e]).Centro();
    }
}

public sealed class PaginaUnita : Pagina {
    readonly TextBlock stato = U.Dica(), file = U.Testo(), cart = U.Testo(), dim = U.Testo(), modo = U.Testo(); readonly ComboBox lettera = new() { MinWidth = 80 }; readonly StackPanel tr = new();
    readonly Button monta, smonta, apri; readonly Border winfsp; readonly ScrollViewer v;
    public override FrameworkElement Vista => v;
    public PaginaUnita() {
        monta = U.Azione(T("Monta unità"), () => M.Fai("montar", null, lettera.SelectedItem as string), true); smonta = U.Azione(T("Smonta"), () => M.Fai("desmontar")); apri = U.Azione(T("Apri in Esplora file"), () => { M.ApriUnita(); return Task.CompletedTask; }, true);
        winfsp = U.Scheda(null, U.Dica(T("Manca il componente <b>WinFsp</b>: senza, l'unità accetta solo file fino a 50 MB. È già incluso in T-Disk, basta installarlo (Windows chiederà il permesso).")), U.Azione(T("Installa WinFsp"), () => M.Fai("instalarWinfsp"), true));
        v = U.Pagina(T("Unità"), U.Scheda("T-Disk", stato, U.Voce(T("Lettera"), lettera), U.Riga(apri, monta, smonta)), winfsp, tr, U.Scheda(null, U.Voce(T("file"), file), U.Voce(T("cartelle"), cart), U.Voce(T("su Telegram"), dim), U.Voce(T("modalità"), modo)));
    }
    public override void Aggiorna() {
        var e = M.Stato; var m = e.V("mounted");
        stato.Text = M.Montata ? T("Montata — aprila da Esplora file come un normale disco") : T("Pronta per il montaggio");
        monta.Vedi(!M.Montata); smonta.Vedi(M.Montata); apri.Vedi(M.Montata); winfsp.Vedi(!e.B("winfsp")); lettera.IsEnabled = !M.Montata;
        var l = e.L("freeLetters").Select(x => x.Testo()).Append(m.S("letter")).Where(x => x != "").Distinct().Order().ToList();
        if (!l.SequenceEqual(lettera.Items.Cast<string>())) { var s = lettera.SelectedItem as string ?? e.S("letter"); lettera.Items.Clear(); foreach (var x in l) lettera.Items.Add(x); lettera.SelectedItem = l.Contains(s) ? s : l.LastOrDefault(); }
        if (M.Montata) lettera.SelectedItem = m.S("letter");
        file.Text = M.Num(e.V("stats").D("files")); cart.Text = M.Num(e.V("stats").D("dirs")); dim.Text = M.Dim(e.V("stats").D("bytes")); modo.Text = M.Montata ? T("Completa") : "—";
        // si ridisegna solo ciò che cambia, così l'elenco della coda aperto non si richiude
        var t = e.V("trasferimenti"); var pc = new[] { t.V("qui") }.Concat(t.L("altri")).ToList();
        while (tr.Children.Count > pc.Count) tr.Children.RemoveAt(tr.Children.Count - 1);
        while (tr.Children.Count < pc.Count) tr.Children.Add(new SchedaComputer());
        for (var i = 0; i < pc.Count; i++) ((SchedaComputer)tr.Children[i]).Mostra(pc[i], i == 0);
    }
}

/// <summary>Cosa sta trasferendo un computer e cosa ha in coda.</summary>
public sealed class SchedaComputer : ContentControl {
    static Motore M => Motore.Io; readonly TextBlock nome = new() { FontSize = 15, FontWeight = FontWeights.SemiBold }; readonly StackPanel corso = new(), lista = new(); readonly Expander coda; string chiave = "";
    public SchedaComputer() { coda = new Expander { Content = lista }; Content = U.Scheda(null, nome, corso, coda); }
    public void Mostra(JsonNode? c, bool io) {
        nome.Text = io ? M.T("Questo computer: {n}", ("n", c.S("nome"))) : c.S("nome"); corso.Children.Clear(); var a = c.L("corso").ToList(); var n = c.I("codaN");
        if (a.Count == 0 && n == 0) corso.Children.Add(U.Dica(M.T("Nessun trasferimento in corso.")));
        foreach (var x in a) {
            double sec = (DateTime.Now - x.Data("da")).TotalSeconds, vel = sec > 3 ? x.D("fatto") / sec : 0, resta = vel > 0 && x.D("totale") > 0 ? (x.D("totale") - x.D("fatto")) / vel : 0;
            corso.Children.Add(U.Pila(U.Voce((x.S("tipo") == "baixando" ? "↓ " + M.T("Download") : "↑ " + M.T("Upload")) + ": " + x.S("nome"), U.Testo(M.Dim(x.D("fatto")) + (x.D("totale") > 0 ? " / " + M.Dim(x.D("totale")) : ""))), new ProgressBar { Height = 4, Maximum = Math.Max(1, x.D("totale")), Value = x.D("fatto"), IsIndeterminate = x.D("totale") <= 0, Margin = new(0, 2, 0, 0) }, vel > 0 ? U.Dica(M.Dim(vel) + "/s" + (resta > 60 ? " · " + M.Durata(resta) : "")) : null));
        }
        coda.Vedi(n > 0); coda.Header = M.T("In coda: {n} file, {s}", ("n", M.Num(n)), ("s", M.Dim(c.D("codaByte"))));
        var k = c.V("coda")?.ToJsonString() ?? ""; if (k == chiave) return; chiave = k; lista.Children.Clear(); var l = c.L("coda").ToList();
        foreach (var x in l) lista.Children.Add(U.Voce(x.S("nome"), U.Testo(M.Dim(x.D("s"))))); if (n > l.Count) lista.Children.Add(U.Dica(M.T("e altri {n}", ("n", M.Num(n - l.Count)))));
    }
}

public sealed class PaginaSync : Pagina {
    readonly TextBlock stato = U.Dica(); readonly CheckBox auto; readonly ComboBox modo, cada, ora; readonly StackPanel conv = new(), cart = new(); readonly TextBox cerca = new() { MinWidth = 260 }; readonly ScrollViewer v; List<(JsonNode J, bool On)>? chat; string cartelle = "";
    public override FrameworkElement Vista => v;
    public PaginaSync() {
        var s = M.Stato.V("sync"); auto = U.Spunta(T("Sincronizza automaticamente")); auto.IsChecked = s.B("auto");
        modo = U.Scelta([("intervalo", T("A intervalli")), ("horario", T("Ogni giorno a un'ora fissa"))]); modo.SelectedValue = s.S("modo");
        cada = U.Scelta([(5, T("5 minuti")), (15, T("15 minuti")), (30, T("30 minuti")), (60, T("1 ora")), (120, T("2 ore")), (360, T("6 ore")), (720, T("12 ore")), (1440, T("1 volta al giorno"))]); cada.SelectedValue = s.I("intervaloMin");
        ora = U.Scelta(Enumerable.Range(0, 24).Select(h => ((object)$"{h:00}:00", $"{h:00}:00"))); ora.SelectedValue = s.S("horario");
        var vi = U.Voce(T("Intervallo"), cada); var vo = U.Voce(T("Ora"), ora); void Modo() { var h = modo.SelectedValue as string == "horario"; vi.Vedi(!h); vo.Vedi(h); } modo.SelectionChanged += (_, _) => Modo(); Modo();
        cerca.TextChanged += (_, _) => Chat();
        v = U.Pagina(T("Sincronizza"),
            U.Scheda(null, U.Dica(T("Porta nell'unità i file che hai già su Telegram, organizzati in cartelle. Niente viene inviato di nuovo né occupa spazio in più.")), stato, U.Azione(T("Sincronizza ora"), async () => { if (await Salva()) await M.Fai("sincronizar"); }, true)),
            U.Scheda(T("Pianificazione"), auto, U.Voce(T("Quando"), modo), vi, vo, U.Azione(T("Salva pianificazione"), () => M.Fai("salvarSync", T("Pianificazione salvata."), new JsonObject { ["conversas"] = new JsonArray(), ["auto"] = auto.IsChecked, ["modo"] = modo.SelectedValue as string, ["intervaloMin"] = cada.SelectedValue as int?, ["horario"] = ora.SelectedValue as string }))),
            U.Scheda(T("Chat da sincronizzare"), cerca, conv, U.Azione(T("Salva scelta"), async () => { if (await Salva()) M.Mostra(T("Scelta salvata.")); })),
            U.Scheda(T("Cartelle = canali privati"), U.Dica(T("Se elimini una cartella va nel cestino con i suoi file: dopo 30 giorni, o quando lo svuoti, si elimina anche il canale su Telegram.")), cart),
            U.Scheda(T("Altri computer"), U.Azione(T("Cerca modifiche ora"), async () => { var r = await M.Fai("buscarMudancas"); if (r.Ok) M.Mostra(r.Dati.Vero() ? T("Modifiche dell'altro computer applicate.") : T("È già tutto uguale.")); })));
        conv.Children.Add(U.Dica(T("Caricamento delle tue chat..."))); _ = Carica();
    }
    async Task Carica() { var r = await M.Fai("conversas"); if (r.Ok) { chat = [.. (r.Dati as JsonArray ?? []).Select(x => (x!, x.B("on")))]; Chat(); } }
    void Chat() {
        if (chat == null) return; conv.Children.Clear();
        for (var i = 0; i < chat.Count; i++) { var (j, on) = chat[i]; if (!j.S("title").Contains(cerca.Text, StringComparison.CurrentCultureIgnoreCase)) continue; var n = i; var c = U.Spunta(j.S("title"), x => chat[n] = (chat[n].J, x)); c.IsChecked = on; conv.Children.Add(c); if (conv.Children.Count >= 300) break; }
    }
    async Task<bool> Salva() => chat == null || (await M.Fai("salvarSync", null, new JsonObject { ["conversas"] = new JsonArray([.. chat.Select(x => (JsonNode?)new JsonObject { ["key"] = x.J.S("key"), ["title"] = x.J.S("title"), ["kind"] = x.J.S("kind"), ["ref"] = x.J.V("ref")?.DeepClone(), ["on"] = x.On })]) })).Ok;
    public override void Aggiorna() {
        var s = M.Stato.V("sync"); var p = s.V("progresso");
        stato.Text = s.B("rodando") ? (p != null ? T("Sincronizzazione di \"{c}\"... {v} verificati, {n} nuovi", ("c", p.S("conversa")), ("v", p.I("vistos")), ("n", p.I("novos"))) : T("Sincronizzazione in corso...")) : s.C("ultimo") ? T("Ultima sincronizzazione: {q} · {m} chat selezionate", ("q", M.Quando(s.Data("ultimo"))), ("m", s.I("marcadas"))) : "";
        var k = s.V("pastas")?.ToJsonString() ?? ""; if (k == cartelle) return; cartelle = k; cart.Children.Clear();
        foreach (var x in s.L("pastas")) {
            var r = U.Dica(T("{n} file · sincronizzata", ("n", x.I("arquivos"))));
            cart.Children.Add(U.Voce(x.S("path").TrimStart('/'), r));
        }
    }
}

public sealed class PaginaRegistro : Pagina {
    readonly TextBox x = new() { IsReadOnly = true, FontFamily = new("Consolas"), FontSize = 12, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, AcceptsReturn = true }; readonly DockPanel d = new() { Margin = new(28, 22, 28, 22) };
    public override FrameworkElement Vista => d;
    public PaginaRegistro() { var t = U.Titolo(T("Registro")); var b = U.Azione(T("Apri cartella dati"), () => { Motore.Apri(M.Stato.S("dataDir")); return Task.CompletedTask; }); b.Margin = new(0, 0, 0, 10); DockPanel.SetDock(t, Dock.Top); DockPanel.SetDock(b, Dock.Top); d.Children.Add(t); d.Children.Add(b); d.Children.Add(x); }
    public override void Aggiorna() { var s = string.Join("\n", M.Stato.L("log").Select(l => l.Testo())); if (s != x.Text) { var fondo = x.VerticalOffset + x.ViewportHeight >= x.ExtentHeight - 20; x.Text = s; if (fondo) x.ScrollToEnd(); } }
}

public sealed class PaginaOpzioni : Pagina {
    readonly ScrollViewer v; readonly ComboBox lingua, cache; readonly TextBox nome = new(), gb = new(); readonly CheckBox monta, avvio, agg, mini; readonly RadioButton diretto, conCache; readonly TextBlock cartella = U.Dica(), versione = U.Dica(); readonly ProgressBar bar = new() { Height = 4 }; readonly Button installa; readonly StackPanel cifra = new(), simboli = new(); string fattoCifra = ""; bool letto;
    public override FrameworkElement Vista => v;
    public PaginaOpzioni() {
        lingua = U.Scelta([("auto", T("Automatica (lingua del sistema)")), ("it", "Italiano"), ("en", "English")]); lingua.SelectionChanged += (_, _) => { if (letto) M.Fai("salvarOpcoes", null, new JsonObject { ["idioma"] = lingua.SelectedValue as string }); };
        monta = U.Spunta(T("Monta l'unità automaticamente all'apertura"), x => M.Fai("salvarOpcoes", null, new JsonObject { ["autoMount"] = x })); avvio = U.Spunta(T("Avvia con Windows (ridotto nell'area di notifica)"), Avvio.Cambia); avvio.IsChecked = Avvio.Attivo;
        agg = U.Spunta(T("Cerca aggiornamenti automaticamente (all'apertura e ogni 6 ore)"), x => M.Fai("salvarOpcoes", null, new JsonObject { ["atualizarAuto"] = x })); mini = U.Spunta(T("Precarica icone e miniature di tutta l'unità in background"));
        diretto = new() { Content = T("Invio diretto (consigliato)"), GroupName = "m" }; conCache = new() { Content = T("Con cache su disco"), GroupName = "m" };
        cache = U.Scelta([(0, T("Disattivata (non conserva nulla)")), .. new[] { 256, 512, 1024, 2048, 5120, 10240 }.Select(x => ((object)x, M.Dim(x * 1048576.0)))]);
        installa = U.Azione(T("Scarica e installa"), Installa, true);
        v = U.Pagina(T("Impostazioni"),
            U.Scheda(T("Generali"), U.Voce("Lingua · Language", lingua), U.Campo(T("Nome di questo computer in Telegram (Impostazioni › Dispositivi)"), nome), U.Azione(T("Salva"), () => M.Fai("salvarOpcoes", T("Nome del dispositivo salvato."), new JsonObject { ["dispositivo"] = nome.Text })), monta, avvio),
            U.Scheda(T("Come la copia arriva su Telegram"), diretto, conCache, U.Campo(T("Dimensione massima della cache di invio (GB)"), gb), U.Voce(T("Cache di caricamento (icone e miniature)"), cache), mini, cartella,
                U.Riga(U.Azione(T("Scegli un'altra cartella..."), async () => { var r = await M.Fai("escolherPastaCache"); if (r.Dati != null) await Salva(r.Dati.Testo()); }), U.Azione(T("Usa la cartella predefinita"), () => Salva("")), U.Azione(T("Svuota cache di caricamento"), () => M.Fai("limparPrevias", T("Cache di caricamento svuotata.")))), U.Azione(T("Salva"), () => Salva(null), true)),
            U.Scheda(T("Crittografia dei file (facoltativa)"), cifra),
            U.Scheda(T("Simboli in Esplora file"), Simboli.Legenda("nuvola", T("Solo su Telegram: si scarica quando lo apri")), Simboli.Legenda("qui", T("Anche su questo computer")), Simboli.Legenda("invio", T("In caricamento")), simboli),
            U.Scheda(T("Aggiornamenti"), versione, bar, agg, U.Riga(U.Azione(T("Cerca ora"), () => M.Fai("atualizacaoVerificar")), installa, U.Azione(T("Vedi le versioni su GitHub"), async () => { var r = await M.Fai("atualizacaoPagina"); if (r.Ok) Motore.Apri(r.Dati.Testo()); }))),
            U.Scheda(T("Account e dati"), U.Riga(U.Azione(T("Salva ora l'indice su Telegram"), () => M.Fai("salvarIndice", T("Indice salvato nel canale."))), U.Azione(T("Apri cartella dati"), () => { Motore.Apri(M.Stato.S("dataDir")); return Task.CompletedTask; }), U.Azione(T("Esci dall'account"), async () => { if (U.Conferma(T("Uscire dall'account? L'unità verrà smontata. I file restano nel canale Telegram."))) await M.Fai("sair"); }))));
        VediSimboli(); _ = Leggi();
    }
    void VediSimboli() {
        simboli.Children.Clear();
        if (Simboli.Aggiornati) simboli.Children.Add(U.Riga(U.Azione(T("Riavvia Esplora file"), Riavvia), U.Azione(T("Disattiva i simboli"), async () => { if (await Simboli.Chiedi("--simboli-togli")) M.Mostra(T("Simboli disattivati: spariscono al prossimo riavvio di Esplora file.")); VediSimboli(); })));
        else simboli.Children.Add(U.Pila(U.Dica(T("Windows chiede il permesso di amministratore, solo questa volta.")), U.Azione(T("Attiva i simboli..."), async () => { var ok = await Simboli.Chiedi("--simboli-installa"); VediSimboli(); if (ok) await Riavvia(); }, true)));
    }
    static async Task Riavvia() {
        if (!U.Conferma(T("I simboli compaiono dopo il riavvio di Esplora file: le cartelle aperte si chiudono e la barra delle applicazioni sparisce per qualche secondo. Riavviarlo adesso?"))) return;
        await Simboli.RiavviaEsplora();
    }
    async Task Leggi() {
        var r = await M.Fai("opcoes"); if (!r.Ok) return; var o = r.Dati; letto = false;
        lingua.SelectedValue = o.S("idioma"); nome.Text = o.S("dispositivo"); monta.IsChecked = o.B("autoMount"); agg.IsChecked = o.B("atualizarAuto"); mini.IsChecked = o.B("miniaturas"); diretto.IsChecked = o.S("modoEnvio") != "cache"; conCache.IsChecked = o.S("modoEnvio") == "cache"; gb.Text = o.S("cacheSizeGB"); cache.SelectedValue = o.I("cachePreviasMB"); cartella.Text = o.S("pastaCache"); letto = true;
    }
    async Task Salva(string? dir) {
        var o = new JsonObject { ["modoEnvio"] = conCache.IsChecked == true ? "cache" : "direto", ["cacheSizeGB"] = int.TryParse(gb.Text, out var g) ? Math.Clamp(g, 1, 500) : 10, ["cachePreviasMB"] = cache.SelectedValue as int?, ["miniaturas"] = mini.IsChecked }; if (dir != null) o["pastaCache"] = dir;
        var r = await M.Fai("salvarOpcoes", null, o); if (r.Ok) M.Mostra(r.Dati.Testo() switch { "feito" => T("Impostazioni salvate. L'unità è stata rimontata con la nuova modalità."), "depois" => T("Impostazioni salvate. La nuova modalità varrà quando finiranno gli invii e l'unità verrà montata di nuovo."), _ => T("Impostazioni salvate.") });
        await Leggi();
    }
    async Task Installa() {
        var r = await M.Fai("atualizacaoBaixar"); if (!r.Ok) return; var f = r.Dati.Testo();
        if (Motore.Portatile != null) { Motore.Apri(Path.GetDirectoryName(f)!); return; }
        if (!U.Conferma(T("T-Disk si chiuderà (l'unità verrà smontata) e si aprirà l'installer della nuova versione."))) return;
        Motore.Apri(f); M.Chiudi();
    }
    public override void Aggiorna() {
        var a = M.Stato.V("atualizacao"); var n = a.V("nova"); var b = a.V("baixando");
        versione.Text = T("Versione installata: {v}", ("v", a.S("versao"))) + "\n" + (a.C("erro") ? a.S("erro") : n != null ? T("Disponibile la versione {v}", ("v", n.S("versao"))) : a.C("ultima") ? T("Hai la versione più recente (verificato il {q}).", ("q", M.Quando(a.Data("ultima")))) : "");
        installa.Vedi(n.C("arquivo")); bar.Vedi(b != null); if (b != null) { bar.Maximum = Math.Max(1, b.D("total")); bar.Value = b.D("feito"); }
        var c = M.Stato.V("cifra"); var k = c?.ToJsonString() ?? ""; if (k == fattoCifra) return; fattoCifra = k; cifra.Children.Clear();
        void Agg(UIElement e) { if (e is FrameworkElement f) f.Margin = new(0, 0, 0, 10); cifra.Children.Add(e); }
        Agg(U.Dica(!c.B("existe") ? T("Disattivata.") : c.B("precisaSenha") ? T("Questo account ha file cifrati. Inserisci la password per aprirli su questo computer.") : c.B("ligado") ? T("🔒 Attivata: i prossimi file inviati saranno cifrati.") : T("Disattivata per i prossimi invii (i file già cifrati si aprono comunque).")));
        PasswordBox p1 = new(), p2 = new(), p0 = new();
        if (!c.B("existe")) {
            Agg(U.Campo(T("Crea una password (minimo 6 caratteri)"), p1)); Agg(U.Campo(T("Ripeti la password"), p2));
            Agg(U.Azione(T("Attiva crittografia"), async () => { if (p1.Password != p2.Password) M.Mostra(T("Le due password non coincidono."), true); else if (U.Conferma(T("Annota questa password in un posto sicuro. Se la dimentichi, nessuno potrà aprire i file cifrati. Attivare la crittografia?"))) await M.Fai("cifraLigar", T("Crittografia attivata."), p1.Password); }));
        } else if (c.B("precisaSenha")) { Agg(U.Campo(T("Password di crittografia"), p1)); Agg(U.Azione(T("Sblocca su questo computer"), () => M.Fai("cifraDesbloquear", T("Password accettata: i file cifrati ora si aprono qui."), p1.Password), true)); }
        else {
            var s = U.Spunta(T("Cifra i prossimi file inviati"), x => { if (x) M.Fai("cifraLigar", null, ""); else M.Fai("cifraDesligar"); }); s.IsChecked = c.B("ligado"); Agg(s);
            Agg(new Expander { Header = T("Cambia la password"), Content = U.Pila(U.Campo(T("Password attuale"), p0), U.Campo(T("Nuova password"), p1), U.Campo(T("Ripeti la nuova"), p2), U.Azione(T("Cambia password"), async () => { if (p1.Password != p2.Password) M.Mostra(T("Le due nuove password non coincidono."), true); else await M.Fai("cifraTrocar", T("Password cambiata."), p0.Password, p1.Password); })) });
        }
    }
}
