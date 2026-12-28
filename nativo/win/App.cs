using System.IO;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using WF = System.Windows.Forms;

namespace TDisk;

public static class Programma {
    [STAThread] public static int Main(string[] args) {
        if (args is ["--simboli-installa"]) return Simboli.Installa(); // richiamata con i permessi di amministratore
        if (args is ["--simboli-togli"]) return Simboli.Togli();
        var prova = Environment.GetEnvironmentVariable("TDISK_DADOS") != null;
        using var unica = new Mutex(true, prova ? "T-Disk-prova" : "T-Disk-nativa", out var prima);
        using var mostra = new EventWaitHandle(false, EventResetMode.AutoReset, prova ? "T-Disk-prova-mostra" : "T-Disk-nativa-mostra");
        if (!prima) { mostra.Set(); return 0; } // è già aperta: porta avanti la sua finestra
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown, ThemeMode = ThemeMode.System };
        var f = new Finestra(args.Contains("--oculto"));
        ThreadPool.RegisterWaitForSingleObject(mostra, (_, _) => app.Dispatcher.BeginInvoke(f.PortaAvanti), null, -1, false);
        app.SessionEnding += (_, _) => Motore.Io.Chiudi();
        Motore.Io.Avvia();
        app.Run();
        GC.KeepAlive(unica); return 0;
    }
}

/// <summary>Avvio con Windows (chiave Run dell'utente).</summary>
public static class Avvio {
    const string K = @"Software\Microsoft\Windows\CurrentVersion\Run";
    static string Comando => $"\"{Environment.GetEnvironmentVariable("TDISK_EXE") ?? Environment.ProcessPath}\" --oculto";
    public static bool Attivo { get { using var k = Registry.CurrentUser.OpenSubKey(K); return k?.GetValue("T-Disk") is string; } }
    public static void Cambia(bool si) { using var k = Registry.CurrentUser.CreateSubKey(K); if (si) k.SetValue("T-Disk", Comando); else k.DeleteValue("T-Disk", false); }
}

public sealed class Finestra : Window {
    static Motore M => Motore.Io;
    readonly Grid radice = new();
    readonly ListBox menu = new() { BorderThickness = new(0), Background = Brushes.Transparent, Margin = new(8), FontSize = 14 };
    readonly ContentControl corpo = new();
    readonly TextBlock utente = new() { Margin = new(16), Opacity = .7, TextWrapping = TextWrapping.Wrap };
    readonly Border avviso = new() { CornerRadius = new(8), Padding = new(16, 10, 16, 10), Margin = new(20), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Bottom, Visibility = Visibility.Collapsed, MaxWidth = 640 };
    readonly WF.NotifyIcon icona = new() { Text = "T-Disk", Visible = true };
    readonly (string Id, string Nome, string Simbolo, Func<Pagina> Crea)[] pagine;
    Pagina? pagina; bool dentro; int nAvviso; bool detto;

    public Finestra(bool nascosta) {
        Title = "T-Disk"; Width = 1000; Height = 720; MinWidth = 760; MinHeight = 540; WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Icon = BitmapFrame.Create(new Uri("pack://application:,,,/icon.ico"));
        pagine = [("unidade", "Unità", "\uEDA2", () => new PaginaUnita()), ("backup", "Backup", "\uE81C", () => new PaginaBackup()), ("sync", "Sincronizza", "\uE895", () => new PaginaSync()), ("cestino", "Cestino", "\uE74D", () => new PaginaCestino()), ("opcoes", "Impostazioni", "\uE713", () => new PaginaOpzioni()), ("registro", "Registro", "\uE9F9", () => new PaginaRegistro())];
        Content = radice;
        menu.SelectionChanged += (_, _) => { if (menu.SelectedIndex >= 0 && dentro) Vai(menu.SelectedIndex); };
        M.Cambiato += Aggiorna; M.LinguaCambiata += () => { dentro = false; pagina = null; if (M.Stato != null) Aggiorna(); Vassoio(); };
        M.Avviso += Avvisa; M.Notifica += s => icona.ShowBalloonTip(8000, "T-Disk", s, WF.ToolTipIcon.Info);
        M.Fermo += s => { if (s != null) { dentro = false; pagina = null; radice.Children.Clear(); radice.Children.Add(U.Pila(U.Titolo("T-Disk"), U.Dica(s), U.Azione(M.T("Riprova"), () => { M.Avvia(); return Task.CompletedTask; }, true)).Centro()); } };
        radice.Children.Add(new ProgressBar { IsIndeterminate = true, Width = 200, Height = 4 });
        using (var s = Application.GetResourceStream(new Uri("pack://application:,,,/icon.ico")).Stream) icona.Icon = new System.Drawing.Icon(s);
        icona.MouseClick += (_, e) => { if (e.Button == WF.MouseButtons.Left) PortaAvanti(); };
        Application.Current.Exit += (_, _) => icona.Dispose();
        Closing += (_, e) => {
            e.Cancel = true; Hide();
            if (!detto) { detto = true; icona.ShowBalloonTip(5000, "T-Disk", M.T("Resta attivo qui nell'area di notifica. L'unità rimane montata."), WF.ToolTipIcon.Info); }
        };
        Vassoio();
        if (!nascosta) Show();
    }
    bool apro;
    public void PortaAvanti() {
        if (apro) return; // un secondo clic durante Show() creerebbe la finestra due volte
        apro = true;
        try { Show(); if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal; Activate(); } finally { apro = false; }
    }

    void Aggiorna() {
        if (M.Stato == null) return;
        if (M.Collegato != dentro || pagina == null) {
            dentro = M.Collegato; pagina = null; radice.Children.Clear(); radice.ColumnDefinitions.Clear();
            if (dentro) {
                radice.ColumnDefinitions.Add(new() { Width = new(210) }); radice.ColumnDefinitions.Add(new());
                var lato = new DockPanel(); DockPanel.SetDock(utente, Dock.Bottom); lato.Children.Add(utente); lato.Children.Add(menu);
                menu.Items.Clear();
                foreach (var p in pagine) menu.Items.Add(new ListBoxItem { Padding = new(10, 8, 10, 8), Content = U.Riga(new TextBlock { Text = p.Simbolo, FontFamily = U.Simboli, FontSize = 16, Width = 28, VerticalAlignment = VerticalAlignment.Center }, new TextBlock { Text = p.Id == "backup" ? "Backup" : M.T(p.Nome) }) });
                radice.Children.Add(lato); Grid.SetColumn(corpo, 1); radice.Children.Add(corpo);
                var i = Array.FindIndex(pagine, x => x.Id == Environment.GetEnvironmentVariable("TDISK_TELA")); menu.SelectedIndex = Math.Max(0, i); Vai(menu.SelectedIndex);
            } else { pagina = new PaginaAccesso(); radice.Children.Add(pagina.Vista); pagina.Aggiorna(); }
            Grid.SetColumnSpan(avviso, 2); radice.Children.Add(avviso);
        }
        utente.Text = M.T("Connesso come") + "\n" + M.Stato.V("user").S("name") + (M.Stato.B("semRede") ? "\n⚠ " + M.T("Nessuna connessione") : "");
        pagina?.Aggiorna(); Vassoio();
    }
    void Vai(int i) { pagina = pagine[i].Crea(); corpo.Content = pagina.Vista; pagina.Aggiorna(); }

    string vassoio = "";
    void Vassoio() {
        var k = $"{M.Montata}{M.Collegato}{M.Lingua}{M.Testi.Count}"; if (k == vassoio) return; vassoio = k;
        var m = new WF.ContextMenuStrip();
        void V(string s, Action a, bool attivo = true) => m.Items.Add(new WF.ToolStripMenuItem(s, null, (_, _) => a()) { Enabled = attivo });
        V(M.T("Apri T-Disk"), PortaAvanti);
        if (M.Montata) { V(M.T("Apri unità {u}", ("u", M.Stato.V("mounted").S("letter") + ":")), M.ApriUnita); V(M.T("Smonta"), () => M.Fai("desmontar")); }
        else V(M.T("Monta unità"), () => M.Fai("montar"), M.Collegato);
        m.Items.Add(new WF.ToolStripSeparator()); V(M.T("Esci"), Esci);
        icona.ContextMenuStrip = m; icona.Text = M.Montata ? M.T("T-Disk — unità {u} montata", ("u", M.Stato.V("mounted").S("letter") + ":")) : "T-Disk";
    }
    async void Esci() {
        try {
            if ((await M.Chiama("ocupado")).Vero() && MessageBox.Show(M.T("Ci sono file in invio a Telegram in questo momento. Se esci, queste copie si interrompono e Windows avvisa che non sono terminate: basta copiarli di nuovo dopo."), M.T("Invio in corso"), MessageBoxButton.OKCancel, MessageBoxImage.Warning) != MessageBoxResult.OK) return;
        } catch { }
        Motore.Io.Chiudi();
    }
    async void Avvisa(string s, bool errore) {
        var n = ++nAvviso; avviso.Child = new TextBlock { Text = s, TextWrapping = TextWrapping.Wrap, Foreground = Brushes.White };
        avviso.Background = new SolidColorBrush(errore ? Color.FromRgb(0xB4, 0x23, 0x3A) : Color.FromRgb(0x1F, 0x7A, 0x4D)); avviso.Visibility = Visibility.Visible;
        await Task.Delay(errore ? 7000 : 3500); if (n == nAvviso) avviso.Visibility = Visibility.Collapsed;
    }
}

public abstract class Pagina { protected static Motore M => Motore.Io; public abstract FrameworkElement Vista { get; } public abstract void Aggiorna(); protected static string T(string k, params (string, object)[] v) => M.T(k, v); }

/// <summary>Domanda con pulsanti dal nome chiaro. Restituisce l'indice scelto, -1 se si annulla.</summary>
public static class Dialogo {
    public static int Scegli(string titolo, string testo, params string[] scelte) {
        var r = -1; var w = new Window { Title = "T-Disk", SizeToContent = SizeToContent.WidthAndHeight, MaxWidth = 560, ResizeMode = ResizeMode.NoResize, ShowInTaskbar = false, WindowStartupLocation = WindowStartupLocation.CenterOwner, Owner = Application.Current.Windows.OfType<Window>().FirstOrDefault(x => x.IsActive) ?? Application.Current.MainWindow };
        var b = scelte.Select((s, i) => U.Azione(s, () => { r = i; w.Close(); return Task.CompletedTask; }, i == 0)).Append(U.Azione(Motore.Io.T("Annulla"), () => { w.Close(); return Task.CompletedTask; })).ToArray();
        w.Content = new Border { Padding = new(24), Child = U.Pila(new TextBlock { Text = titolo, FontSize = 16, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap }, testo == "" ? null : U.Dica(testo), U.Riga(b)) };
        w.ShowDialog(); return r;
    }
}

/// <summary>Mattoni delle schermate.</summary>
public static class U {
    public static readonly FontFamily Simboli = new("Segoe Fluent Icons, Segoe MDL2 Assets");
    static Style? S(string k) => Application.Current.TryFindResource(k) as Style;
    public static TextBlock Titolo(string s) => new() { Text = s, FontSize = 26, FontWeight = FontWeights.SemiBold, Margin = new(0, 0, 0, 12) };
    public static TextBlock Testo(string s = "") => new() { Text = s, TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center };
    /// <summary>Testo secondario; accetta il grassetto dei dizionari.</summary>
    public static TextBlock Dica(string s = "") { var t = Testo(); t.Opacity = .72; Scrivi(t, s); return t; }
    public static void Scrivi(TextBlock t, string s) {
        t.Inlines.Clear(); var g = false;
        foreach (var x in System.Text.RegularExpressions.Regex.Split(s, "</?b>")) { t.Inlines.Add(new System.Windows.Documents.Run(x) { FontWeight = g ? FontWeights.SemiBold : FontWeights.Normal }); g = !g; }
    }
    public static StackPanel Pila(params UIElement?[] e) { var p = new StackPanel(); foreach (var x in e) if (x != null) { if (p.Children.Count > 0 && x is FrameworkElement f && f.Margin == default) f.Margin = new(0, 10, 0, 0); p.Children.Add(x); } return p; }
    public static WrapPanel Riga(params UIElement?[] e) { var p = new WrapPanel(); foreach (var x in e) if (x != null) { if (x is FrameworkElement f && f.Margin == default) f.Margin = new(0, 0, 10, 0); p.Children.Add(x); } return p; }
    public static T Centro<T>(this T e) where T : FrameworkElement { e.HorizontalAlignment = HorizontalAlignment.Center; e.VerticalAlignment = VerticalAlignment.Center; e.MaxWidth = 460; return e; }
    public static Border Scheda(string? titolo, params UIElement?[] e) {
        var p = Pila([titolo == null ? null : new TextBlock { Text = titolo, FontSize = 15, FontWeight = FontWeights.SemiBold }, .. e]);
        var b = new Border { CornerRadius = new(8), Padding = new(18), Margin = new(0, 0, 0, 12), BorderThickness = new(1), Child = p };
        b.SetResourceReference(Border.BackgroundProperty, "CardBackgroundFillColorDefaultBrush"); b.SetResourceReference(Border.BorderBrushProperty, "CardStrokeColorDefaultBrush");
        return b;
    }
    public static ScrollViewer Pagina(string titolo, params UIElement?[] e) => new() { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Padding = new(28, 22, 28, 22), Content = Pila([Titolo(titolo), .. e]).Largo() };
    static StackPanel Largo(this StackPanel p) { p.MaxWidth = 860; return p; }
    public static Button Azione(string s, Func<Task> f, bool primaria = false) {
        var b = new Button { Content = s, Padding = new(14, 6, 14, 6), HorizontalAlignment = HorizontalAlignment.Left };
        if (primaria && S("AccentButtonStyle") is { } st) b.Style = st;
        b.Click += async (_, _) => { b.IsEnabled = false; try { await f(); } finally { b.IsEnabled = true; } };
        return b;
    }
    public static Grid Voce(string nome, UIElement valore) {
        var g = new Grid { MinHeight = 32 }; g.ColumnDefinitions.Add(new()); g.ColumnDefinitions.Add(new() { Width = GridLength.Auto });
        g.Children.Add(Testo(nome)); if (valore is FrameworkElement f) { f.VerticalAlignment = VerticalAlignment.Center; if (f.Margin == default) f.Margin = new(16, 0, 0, 0); } Grid.SetColumn(valore, 1); g.Children.Add(valore); return g;
    }
    public static CheckBox Spunta(string s, Action<bool>? cambia = null) { var c = new CheckBox { Content = new TextBlock { Text = s, TextWrapping = TextWrapping.Wrap } }; if (cambia != null) c.Click += (_, _) => cambia(c.IsChecked == true); return c; }
    public static ComboBox Scelta(IEnumerable<(object V, string N)> l, double w = 200) { var c = new ComboBox { MinWidth = w, SelectedValuePath = "Tag" }; foreach (var (v, n) in l) c.Items.Add(new ComboBoxItem { Content = n, Tag = v }); return c; }
    public static Grid Campo(string nome, Control c) { c.MinWidth = 260; return Voce(nome, c); }
    /// <summary>Tabella di sola lettura; la prima colonna ha il simbolo (proprietà Simbolo e Nome).</summary>
    public static DataGrid Tabella(params (string Titolo, string Campo, double Largo)[] col) {
        var g = new DataGrid { AutoGenerateColumns = false, IsReadOnly = true, CanUserAddRows = false, CanUserDeleteRows = false, CanUserReorderColumns = false, CanUserSortColumns = false, CanUserResizeRows = false, HeadersVisibility = DataGridHeadersVisibility.Column, GridLinesVisibility = DataGridGridLinesVisibility.None, SelectionMode = DataGridSelectionMode.Extended, SelectionUnit = DataGridSelectionUnit.FullRow, RowHeight = 34 };
        foreach (var (t, c, w) in col) {
            var p = new FrameworkElementFactory(typeof(StackPanel)); p.SetValue(StackPanel.OrientationProperty, Orientation.Horizontal); p.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center); p.SetValue(FrameworkElement.MarginProperty, new Thickness(8, 0, 8, 0));
            if (c == "Nome") { var i = new FrameworkElementFactory(typeof(TextBlock)); i.SetBinding(TextBlock.TextProperty, new System.Windows.Data.Binding("Simbolo")); i.SetValue(TextBlock.FontFamilyProperty, Simboli); i.SetValue(FrameworkElement.MarginProperty, new Thickness(0, 2, 8, 0)); p.AppendChild(i); }
            var x = new FrameworkElementFactory(typeof(TextBlock)); x.SetBinding(TextBlock.TextProperty, new System.Windows.Data.Binding(c)); x.SetValue(TextBlock.TextTrimmingProperty, TextTrimming.CharacterEllipsis); p.AppendChild(x);
            g.Columns.Add(new DataGridTemplateColumn { Header = t, Width = c == "Nome" ? new DataGridLength(1, DataGridLengthUnitType.Star) : new DataGridLength(w), CellTemplate = new DataTemplate { VisualTree = p } });
        }
        return g;
    }
    public static void Vedi(this UIElement e, bool si) => e.Visibility = si ? Visibility.Visible : Visibility.Collapsed;
    public static bool Conferma(string s) => MessageBox.Show(Application.Current.MainWindow!, s, "T-Disk", MessageBoxButton.OKCancel, MessageBoxImage.Question) == MessageBoxResult.OK;
}
