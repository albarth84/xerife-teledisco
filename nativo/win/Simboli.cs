// Simboli in Esplora file (nuvola, spunta, freccia): installa la DLL di nativo/win/simboli e avvisa Esplora dei cambiamenti.
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace TDisk;

public static class Simboli {
    // l'ordine è quello di simboli.cpp. Windows usa solo i primi 15 nomi in ordine alfabetico: da qui gli spazi iniziali.
    static readonly (string Id, string Nome)[] Voci = [("{3E9B6C12-5D2A-4B7E-9C41-7A1D0F52C8E0}", "  T-Disk 1"), ("{3E9B6C11-5D2A-4B7E-9C41-7A1D0F52C8E0}", "  T-Disk 2"), ("{3E9B6C10-5D2A-4B7E-9C41-7A1D0F52C8E0}", "  T-Disk 3")];
    const string Classi = @"Software\Classes\CLSID\", Elenco = @"Software\Microsoft\Windows\CurrentVersion\Explorer\ShellIconOverlayIdentifiers\", Mia = @"Software\T-Disk";
    // la DLL si carica anche nei programmi avviati come amministratore: deve stare dove un utente normale non può cambiarla
    static readonly string Cartella = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "T-Disk");
    static string? Inclusa => Directory.Exists(Risorse) ? Directory.EnumerateFiles(Risorse, "simboli-*.dll").FirstOrDefault() : null;
    static string Risorse => Path.Combine(AppContext.BaseDirectory, "risorse");

    /// <summary>La versione installata è quella di questa app.</summary>
    public static bool Aggiornati { get { using var k = Registry.LocalMachine.OpenSubKey(Mia); return k?.GetValue("Simboli") is string s && Inclusa is { } i && Path.GetFileName(s) == Path.GetFileName(i) && File.Exists(s); } }

    /// <summary>Dice alla DLL dove il motore scrive la situazione dei file.</summary>
    public static void Prepara() { try { using var k = Registry.CurrentUser.CreateSubKey(Mia); k.SetValue("Simboli", Path.Combine(Motore.Dati, "simboli.txt")); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { } }

    // ---------- con i permessi di amministratore ----------
    public static int Installa() {
        try {
            if (Inclusa is not { } da) return 2;
            Directory.CreateDirectory(Cartella);
            var a = Path.Combine(Cartella, Path.GetFileName(da));
            if (!File.Exists(a)) File.Copy(da, a); // il nome cambia con il codice
            foreach (var (id, nome) in Voci) {
                using (var c = Registry.LocalMachine.CreateSubKey(Classi + id)) c.SetValue("", "T-Disk");
                using (var c = Registry.LocalMachine.CreateSubKey(Classi + id + @"\InprocServer32")) { c.SetValue("", a); c.SetValue("ThreadingModel", "Apartment"); }
                using (var c = Registry.LocalMachine.CreateSubKey(Elenco + nome)) c.SetValue("", id);
            }
            using (var k = Registry.LocalMachine.CreateSubKey(Mia)) k.SetValue("Simboli", a);
            Pulisci(a); return 0;
        } catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException) { return 1; }
    }
    public static int Togli() {
        try {
            foreach (var (id, nome) in Voci) { Registry.LocalMachine.DeleteSubKeyTree(Elenco + nome, false); Registry.LocalMachine.DeleteSubKeyTree(Classi + id, false); }
            Registry.LocalMachine.DeleteSubKeyTree(Mia, false);
            Pulisci(null); return 0;
        } catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException) { return 1; }
    }
    /// <summary>Elimina le DLL che non servono più; quelle in uso spariscono al prossimo riavvio di Windows.</summary>
    static void Pulisci(string? tieni) {
        if (!Directory.Exists(Cartella)) return;
        foreach (var f in Directory.EnumerateFiles(Cartella, "simboli-*.dll").Where(x => !x.Equals(tieni, StringComparison.OrdinalIgnoreCase)).ToArray())
            try { File.Delete(f); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { MoveFileEx(f, null, 4); }
        if (tieni == null) try { Directory.Delete(Cartella); } catch (IOException) { MoveFileEx(Cartella, null, 4); }
    }

    // ---------- dall'app ----------
    /// <summary>Rilancia l'app come amministratore per un solo comando. Falso se l'utente rifiuta o non riesce.</summary>
    public static async Task<bool> Chiedi(string comando) {
        try {
            using var p = Process.Start(new ProcessStartInfo(Environment.ProcessPath!, comando) { UseShellExecute = true, Verb = "runas" })!;
            await p.WaitForExitAsync();
            if (p.ExitCode == 0) return true;
            Motore.Io.Mostra(Motore.Io.T("Non è stato possibile modificare i simboli (codice {c}).", ("c", p.ExitCode)), true);
        } catch (Win32Exception) { Motore.Io.Mostra(Motore.Io.T("Permesso non concesso: non è cambiato nulla."), true); }
        return false;
    }
    public static async Task RiavviaEsplora() {
        var io = Process.GetCurrentProcess().SessionId;
        foreach (var p in Process.GetProcessesByName("explorer").Where(x => x.SessionId == io)) try { p.Kill(); await p.WaitForExitAsync(); } catch (Exception e) when (e is Win32Exception or InvalidOperationException) { }
        // di solito Windows lo riavvia da solo
        for (var i = 0; i < 8; i++) { await Task.Delay(500); if (Process.GetProcessesByName("explorer").Any(x => x.SessionId == io)) return; }
        Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"));
    }
    /// <summary>Fa ridisegnare a Esplora i file il cui simbolo è cambiato.</summary>
    public static async void Aggiorna(JsonNode? d) {
        var r = d.S("raiz"); if (r == "") return;
        await Task.Delay(1500); // la DLL rilegge la situazione al massimo una volta al secondo
        var c = d.L("caminhos").Select(x => x.Testo()).ToArray();
        await Task.Run(() => { foreach (var x in c) SHChangeNotify(0x2000, 5, r + x, null); }); // SHCNE_UPDATEITEM, SHCNF_PATHW
    }
    public static StackPanel Legenda(string icona, string testo) {
        var f = BitmapDecoder.Create(new Uri($"pack://application:,,,/simboli/{icona}.ico"), BitmapCreateOptions.None, BitmapCacheOption.OnLoad).Frames.MaxBy(x => x.PixelWidth)!;
        // il simbolo sta nell'angolo in basso a sinistra di un'icona trasparente
        var i = new Image { Width = 22, Height = 22, Margin = new(0, 0, 8, 0), Source = new CroppedBitmap(f, new Int32Rect(0, 160, 96, 96)) };
        return new() { Orientation = Orientation.Horizontal, Children = { i, U.Testo(testo) } };
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern void SHChangeNotify(int evento, uint tipo, string a, string? b);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileEx(string da, string? a, int come);
}
