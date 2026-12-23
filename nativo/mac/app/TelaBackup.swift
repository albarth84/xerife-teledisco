import QuickLook
import SwiftUI

struct TelaBackup: View {
    @EnvironmentObject var m: Modelo
    var body: some View { if m.e["backup"]["temSenha"].b { BackupPronto() } else { BackupInicio() } }
}

struct BackupInicio: View {
    @EnvironmentObject var m: Modelo
    @State private var nome = ""; @State private var a = ""; @State private var b = ""
    var body: some View {
        Form {
            Section(t("Backup di questo computer")) {
                Dica(t("T-Disk salva su Telegram le cartelle che scegli, già cifrate. Dopo il primo backup invia solo ciò che è cambiato, e puoi recuperare le versioni precedenti."))
                TextField(t("Nome di questo computer"), text: $nome)
                SecureField(t("Password del backup"), text: $a); SecureField(t("Ripeti la password"), text: $b)
                Label { Dica(t("<b>Conserva questa password fuori da questo computer.</b> Se si rompe, è lei che apre il backup; senza, nessuno può recuperare i file. Avevi già un backup? Usa lo stesso nome e la stessa password.")) } icon: { Image(systemName: "key.fill").foregroundStyle(.orange) }
                Acao(t("Continua"), destaque: true) {
                    if a != b { return m.avisar(t("Le password non coincidono."), erro: true) }
                    if let r = await m.fazer("bkSenha", a, nome) { m.avisar(r["existia"].b ? t("Trovato un backup esistente.") : t("Ora scegli le cartelle.")) }
                }.disabled(a.isEmpty || nome.isEmpty)
            }
        }.formStyle(.grouped).onAppear { nome = m.e["backup"]["nome"].s }
    }
}

struct BackupPronto: View {
    @EnvironmentObject var m: Modelo
    @State private var attivo = false; @State private var giorni: Set<Int> = []; @State private var ora = 13; @State private var g = 7; @State private var s = 5; @State private var me = 12; @State private var nuvola = true
    @State private var navegar = false; @State private var confirmar = false
    var body: some View {
        let b = m.e["backup"], u = b["ultimo"], p = b["progresso"]
        Form {
            Section(b["nome"].s) {
                if b["emCurso"].tem {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(fase(b, p))
                        if p["totali"].d > 0 { ProgressView(value: min(1, p["percento"].d)) } else { ProgressView().progressViewStyle(.linear) }
                    }
                }
                LabeledContent(t("Ultimo backup"), value: b["ultimoBom"].tem ? m.quando(b["ultimoBom"].data) : t("Ancora nessun backup completo."))
                if u["ok"].b { Dica(t("{a} file, {b} in totale; {c} nuovi l'ultima volta.", ["a": m.num(u["arquivos"].i), "b": m.tam(u["total"].d), "c": m.tam(u["novos"].d)])) }
                if u["interrotto"].b && !b["emCurso"].tem { Dica(t("L'ultimo è stato interrotto: il prossimo riparte da ciò che è già stato inviato.")) }
                if u.tem && !u["ok"].b && !u["interrotto"].b && !b["emCurso"].tem { Label(t("L'ultimo backup non è riuscito ({d})", ["d": m.quando(u["fim"].data)]) + "\n" + u["mensagem"].s, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red).textSelection(.enabled) }
                LabeledContent(t("Prossimo backup"), value: b["proximo"].tem ? m.quando(b["proximo"].data) : t("Il backup automatico è disattivato."))
                if u["ok"].b && u["nNaoLidos"].i > 0 {
                    DisclosureGroup(t("{n} elementi non sono stati letti e sono rimasti fuori", ["n": u["nNaoLidos"].i])) {
                        Text(u["naoLidos"].lista.map(\.s).joined(separator: "\n")).font(.caption).textSelection(.enabled)
                        Dica(t("Se sono intere cartelle, dai a T-Disk l'\"Accesso completo al disco\" in Impostazioni di Sistema > Privacy e sicurezza e riapri l'app."))
                        Button(t("Apri Impostazioni")) { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")!) }
                    }
                }
                HStack {
                    if b["emCurso"].tem { Button(t("Ferma"), role: .destructive) { confirmar = true } }
                    else { Acao(t("Fai il backup adesso"), destaque: true) { await m.fazer("bkFazer") }.disabled(b["pastas"].lista.isEmpty) }
                    Button(t("Cerca e recupera file..."), systemImage: "magnifyingglass") { navegar = true }
                }
            }
            Section(t("Cartelle")) {
                ForEach(b["pastas"].lista.map(\.s), id: \.self) { x in HStack { Label(x, systemImage: "folder").lineLimit(1).truncationMode(.middle); Spacer(); Acao(t("Togli")) { await m.fazer("bkTirar", x) }.buttonStyle(.link) } }
                if b["pastas"].lista.isEmpty { Text(t("Nessuna cartella scelta.")).foregroundStyle(.secondary) }
                HStack {
                    Acao(t("Aggiungi cartella...")) { await m.fazer("bkAdicionar") }
                    Acao(t("Aggiungi Scrivania, Documenti e Immagini")) { await m.fazer("bkAdicionar", ["Desktop", "Documents", "Pictures"].map { NSHomeDirectory() + "/" + $0 }) }
                }
            }
            Section(t("Programmazione")) {
                Toggle(t("Backup automatico nei giorni scelti"), isOn: $attivo)
                LabeledContent(t("Giorni")) { HStack(spacing: 4) { ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { Dia(curto: dia($0), longo: diaLongo($0), d: $0, giorni: $giorni) } } }
                Picker(t("Ora"), selection: $ora) { ForEach(0..<24) { Text(String(format: "%02d:00", $0)).tag($0) } }
                Stepper(value: $g, in: 1...365) { LabeledContent(t("Giorni conservati"), value: "\(g)") }
                Stepper(value: $s, in: 0...520) { LabeledContent(t("Settimane conservate"), value: "\(s)") }
                Stepper(value: $me, in: 0...120) { LabeledContent(t("Mesi conservati"), value: "\(me)") }
                Toggle(t("Scarica e salva anche i file che sono solo nel cloud (iCloud, OneDrive)"), isOn: $nuvola)
                Dica(t("Se a quell'ora il computer è spento o in stop, il backup parte quando T-Disk torna in funzione."))
                Acao(t("Salva")) { await m.fazer("bkConfigurar", ["attivo": attivo, "giorni": Array(giorni), "ora": ora, "tieni": [g, s, me], "nuvola": nuvola], ok: t("Programmazione salvata.")) }
            }
        }.formStyle(.grouped)
        .onAppear { attivo = b["attivo"].b; giorni = Set(b["giorni"].lista.map(\.i)); ora = b["ora"].i; let x = b["tieni"].lista.map(\.i); if x.count == 3 { g = x[0]; s = x[1]; me = x[2] }; nuvola = b["nuvola"].b; if ProcessInfo.processInfo.environment["TDISK_NAVEGAR"] != nil { navegar = true } }
        .sheet(isPresented: $navegar) { Navegador().environmentObject(m) }
        .confirmationDialog(t("Fermare? Ciò che è già stato inviato non si perde."), isPresented: $confirmar) { Button(t("Ferma"), role: .destructive) { Task { await m.fazer("bkParar") } } }
    }
    func fase(_ b: J, _ p: J) -> String {
        let v: [String: Any] = ["a": m.tam(p["fatti"].d), "b": m.tam(p["totali"].d)]
        if b["emCurso"].s == "ripristino" { return p["totali"].d > 0 ? t("Ripristino in corso: {a} di {b}.", v) : t("Preparazione del ripristino...") }
        if b["fase"].s == "limpeza" { return t("Eliminazione delle versioni vecchie...") }
        if b["fase"].s == "conferencia" { return t("Controllo del backup su Telegram...") }
        return p["totali"].d > 0 ? t("Backup in corso: {a} di {b}.", v) : t("Preparazione del backup...")
    }
    var cal: Calendar { var c = Calendar(identifier: .gregorian); c.locale = m.local; return c }
    func dia(_ d: Int) -> String { cal.shortWeekdaySymbols[d] }
    func diaLongo(_ d: Int) -> String { cal.weekdaySymbols[d] }
}

struct Dia: View {
    let curto: String, longo: String, d: Int; @Binding var giorni: Set<Int>
    var body: some View {
        let on = giorni.contains(d)
        Button { if on { giorni.remove(d) } else { giorni.insert(d) } } label: {
            Text(curto).frame(minWidth: 30).padding(.horizontal, 6).padding(.vertical, 4)
                .background(on ? Color.accentColor : Color.secondary.opacity(0.18), in: RoundedRectangle(cornerRadius: 6)).foregroundStyle(on ? Color.white : Color.primary)
        }.buttonStyle(.plain).help(longo).accessibilityLabel(longo).accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Navega nos backups: data, pastas, busca, Quick Look e restauração.
struct Navegador: View {
    @EnvironmentObject var m: Modelo
    @Environment(\.dismiss) var fechar
    struct Item: Identifiable, Hashable { let id: String, nome: String, dir: Bool, tam: Double, data: Date }
    @State private var versoes: [J] = []; @State private var versao = ""
    @State private var pasta: String?; @State private var itens: [Item] = []; @State private var sel: Set<String> = []
    @State private var busca = ""; @State private var resultado: String?
    @State private var lendo = false; @State private var previa: URL?; @State private var vez = 0; @State private var chiedi = false
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Picker(t("Backup del"), selection: $versao) { ForEach(versoes.map { $0["id"].s }, id: \.self) { id in Text(rotulo(id)).tag(id) } }.frame(maxWidth: 380)
                Spacer()
                TextField(t("Cerca per nome"), text: $busca).textFieldStyle(.roundedBorder).frame(width: 220).onSubmit { Task { await procurar() } }
            }.padding(12)
            HStack(spacing: 4) {
                Button(t("Cartelle salvate")) { ir(nil) }
                if let r = resultado { Text("› " + r).foregroundStyle(.secondary) }
                else { ForEach(migalhas, id: \.1) { x in Text("›").foregroundStyle(.secondary); Button(x.0) { ir(x.1) } } }
                Spacer(); if lendo { ProgressView().controlSize(.small) }
            }.buttonStyle(.link).padding(.horizontal, 14).padding(.bottom, 8)
            Table(itens, selection: $sel) {
                TableColumn(t("Nome")) { x in Label(x.nome, systemImage: x.dir ? "folder.fill" : "doc").help(x.id) }
                TableColumn(t("Dimensione")) { x in Text(x.dir ? "—" : m.tam(x.tam)).monospacedDigit().foregroundStyle(.secondary) }.width(90)
                TableColumn(t("Data")) { x in Text(x.dir ? "" : m.quando(x.data)).foregroundStyle(.secondary) }.width(170)
            }
            .contextMenu(forSelectionType: String.self) { ids in
                if ids.count == 1, let x = itens.first(where: { $0.id == ids.first }), !x.dir { Button(t("Visualizzazione rapida")) { Task { await ver(x) } } }
                Button(t("Ripristina nella posizione originale")) { Task { await restaurar(ids, "originale") } }
                Button(t("Ripristina in un'altra cartella...")) { Task { await restaurar(ids, "scegli") } }
            } primaryAction: { ids in if let x = itens.first(where: { $0.id == ids.first }) { if x.dir { ir(x.id) } else { Task { await ver(x) } } } }
            .onKeyPress(.space) { if let x = itens.first(where: { $0.id == sel.first }), sel.count == 1, !x.dir { Task { await ver(x) }; return .handled }; return .ignored }
            .quickLookPreview($previa)
            HStack {
                Text(t("Doppio clic apre la cartella o mostra il file.")).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button(t("Chiudi")) { fechar() }.keyboardShortcut(.cancelAction)
                Button(t("Ripristina i selezionati...")) { chiedi = true }.buttonStyle(.borderedProminent).disabled(sel.isEmpty)
                    .confirmationDialog(t("Dove vuoi ripristinare gli elementi selezionati?"), isPresented: $chiedi) {
                        Button(t("Nella posizione originale")) { Task { await restaurar(sel, "originale") } }
                        Button(t("Scegli una cartella...")) { Task { await restaurar(sel, "scegli") } }
                    }
            }.padding(12)
        }
        .frame(minWidth: 820, minHeight: 540)
        .task { await carregar() }
        .onChange(of: versao) { _ in ir(nil) }
    }
    func rotulo(_ id: String) -> String { guard let v = versoes.first(where: { $0["id"].s == id }) else { return "" }; return m.quando(v["data"].data) + " · " + m.num(v["arquivos"].i) + " " + t("file") }
    var raizes: [String] { versoes.first { $0["id"].s == versao }?["pastas"].lista.map(\.s) ?? [] }
    var migalhas: [(String, String)] {
        guard let p = pasta, let r = raizes.first(where: { p == $0 || p.hasPrefix($0 + "/") }) else { return [] }
        var out = [((r as NSString).lastPathComponent, r)], c = r
        for x in p.dropFirst(r.count).split(separator: "/") { c += "/" + x; out.append((String(x), c)) }
        return out
    }
    func carregar() async {
        lendo = true; defer { lendo = false }
        guard let r = await m.fazer("bkVersoes") else { return }
        versoes = r.lista; versao = versoes.first?["id"].s ?? ""
        if versoes.isEmpty { resultado = t("Ancora nessun backup completo.") }
    }
    func ler(_ l: [J]) -> [Item] { l.map { Item(id: $0["caminho"].s, nome: $0["nome"].s, dir: $0["dir"].b, tam: $0["tam"].d, data: $0["data"].data) } }
    func ir(_ p: String?) {
        guard !versao.isEmpty else { return }
        pasta = p; sel = []; resultado = nil; vez += 1; let n = vez
        guard let p else { itens = raizes.map { Item(id: $0, nome: $0, dir: true, tam: 0, data: .distantPast) }; return }
        Task { lendo = true; let r = await m.fazer("bkListar", versao, p); if n == vez { lendo = false; itens = ler(r?.lista ?? []) } }
    }
    func procurar() async {
        guard !versao.isEmpty, !busca.isEmpty else { return ir(nil) }
        lendo = true; vez += 1; let n = vez; defer { if n == vez { lendo = false } }
        guard let r = await m.fazer("bkBuscar", versao, busca), n == vez else { return }
        sel = []; itens = ler(r["itens"].lista)
        resultado = r["total"].i > itens.count ? t("{a} risultati, mostrati {b}", ["a": m.num(r["total"].i), "b": itens.count]) : t("{a} risultati", ["a": r["total"].i])
    }
    func ver(_ x: Item) async {
        lendo = true; defer { lendo = false }
        if let r = await m.fazer("bkPrevia", versao, x.id, x.tam) { previa = URL(fileURLWithPath: r.s) }
    }
    func restaurar(_ ids: Set<String>, _ dove: String) async {
        var g: [String: [String]] = [:] // o restic restaura por pasta
        for c in ids { let u = c as NSString; g[u.deletingLastPathComponent, default: []].append(u.lastPathComponent) }
        if let r = await m.fazer("bkRestaurar", versao, g.map { [$0.key, $0.value] as [Any] }, dove), r.tem {
            m.avisar(t("Ripristino completato: {n} file in {p}.", ["n": m.num(r["arquivos"].i), "p": r["destino"].s])); NSWorkspace.shared.open(URL(fileURLWithPath: r["destino"].s))
        }
    }
}
