import FinderSync
import SwiftUI

enum FinderExt { static func abrirAjustes() { FIFinderSyncController.showExtensionManagementInterface() } }

struct TelaOpcoes: View {
    @EnvironmentObject var m: Modelo
    @State private var o = J(nil)
    @State private var idioma = "auto"; @State private var nome = ""; @State private var montarAuto = true; @State private var inicio = Inicio.ligado
    @State private var modo = "direto"; @State private var cache = 10; @State private var previas = 1024
    @State private var sair = false
    var body: some View {
        Form {
            Section(t("Generali")) {
                Picker("Idioma · Lingua · Language", selection: $idioma) { Text(t("Automatica (lingua del sistema)")).tag("auto"); ForEach(o["idiomas"].lista.map { ($0[0].s, $0[1].s) }, id: \.0) { Text($0.1).tag($0.0) } }
                    .onChange(of: idioma) { v in if o.tem && v != o["idioma"].s { Task { await m.fazer("salvarOpcoes", ["idioma": v]); await ler() } } }
                HStack { TextField(t("Nome di questo computer in Telegram (Impostazioni › Dispositivi)"), text: $nome, prompt: Text("T-Disk")); Acao(t("Salva")) { await m.fazer("salvarOpcoes", ["dispositivo": nome], ok: t("Nome del dispositivo salvato.")) } }
                Toggle(t("Monta l'unità automaticamente all'apertura"), isOn: $montarAuto).onChange(of: montarAuto) { v in if o.tem && v != o["autoMount"].b { Task { await m.fazer("salvarOpcoes", ["autoMount": v]); await ler() } } }
                Toggle(t("Apri all'accesso al Mac (nella barra dei menu)"), isOn: $inicio).onChange(of: inicio) { v in guard v != Inicio.ligado else { return }; do { try Inicio.mudar(v) } catch { m.avisar(error.localizedDescription, erro: true); inicio = Inicio.ligado } }
            }
            Section(t("Come la copia arriva su Telegram")) {
                Picker("", selection: $modo) { Text(t("Invio diretto (consigliato)")).tag("direto"); Text(t("Con cache su disco")).tag("cache") }.pickerStyle(.radioGroup).labelsHidden()
                if modo == "cache" { Dica(t("La copia finisce subito e il caricamento continua in background. Permette anche di modificare i file direttamente nell'unità (Word, Excel). Occupa spazio nella cartella della cache.")); Stepper(value: $cache, in: 1...500) { LabeledContent(t("Dimensione massima della cache di invio (GB)"), value: "\(cache)") } }
                Picker(t("Cache di caricamento (icone e miniature)"), selection: $previas) { Text(t("Disattivata (non conserva nulla)")).tag(0); ForEach([256, 512, 1024, 2048, 5120, 10240], id: \.self) { Text(m.tam(Double($0) * 1_048_576)).tag($0) } }
                LabeledContent(t("Cartella della cache")) { VStack(alignment: .trailing) { Text(m.e["pastaCache"].s).font(.caption).textSelection(.enabled); HStack { Acao(t("Scegli un'altra cartella...")) { if let r = await m.fazer("escolherPastaCache"), r.tem { await salvar(["pastaCache": r.s]) } }; Acao(t("Usa la cartella predefinita")) { await salvar(["pastaCache": ""]) } } } }
                HStack { Acao(t("Salva"), destaque: true) { await salvar([:]) }; Acao(t("Svuota cache di caricamento")) { await m.fazer("limparPrevias", ok: t("Cache di caricamento svuotata.")) } }
            }
            Cifra()
            Atualizacoes()
            Section(t("Account e dati")) {
                HStack { Acao(t("Salva l'indice su Telegram ora")) { await m.fazer("salvarIndice", ok: t("Indice salvato nel canale.")) }; Button(t("Apri cartella dei dati")) { NSWorkspace.shared.open(URL(fileURLWithPath: m.e["dataDir"].s)) }; Spacer(); Button(t("Esci dall'account"), role: .destructive) { sair = true } }
            }
        }.formStyle(.grouped).task { await ler() }
        .confirmationDialog(t("Uscire dall'account? L'unità verrà smontata. I file restano nel canale di Telegram."), isPresented: $sair) { Button(t("Esci dall'account"), role: .destructive) { Task { await m.fazer("sair") } } }
    }
    func ler() async {
        guard let r = await m.fazer("opcoes") else { return }
        o = r; idioma = r["idioma"].s; nome = r["dispositivo"].s; montarAuto = r["autoMount"].b; modo = r["modoEnvio"].s; cache = r["cacheSizeGB"].i; previas = r["cachePreviasMB"].i
    }
    func salvar(_ x: [String: Any]) async {
        let r = await m.fazer("salvarOpcoes", ["modoEnvio": modo, "cacheSizeGB": cache, "cachePreviasMB": previas].merging(x) { $1 })
        if let r { m.avisar(r.s == "feito" ? t("Impostazioni salvate. L'unità è stata rimontata con la nuova modalità.") : r.s == "depois" ? t("Impostazioni salvate. La nuova modalità varrà quando gli invii saranno finiti e l'unità verrà rimontata.") : t("Impostazioni salvate.")) }
        await ler()
    }
}

struct Cifra: View {
    @EnvironmentObject var m: Modelo
    @State private var a = ""; @State private var b = ""; @State private var atual = ""; @State private var confirmar = false
    var body: some View {
        let c = m.e["cifra"]
        Section(t("Crittografia dei file (facoltativa)")) {
            Dica(!c["existe"].b ? t("Disattivata.") : c["precisaSenha"].b ? t("Questo account ha file cifrati. Inserisci la password per aprirli su questo computer.") : c["ligado"].b ? t("🔒 Attiva: i prossimi file inviati saranno cifrati.") : t("Disattivata per i prossimi invii (i file già cifrati continuano ad aprirsi)."))
            if !c["existe"].b {
                Dica(t("Se dimentichi questa password, nessuno potrà recuperare i file cifrati. E non si aprono dall'app di Telegram sul telefono, solo da T-Disk. I file già presenti nell'unità non cambiano: vale per i prossimi invii."))
                SecureField(t("Crea una password (minimo 6 caratteri)"), text: $a); SecureField(t("Ripeti la password"), text: $b)
                Button(t("Attiva crittografia")) { if a != b { m.avisar(t("Le due password non coincidono."), erro: true) } else { confirmar = true } }.disabled(a.count < 6)
                    .confirmationDialog(t("Annota questa password in un luogo sicuro. Se la dimentichi, nessuno potrà aprire i file cifrati. Attivare la crittografia?"), isPresented: $confirmar) { Button(t("Attiva crittografia")) { Task { await m.fazer("cifraLigar", a, ok: t("Crittografia attivata.")); limpar() } } }
            } else if c["precisaSenha"].b {
                SecureField(t("Password di crittografia"), text: $a)
                Acao(t("Sblocca su questo computer"), destaque: true) { await m.fazer("cifraDesbloquear", a, ok: t("Password accettata: i file cifrati ora si aprono qui.")); limpar() }.disabled(a.isEmpty)
            } else {
                Toggle(t("Cifra i prossimi file inviati"), isOn: Binding(get: { c["ligado"].b }, set: { v in Task { if v { await m.fazer("cifraLigar", "") } else { await m.fazer("cifraDesligar") } } }))
                DisclosureGroup(t("Cambia la password")) {
                    SecureField(t("Password attuale"), text: $atual); SecureField(t("Nuova password"), text: $a); SecureField(t("Ripeti la nuova"), text: $b)
                    Acao(t("Cambia password")) { if a != b { return m.avisar(t("Le due nuove password non coincidono."), erro: true) }; if await m.fazer("cifraTrocar", atual, a, ok: t("Password cambiata.")) != nil { limpar() } }.disabled(a.count < 6)
                }
            }
        }
    }
    func limpar() { a = ""; b = ""; atual = "" }
}

struct Atualizacoes: View {
    @EnvironmentObject var m: Modelo
    @State private var auto = true; @State private var lido = false
    var body: some View {
        let a = m.e["atualizacao"], n = a["nova"]
        Section(t("Aggiornamenti")) {
            LabeledContent(t("Versione installata: {v}", ["v": a["versao"].s]), value: n.tem ? t("Disponibile la versione {v}", ["v": n["versao"].s]) : a["ultima"].tem ? t("Hai la versione più recente (controllato il {q}).", ["q": m.quando(a["ultima"].data)]) : "")
            if a["erro"].tem { Text(a["erro"].s).foregroundStyle(.red) }
            Toggle(t("Cerca aggiornamenti automaticamente (all'apertura e ogni 6 ore)"), isOn: $auto).onChange(of: auto) { v in if lido { Task { await m.fazer("salvarOpcoes", ["atualizarAuto": v]) } } }
            if a["baixando"].tem { ProgressView(value: min(1, max(0, a["baixando"]["feito"].d / max(1, a["baixando"]["total"].d)))) }
            HStack {
                Acao(t("Cerca ora")) { await m.fazer("atualizacaoVerificar") }
                if n["arquivo"].tem { Acao(t("Scarica e installa"), destaque: true) { if let r = await m.fazer("atualizacaoBaixar") { NSWorkspace.shared.open(URL(fileURLWithPath: r.s)); m.avisar(t("Trascina T-Disk in Applicazioni e riaprilo.")) } } }
                Acao(t("Vedi le versioni su GitHub")) { if let r = await m.fazer("atualizacaoPagina"), let u = URL(string: r.s) { NSWorkspace.shared.open(u) } }
            }
        }.task { if let r = await m.fazer("opcoes") { auto = r["atualizarAuto"].b; try? await Task.sleep(for: .milliseconds(100)); lido = true } }
    }
}
