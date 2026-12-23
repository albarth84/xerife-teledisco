using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;

namespace TDisk;

/// <summary>Cestino: ciò che è stato eliminato dall'unità, per 30 giorni.</summary>
public sealed class PaginaCestino : Pagina {
    sealed record Voce(string Id, string P, bool Dir, string Nome, string Simbolo, string Dim, string Eliminato, string Rimane);
    readonly DockPanel d = new() { Margin = new(28, 22, 28, 22) }; readonly WrapPanel briciole = new() { Margin = new(0, 0, 0, 8) }; readonly DataGrid lista = U.Tabella((T("Nome"), "Nome", 0), (T("Dimensione"), "Dim", 150), (T("Eliminato"), "Eliminato", 170), (T("Rimane"), "Rimane", 100)); readonly TextBlock vuoto = U.Dica(); readonly ProgressBar bar = new() { IsIndeterminate = true, Height = 3 }; readonly Button svuota; string dir = "/", chiave = ""; int giro;
    public override FrameworkElement Vista => d;
    public PaginaCestino() {
        lista.MouseDoubleClick += (_, _) => { if (lista.SelectedItem is Voce { Dir: true } v) Vai(v.P); };
        svuota = U.Azione(T("Svuota tutto..."), async () => { if (U.Conferma(T("Svuotare il cestino? {n} file e le cartelle eliminate vengono cancellati per sempre, anche da Telegram.", ("n", M.Num(M.Stato.V("cestino").D("file")))))) await Fa(() => Esito(M.Fai("cestinoSvuota"))); });
        var basso = U.Riga(U.Azione(T("Ripristina"), async () => { var x = Scelte(); if (x.Count > 0) await Fa(async () => { var r = await M.Fai("cestinoRipristina", null, x); if (r.Ok) M.Mostra(T("Ripristinati {n} file nell'unità.", ("n", r.Dati.Testo()))); }); }, true),
            U.Azione(T("Elimina i selezionati..."), async () => { var x = Scelte(); if (x.Count > 0 && U.Conferma(T("Eliminare per sempre gli elementi selezionati, anche da Telegram?"))) await Fa(() => Esito(M.Fai("cestinoElimina", null, x))); }), svuota); basso.Margin = new(0, 12, 0, 0);
        var alto = U.Pila(U.Titolo(T("Cestino")), U.Dica(T("Ciò che elimini dall'unità resta qui per 30 giorni, poi viene cancellato anche da Telegram.")), briciole, bar, vuoto); DockPanel.SetDock(alto, Dock.Top); DockPanel.SetDock(basso, Dock.Bottom); d.Children.Add(alto); d.Children.Add(basso); d.Children.Add(lista);
    }
    public override void Aggiorna() { var c = M.Stato.V("cestino"); svuota.IsEnabled = c.I("file") + c.I("cartelle") > 0; var k = $"{c.I("file")}-{c.I("cartelle")}"; if (k != chiave) { chiave = k; _ = Leggi(); } }
    JsonArray Scelte() => new([.. lista.SelectedItems.Cast<Voce>().Select(x => (JsonNode?)(x.Dir ? new JsonObject { ["p"] = x.P } : new JsonObject { ["id"] = x.Id }))]);
    async Task Fa(Func<Task> f) { bar.Vedi(true); await f(); await Leggi(); }
    /// <summary>Telegram può rimandare l'eliminazione dei canali: lo dice, e T-Disk riprova da solo.</summary>
    static async Task Esito(Task<(bool Ok, JsonNode? Dati)> t) { var r = await t; if (r.Ok) M.Mostra(r.Dati.I("attesa") > 0 ? T("Telegram chiede di aspettare circa {m} minuti per eliminare i canali: T-Disk riproverà da solo.", ("m", r.Dati.I("attesa"))) : T("Eliminato per sempre.")); }
    void Vai(string p) { dir = p; _ = Leggi(); }
    void Briciola(string n, string p) { var l = new System.Windows.Documents.Hyperlink(new System.Windows.Documents.Run(n)); l.Click += (_, _) => Vai(p); if (briciole.Children.Count > 0) briciole.Children.Add(new TextBlock { Text = "  ›  ", Opacity = .5 }); briciole.Children.Add(new TextBlock(l)); }
    async Task Leggi() {
        var n = ++giro; bar.Vedi(true); var r = await M.Fai("cestinoLista", null, dir); if (n != giro) return; bar.Vedi(false); if (!r.Ok) return;
        var v = (r.Dati as JsonArray ?? []).Select(x => { var g = Math.Max(0, (int)Math.Ceiling((x.Data("scade") - DateTime.Now).TotalDays)); return new Voce(x.S("id"), x.S("p"), x.B("dir"), x.S("nome"), x.B("dir") ? "\uE8B7" : "\uE8A5", x.B("dir") ? T("{n} file · {s}", ("n", x.I("n")), ("s", M.Dim(x.D("tam")))) : M.Dim(x.D("tam")), M.Quando(x.Data("eliminato")), x.B("inEliminazione") ? T("in eliminazione") : g == 1 ? T("1 giorno") : T("{n} giorni", ("n", g))); }).ToList();
        lista.ItemsSource = v; lista.Vedi(v.Count > 0); vuoto.Text = v.Count > 0 ? "" : dir == "/" ? T("Il cestino è vuoto") : T("Cartella vuota."); vuoto.Vedi(v.Count == 0);
        briciole.Children.Clear(); Briciola(T("Cestino"), "/"); var q = ""; foreach (var x in dir.Split('/', StringSplitOptions.RemoveEmptyEntries)) { q += "/" + x; Briciola(x, q); }
    }
}
