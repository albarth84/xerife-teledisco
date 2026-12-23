using System.IO;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Data;
using System.Windows.Input;

namespace TDisk;

public sealed class PaginaBackup : Pagina {
    readonly ContentControl c = new(); bool? pronto; Action agg = () => { };
    public override FrameworkElement Vista => c;
    public override void Aggiorna() { var x = M.Stato.V("backup").B("temSenha"); if (x != pronto) { pronto = x; c.Content = x ? Pronto() : Inizio(); } agg(); }

    FrameworkElement Inizio() {
        agg = () => { }; var nome = new TextBox { Text = M.Stato.V("backup").S("nome"), MaxLength = 40 }; PasswordBox a = new(), b = new();
        return U.Pagina("Backup", U.Scheda(T("Backup di questo computer"), U.Dica(T("T-Disk salva su Telegram le cartelle che scegli, già cifrate. Dopo il primo backup invia solo ciò che è cambiato, e puoi recuperare le versioni precedenti.")), U.Campo(T("Nome di questo computer"), nome), U.Campo(T("Password del backup"), a), U.Campo(T("Ripeti la password"), b),
            U.Dica(T("<b>Conserva questa password fuori da questo computer.</b> Se si rompe, è lei che apre il backup; senza, nessuno può recuperare i file. Avevi già un backup? Usa lo stesso nome e la stessa password.")),
            U.Azione(T("Continua"), async () => { if (a.Password != b.Password) { M.Mostra(T("Le password non coincidono."), true); return; } var r = await M.Fai("bkSenha", null, a.Password, nome.Text); if (r.Ok) M.Mostra(r.Dati.B("existia") ? T("Trovato un backup esistente.") : T("Ora scegli le cartelle.")); }, true)));
    }

    FrameworkElement Pronto() {
        var b0 = M.Stato.V("backup"); var stato = U.Testo(); stato.LineHeight = 22; var bar = new ProgressBar { Height = 5, Maximum = 1 }; var errore = U.Testo(); errore.Foreground = System.Windows.Media.Brushes.IndianRed; var cart = new StackPanel(); var chiave = "";
        var fai = U.Azione(T("Fai il backup adesso"), () => M.Fai("bkFazer"), true); var ferma = U.Azione(T("Ferma"), async () => { if (U.Conferma(T("Fermare? Ciò che è già stato inviato non si perde."))) await M.Fai("bkParar"); });
        var auto = U.Spunta(T("Backup automatico nei giorni scelti")); auto.IsChecked = b0.B("attivo"); var g0 = b0.L("giorni").Select(x => (int)double.Parse(x.Testo())).ToHashSet();
        var giorni = new[] { 1, 2, 3, 4, 5, 6, 0 }.Select(d => new ToggleButton { Content = M.Cultura.DateTimeFormat.GetAbbreviatedDayName((DayOfWeek)d), Tag = d, IsChecked = g0.Contains(d), Padding = new(10, 5, 10, 5), Margin = new(0, 0, 6, 0), ToolTip = M.Cultura.DateTimeFormat.GetDayName((DayOfWeek)d) }).ToArray();
        var ora = U.Scelta(Enumerable.Range(0, 24).Select(h => ((object)h, $"{h:00}:00")), 100); ora.SelectedValue = b0.I("ora"); var t = b0.L("tieni").Select(x => new TextBox { Text = x.Testo(), MinWidth = 100 }).ToArray(); var cloud = U.Spunta(T("Scarica e salva anche i file che sono solo nel cloud (iCloud, OneDrive)")); cloud.IsChecked = b0.B("nuvola");
        agg = () => {
            var b = M.Stato.V("backup"); var u = b.V("ultimo"); var p = b.V("progresso"); var corre = b.C("emCurso"); var r = new List<string>(); (string, object)[] v = [("a", M.Dim(p.D("fatti"))), ("b", M.Dim(p.D("totali")))];
            if (corre) r.Add(b.S("emCurso") == "ripristino" ? (p.D("totali") > 0 ? T("Ripristino in corso: {a} di {b}.", v) : T("Preparazione del ripristino...")) : b.S("fase") == "limpeza" ? T("Eliminazione delle versioni vecchie...") : b.S("fase") == "conferencia" ? T("Controllo del backup su Telegram...") : p.D("totali") > 0 ? T("Backup in corso: {a} di {b}.", v) : T("Preparazione del backup..."));
            r.Add(b.C("ultimoBom") ? T("Ultimo backup: {d}", ("d", M.Quando(b.Data("ultimoBom")))) : T("Ancora nessun backup completo."));
            if (u.B("ok")) { r.Add(T("{a} file, {b} in totale; {c} nuovi l'ultima volta.", ("a", M.Num(u.D("arquivos"))), ("b", M.Dim(u.D("total"))), ("c", M.Dim(u.D("novos"))))); if (u.I("nNaoLidos") > 0) r.Add(T("{n} elementi non sono stati letti e sono rimasti fuori", ("n", u.I("nNaoLidos"))) + ":\n" + string.Join("\n", u.L("naoLidos").Take(8).Select(x => x.Testo()))); }
            if (u.B("interrotto") && !corre) r.Add(T("L'ultimo è stato interrotto: il prossimo riparte da ciò che è già stato inviato."));
            r.Add(b.C("proximo") ? T("Prossimo: {d}", ("d", M.Quando(b.Data("proximo")))) : T("Il backup automatico è disattivato.")); stato.Text = string.Join("\n", r);
            bar.Vedi(corre); bar.IsIndeterminate = corre && p.D("totali") <= 0; bar.Value = p.D("percento"); fai.Vedi(!corre); ferma.Vedi(corre);
            var ko = u != null && !u.B("ok") && !u.B("interrotto") && !corre; errore.Vedi(ko); if (ko) errore.Text = T("L'ultimo backup non è riuscito ({d})", ("d", M.Quando(u.Data("fim")))) + "\n" + u.S("mensagem");
            var k = b.V("pastas")?.ToJsonString() ?? ""; if (k == chiave) return; chiave = k; cart.Children.Clear();
            foreach (var x in b.L("pastas")) { var s = x.Testo(); cart.Children.Add(U.Voce(s, U.Azione(T("Togli"), () => M.Fai("bkTirar", null, s)))); }
            if (cart.Children.Count == 0) cart.Children.Add(U.Dica(T("Nessuna cartella scelta.")));
        };
        return U.Pagina("Backup",
            U.Scheda(b0.S("nome"), stato, bar, errore, U.Riga(fai, ferma, U.Azione(T("Cerca e recupera file..."), () => { new Navigatore { Owner = Application.Current.MainWindow }.ShowDialog(); return Task.CompletedTask; }))),
            U.Scheda(T("Cartelle"), cart, U.Riga(U.Azione(T("Aggiungi cartella..."), () => M.Fai("bkAdicionar")), U.Azione(T("Aggiungi Scrivania, Documenti e Immagini"), () => M.Fai("bkAdicionar", null, new JsonArray([.. new[] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.MyDocuments, Environment.SpecialFolder.MyPictures }.Select(x => (JsonNode?)Environment.GetFolderPath(x))]))))),
            U.Scheda(T("Programmazione"), auto, U.Riga(giorni), U.Voce(T("Ora"), ora), U.Voce(T("Giorni conservati"), t[0]), U.Voce(T("Settimane conservate"), t[1]), U.Voce(T("Mesi conservati"), t[2]), cloud, U.Dica(T("Se a quell'ora il computer è spento o in stop, il backup parte quando T-Disk torna in funzione.")),
                U.Azione(T("Salva"), () => M.Fai("bkConfigurar", T("Programmazione salvata."), new JsonObject { ["attivo"] = auto.IsChecked, ["giorni"] = new JsonArray([.. giorni.Where(x => x.IsChecked == true).Select(x => (JsonNode?)(int)x.Tag)]), ["ora"] = ora.SelectedValue as int?, ["tieni"] = new JsonArray([.. t.Select(x => (JsonNode?)(int.TryParse(x.Text, out var n) ? n : -1))]), ["nuvola"] = cloud.IsChecked }))));
    }
}

/// <summary>Sfoglia i backup: data, cartelle, ricerca, anteprima e ripristino.</summary>
public sealed partial class Navigatore : Window {
    static Motore M => Motore.Io; static string T(string k, params (string, object)[] v) => M.T(k, v);
    sealed record Voce(string Id, string Nome, bool Dir, double Tam, string Simbolo, string Dim, string Data);
    readonly ComboBox versione = new() { MinWidth = 320 }; readonly TextBox cerca = new() { MinWidth = 220 }; readonly WrapPanel briciole = new() { Margin = new(0, 10, 0, 6) }; readonly ListView lista = new() { SelectionMode = SelectionMode.Extended }; readonly ProgressBar bar = new() { IsIndeterminate = true, Height = 3 }; List<JsonNode?> versioni = []; int giro;
    // si aprono con il programma predefinito solo tipi che non eseguono nulla
    [GeneratedRegex(@"\.(jpe?g|png|gif|bmp|webp|tiff?|hei[cf]|avif|mp4|mov|m4v|avi|mkv|mp3|m4a|wav|flac|pdf|txt|md|csv|log|rtf|docx?|xlsx?|pptx?|odt|ods)$", RegexOptions.IgnoreCase)] private static partial Regex Sicuri();
    string Id => (versione.SelectedItem as ComboBoxItem)?.Tag as string ?? "";
    public Navigatore() {
        Title = T("Cerca e recupera file"); Width = 900; Height = 620; WindowStartupLocation = WindowStartupLocation.CenterOwner; ShowInTaskbar = false;
        var g = new GridView(); var nome = new FrameworkElementFactory(typeof(StackPanel)); nome.SetValue(StackPanel.OrientationProperty, Orientation.Horizontal);
        var ic = new FrameworkElementFactory(typeof(TextBlock)); ic.SetBinding(TextBlock.TextProperty, new Binding("Simbolo")); ic.SetValue(TextBlock.FontFamilyProperty, U.Simboli); ic.SetValue(MarginProperty, new Thickness(0, 2, 8, 0)); var tx = new FrameworkElementFactory(typeof(TextBlock)); tx.SetBinding(TextBlock.TextProperty, new Binding("Nome")); nome.AppendChild(ic); nome.AppendChild(tx);
        g.Columns.Add(new() { Header = T("Nome"), Width = 480, CellTemplate = new DataTemplate { VisualTree = nome } }); g.Columns.Add(new() { Header = T("Dimensione"), Width = 110, DisplayMemberBinding = new Binding("Dim") }); g.Columns.Add(new() { Header = T("Data"), Width = 170, DisplayMemberBinding = new Binding("Data") }); lista.View = g;
        lista.MouseDoubleClick += (_, _) => Apri(); lista.KeyDown += (_, e) => { if (e.Key is Key.Enter or Key.Space) { Apri(); e.Handled = true; } }; cerca.KeyDown += (_, e) => { if (e.Key == Key.Enter) Cerca(); }; versione.SelectionChanged += (_, _) => Vai(null);
        var alto = U.Pila(U.Riga(versione, cerca, U.Azione(T("Cerca"), Cerca)), briciole); var basso = U.Pila(U.Dica(T("Doppio clic apre la cartella o mostra il file.")), U.Riga(U.Azione(T("Ripristina i selezionati..."), Ripristina, true), U.Azione(T("Chiudi"), () => { Close(); return Task.CompletedTask; }))); basso.Margin = new(0, 10, 0, 0);
        var d = new DockPanel { Margin = new(18) }; DockPanel.SetDock(alto, Dock.Top); DockPanel.SetDock(bar, Dock.Top); DockPanel.SetDock(basso, Dock.Bottom); d.Children.Add(alto); d.Children.Add(bar); d.Children.Add(basso); d.Children.Add(lista); Content = d; _ = Carica();
    }
    async Task Carica() {
        var r = await M.Fai("bkVersoes"); bar.Vedi(false); if (!r.Ok) return; versioni = [.. r.Dati as JsonArray ?? []];
        foreach (var v in versioni) versione.Items.Add(new ComboBoxItem { Content = $"{M.Quando(v.Data("data"))} · {M.Num(v.D("arquivos"))} {T("file")}", Tag = v.S("id") }); if (versioni.Count > 0) versione.SelectedIndex = 0;
    }
    static string Interno(string p) => Regex.Replace(p, "^([A-Za-z]):", "/$1").Replace('\\', '/') is var x && x.Length > 1 ? x.TrimEnd('/') : x; // C:\Foto è /C/Foto nel backup
    IEnumerable<string> Radici => versioni.FirstOrDefault(x => x.S("id") == Id).L("pastas").Select(x => Interno(x.Testo()));
    static Voce Fatta(JsonNode? j) => new(j.S("caminho"), j.S("nome"), j.B("dir"), j.D("tam"), j.B("dir") ? "\uE8B7" : "\uE8A5", j.B("dir") ? "" : M.Dim(j.D("tam")), j.B("dir") ? "" : M.Quando(j.Data("data")));
    void Briciola(string n, string? p) { var l = new System.Windows.Documents.Hyperlink(new System.Windows.Documents.Run(n)); l.Click += (_, _) => Vai(p); if (briciole.Children.Count > 0) briciole.Children.Add(new TextBlock { Text = "  ›  ", Opacity = .5 }); briciole.Children.Add(new TextBlock(l)); }
    async void Vai(string? p) {
        if (Id == "") return; var n = ++giro; briciole.Children.Clear(); Briciola(T("Cartelle salvate"), null);
        if (p == null) { lista.ItemsSource = Radici.Select(x => new Voce(x, x, true, 0, "\uE8B7", "", "")).ToList(); return; }
        var r0 = Radici.FirstOrDefault(x => p == x || p.StartsWith(x + "/")) ?? p; Briciola(r0.Split('/')[^1], r0); var q = r0; foreach (var x in p[r0.Length..].Split('/', StringSplitOptions.RemoveEmptyEntries)) { q += "/" + x; Briciola(x, q); }
        bar.Vedi(true); var r = await M.Fai("bkListar", null, Id, p); if (n != giro) return; bar.Vedi(false); lista.ItemsSource = (r.Dati as JsonArray ?? []).Select(Fatta).ToList();
    }
    async Task Cerca() {
        if (cerca.Text.Trim() == "") { Vai(null); return; } var n = ++giro; bar.Vedi(true); var r = await M.Fai("bkBuscar", null, Id, cerca.Text); if (n != giro) return; bar.Vedi(false); if (!r.Ok) return;
        briciole.Children.Clear(); Briciola(T("Cartelle salvate"), null); briciole.Children.Add(U.Dica("  ›  " + T("{a} risultati", ("a", r.Dati.I("total"))))); lista.ItemsSource = r.Dati.L("itens").Select(Fatta).ToList();
    }
    async void Apri() {
        if (lista.SelectedItem is not Voce v) return; if (v.Dir) { Vai(v.Id); return; }
        if (!Sicuri().IsMatch(v.Nome)) { M.Mostra(T("Questo tipo di file non ha un'anteprima: usa Ripristina."), true); return; }
        bar.Vedi(true); var r = await M.Fai("bkPrevia", null, Id, v.Id, v.Tam); bar.Vedi(false); if (r.Ok) Motore.Apri(r.Dati.Testo());
    }
    async Task Ripristina() {
        var g = lista.SelectedItems.Cast<Voce>().GroupBy(x => x.Id[..x.Id.LastIndexOf('/')] is "" ? "/" : x.Id[..x.Id.LastIndexOf('/')]).Select(x => (JsonNode?)new JsonArray(x.Key, new JsonArray([.. x.Select(y => (JsonNode?)y.Id[(y.Id.LastIndexOf('/') + 1)..])]))).ToArray(); if (g.Length == 0) return;
        var dove = Dialogo.Scegli(T("Dove vuoi ripristinare gli elementi selezionati?"), "", T("Nella posizione originale"), T("Scegli una cartella...")); if (dove < 0) return;
        bar.Vedi(true); var r = await M.Fai("bkRestaurar", null, Id, new JsonArray(g), dove == 0 ? "originale" : "scegli"); bar.Vedi(false); if (r.Dati != null) { M.Mostra(T("Ripristino completato: {n} file in {p}.", ("n", M.Num(r.Dati.D("arquivos"))), ("p", r.Dati.S("destino")))); Motore.Apri(r.Dati.S("destino")); }
    }
}
