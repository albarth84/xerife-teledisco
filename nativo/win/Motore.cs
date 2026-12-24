// Dialogo con il motore (nativo/nucleo.js) a righe JSON, e stato mostrato nelle schermate.
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Threading;

namespace TDisk;

/// <summary>Lettura tollerante: ciò che manca vale vuoto, zero o falso.</summary>
public static class Json {
    public static JsonNode? V(this JsonNode? n, string k) => n is JsonObject o ? o[k] : null;
    public static string S(this JsonNode? n, string k) => n.V(k).Testo();
    public static string Testo(this JsonNode? n) => n is JsonValue v ? (v.TryGetValue(out string? s) ? s : v.ToJsonString()) : "";
    public static double D(this JsonNode? n, string k) => n.V(k) is JsonValue v && v.TryGetValue(out double d) ? d : 0;
    public static int I(this JsonNode? n, string k) => (int)n.D(k);
    public static bool B(this JsonNode? n, string k) => n.V(k).Vero();
    public static bool Vero(this JsonNode? n) => n is JsonValue v && v.TryGetValue(out bool b) && b;
    public static bool C(this JsonNode? n, string k) => n.V(k) != null;
    public static IEnumerable<JsonNode?> L(this JsonNode? n, string k) => n.V(k) as JsonArray ?? [];
    public static DateTime Data(this JsonNode? n, string k) => DateTimeOffset.FromUnixTimeMilliseconds((long)n.D(k)).LocalDateTime;
}

public sealed class Motore {
    public static readonly Motore Io = new();
    public JsonNode? Stato { get; private set; }
    public Dictionary<string, string> Testi { get; private set; } = [];
    public string Lingua { get; private set; } = "it";
    public event Action? Cambiato;            // nuovo stato
    public event Action? LinguaCambiata;
    public event Action<string, bool>? Avviso; // testo, errore
    public event Action<string>? Notifica;
    public event Action<string?>? Fermo;       // null = pronto

    static readonly string? Prova = Environment.GetEnvironmentVariable("TDISK_DADOS");
    public static readonly string? Portatile = Environment.GetEnvironmentVariable("TDISK_PORTATILE");
    public static readonly string Base = Portatile ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Xerife TeleDisco");
    public static string Dati => Prova ?? Path.Combine(Base, Portatile != null ? "TeleDisco-dados" : "dados");
    static string Risorse => Path.Combine(AppContext.BaseDirectory, "risorse");

    Process? p;
    readonly Dictionary<int, TaskCompletionSource<JsonNode?>> attese = [];
    int n; bool chiude;
    Dispatcher Ui => Application.Current.Dispatcher;

    public void Avvia() {
        var i = new ProcessStartInfo(Path.Combine(Risorse, "motore", "node.exe")) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8, StandardInputEncoding = new UTF8Encoding(false) };
        i.ArgumentList.Add(Environment.GetEnvironmentVariable("TDISK_MOTOR") ?? Path.Combine(Risorse, "motore", "nativo", "nucleo.js"));
        try { p = Process.Start(i)!; } catch (Exception e) { Fermo?.Invoke(e.Message); return; }
        p.EnableRaisingEvents = true;
        p.Exited += (_, _) => Ui.BeginInvoke(Uscito);
        var lettore = p.StandardOutput;
        new Thread(() => { try { while (lettore.ReadLine() is { } r) Ui.BeginInvoke(() => Ricevi(r)); } catch { } }) { IsBackground = true }.Start();
        Simboli.Prepara();
        _ = Inizio();
    }

    async Task Inizio() {
        try {
            var o = new JsonObject { ["dados"] = Dati, ["vendor"] = Path.Combine(Risorse, "vendor"), ["chave"] = Chiave(), ["idioma"] = System.Globalization.CultureInfo.CurrentUICulture.Name, ["portatil"] = Portatile != null };
            if (Prova != null) o["dev"] = true;
            var r = await Chiama("inicio", o.DeepClone());
            if (r.B("precisaChaveAntiga")) { // login della versione con Electron
                if (ChiaveElectron() is { } k) o["chaveAntiga"] = k; else o["semChaveAntiga"] = true;
                await Chiama("inicio", o.DeepClone());
            }
            Stato = await Chiama("estado");
            Fermo?.Invoke(null); Cambiato?.Invoke();
        } catch (Exception e) { Fermo?.Invoke(e.Message); }
    }

    void Uscito() {
        p = null;
        foreach (var a in attese.Values) a.TrySetException(new Exception(T("Il motore di T-Disk non è in funzione.")));
        attese.Clear();
        if (chiude) Application.Current.Shutdown(); else Fermo?.Invoke(T("Il motore di T-Disk si è fermato (codice {c}).", ("c", "")));
    }

    void Scrivi(JsonObject o) { try { p?.StandardInput.WriteLine(o.ToJsonString()); p?.StandardInput.Flush(); } catch (IOException) { } }
    public Task<JsonNode?> Chiama(string m, params JsonNode?[] a) {
        if (p == null) throw new Exception(T("Il motore di T-Disk non è in funzione."));
        var t = new TaskCompletionSource<JsonNode?>(); attese[++n] = t;
        Scrivi(new JsonObject { ["id"] = n, ["m"] = m, ["a"] = new JsonArray(a) });
        return t.Task;
    }
    /// <summary>Chiama e mostra l'eventuale errore. (true, dati) se è andata bene.</summary>
    public async Task<(bool Ok, JsonNode? Dati)> Fai(string m, string? ok = null, params JsonNode?[] a) {
        try { var r = await Chiama(m, a); if (ok != null) Mostra(ok); return (true, r); } catch (Exception e) { Mostra(e.Message, true); return (false, null); }
    }
    public void Mostra(string s, bool errore = false) => Avviso?.Invoke(s, errore);

    void Ricevi(string riga) {
        JsonNode? j; try { j = JsonNode.Parse(riga); } catch (JsonException) { return; }
        if (j.C("id")) {
            if (attese.Remove(j.I("id"), out var t)) { if (j.B("ok")) t.TrySetResult(j.V("data")); else t.TrySetException(new Exception(j.S("error"))); }
        } else if (j.C("pede")) Rispondi(j!);
        else switch (j.S("ev")) {
            case "estado": Stato = j.V("data"); Cambiato?.Invoke(); break;
            case "idioma":
                Lingua = j.V("data").S("idioma");
                Testi = (j.V("data").V("textos") as JsonObject)?.ToDictionary(x => x.Key, x => x.Value.Testo()) ?? [];
                LinguaCambiata?.Invoke(); break;
            case "erro": Mostra(j.V("data").Testo(), true); break;
            case "simboli": Simboli.Aggiorna(j.V("data")); break;
            case "notificacao": Notifica?.Invoke(j.V("data").Testo()); break;
        }
    }
    void Rispondi(JsonNode j) {
        var o = (j.V("a") as JsonArray)?[0];
        if (j.S("m") == "conflitto") {
            var r = Dialogo.Scegli(T("{n} elementi esistono già nella destinazione", ("n", o.I("n"))), string.Join("\n", o.L("nomi").Select(x => x.Testo())), T("Mantieni entrambi"), T("Sostituisci"));
            Scrivi(new JsonObject { ["resposta"] = j.I("pede"), ["data"] = r switch { 0 => "entrambi", 1 => "sostituisci", _ => null } }); return;
        }
        var d = new Microsoft.Win32.OpenFolderDialog { Title = o.C("mensagem") ? o.S("mensagem") : o.S("titulo"), Multiselect = o.B("varias") };
        if (o.C("inicio") && Directory.Exists(o.S("inicio"))) d.InitialDirectory = o.S("inicio");
        var ok = d.ShowDialog(Application.Current.MainWindow) == true;
        Scrivi(new JsonObject { ["resposta"] = j.I("pede"), ["data"] = new JsonArray(ok ? [.. d.FolderNames.Select(x => (JsonNode?)x)] : []) });
    }

    /// <summary>Smonta l'unità e chiude; se il motore non risponde l'app esce comunque.</summary>
    public void Chiudi() {
        chiude = true;
        if (p == null) { Application.Current.Shutdown(); return; }
        Scrivi(new JsonObject { ["id"] = 0, ["m"] = "fechar", ["a"] = new JsonArray() });
    }

    // ---------- chiavi: DPAPI, le apre solo questo utente su questo PC ----------
    static string Chiave() {
        if (Prova != null) return Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray());
        var f = Path.Combine(Dati, "chiave.bin");
        if (File.Exists(f)) try { return Convert.ToBase64String(ProtectedData.Unprotect(File.ReadAllBytes(f), null, DataProtectionScope.CurrentUser)); } catch (CryptographicException) { }
        var k = RandomNumberGenerator.GetBytes(32);
        Directory.CreateDirectory(Dati);
        File.WriteAllBytes(f, ProtectedData.Protect(k, null, DataProtectionScope.CurrentUser));
        return Convert.ToBase64String(k);
    }
    public static string? ChiaveElectron(string? cartella = null) {
        foreach (var d in new[] { cartella ?? Base, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "xerife-teledisco") }) try {
            var j = JsonNode.Parse(File.ReadAllText(Path.Combine(d, "Local State")));
            var b = Convert.FromBase64String(j.V("os_crypt").S("encrypted_key"));
            return Convert.ToBase64String(ProtectedData.Unprotect(b[5..], null, DataProtectionScope.CurrentUser)); // i primi 5 byte sono "DPAPI"
        } catch (Exception e) when (e is IOException or CryptographicException or JsonException or FormatException or ArgumentException) { }
        return null;
    }

    // ---------- testi e formati ----------
    public string T(string k, params (string, object)[] v) {
        var s = Testi.GetValueOrDefault(k, k);
        foreach (var (a, b) in v) s = s.Replace("{" + a + "}", b.ToString());
        return s;
    }
    public System.Globalization.CultureInfo Cultura => new(Lingua == "en" ? "en-US" : "it-IT");
    public string Quando(DateTime d) => d.ToString("d MMM yyyy, HH:mm", Cultura);
    public string Num(double x) => x.ToString("N0", Cultura);
    public string Dim(double b) {
        if (b < 1) return "0 B";
        string[] u = ["B", "KB", "MB", "GB", "TB", "PB"]; var i = Math.Min((int)(Math.Log(b) / Math.Log(1024)), 5);
        return (b / Math.Pow(1024, i)).ToString(i == 0 ? "N0" : "N1", Cultura) + " " + u[i];
    }
    public string Durata(double s) { var x = (int)(s / 60); return x < 60 ? T("{m} min rimanenti", ("m", x)) : T("{h} h {m} min rimanenti", ("h", x / 60), ("m", x % 60)); }
    public bool Collegato => Stato.S("status") is "conectado" or "montado";
    public bool Montata => Stato.C("mounted");
    public void ApriUnita() { if (Montata) Apri(Stato.V("mounted").S("letter") + ":\\"); }
    public static void Apri(string x) { try { Process.Start(new ProcessStartInfo(x) { UseShellExecute = true }); } catch (Exception e) { Io.Mostra(e.Message, true); } }
}
