import SwiftUI

enum Tela: String, CaseIterable, Identifiable {
    case unidade, backup, sync, cestino, opcoes, registro
    var id: String { rawValue }
    var simbolo: String { ["unidade": "externaldrive.badge.icloud", "backup": "clock.arrow.circlepath", "sync": "arrow.triangle.2.circlepath", "cestino": "trash", "opcoes": "gearshape", "registro": "doc.plaintext"][rawValue]! }
    @MainActor var nome: String { ["unidade": t("Unità"), "backup": "Backup", "sync": t("Sincronizza"), "cestino": t("Cestino"), "opcoes": t("Impostazioni"), "registro": t("Registro")][rawValue]! }
}

struct Raiz: View {
    @EnvironmentObject var m: Modelo
    @State private var tela: Tela? = .unidade
    var body: some View {
        Group {
            if let p = m.parou {
                ContentUnavailable(titulo: "T-Disk", texto: p, simbolo: "exclamationmark.triangle") { Button(t("Riprova")) { m.reiniciar() }.buttonStyle(.borderedProminent) }
            } else if !m.pronto { ProgressView() }
            else if !m.conectado { Login() }
            else {
                NavigationSplitView {
                    List(Tela.allCases, selection: $tela) { x in Label(x.nome, systemImage: x.simbolo).badge(x == .cestino ? m.e["cestino"]["file"].i : 0).tag(x) }
                        .navigationSplitViewColumnWidth(min: 170, ideal: 190, max: 240)
                        .safeAreaInset(edge: .bottom) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t("Connesso come")).foregroundStyle(.secondary)
                                Text(m.e["user"]["name"].s).fontWeight(.medium)
                                if m.e["semRede"].b { Label(t("Nessuna connessione"), systemImage: "wifi.slash").foregroundStyle(.orange) }
                            }.font(.caption).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        }
                } detail: {
                    switch tela ?? .unidade {
                    case .unidade: TelaUnidade()
                    case .backup: TelaBackup()
                    case .sync: TelaSync()
                    case .cestino: TelaCestino()
                    case .opcoes: TelaOpcoes()
                    case .registro: TelaRegistro()
                    }
                }.navigationTitle((tela ?? .unidade).nome)
            }
        }
        .environment(\.locale, m.local)
        .overlay(alignment: .bottom) {
            if let a = m.aviso {
                Label(a.texto, systemImage: a.erro ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                    .foregroundStyle(a.erro ? Color.red : Color.primary).textSelection(.enabled)
                    .padding(.horizontal, 16).padding(.vertical, 10).background(.regularMaterial, in: Capsule()).shadow(radius: 8, y: 2)
                    .padding(20).transition(.move(edge: .bottom).combined(with: .opacity)).onTapGesture { m.aviso = nil }
            }
        }
        .onAppear { if let x = ProcessInfo.processInfo.environment["TDISK_TELA"] { tela = Tela(rawValue: x) } }
    }
}

struct ContentUnavailable<A: View>: View {
    let titulo: String, texto: String, simbolo: String
    @ViewBuilder var acoes: () -> A
    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: simbolo).font(.system(size: 44)).foregroundStyle(.secondary)
            Text(titulo).font(.title2.bold()); Text(texto).foregroundStyle(.secondary).multilineTextAlignment(.center).textSelection(.enabled)
            acoes()
        }.padding(40).frame(maxWidth: 520).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Botão que fica travado enquanto o motor trabalha.
struct Acao: View {
    let titulo: String; var simbolo: String? = nil; var papel: ButtonRole? = nil; var destaque = false; let fazer: () async -> Void
    @State private var ocupado = false
    init(_ t: String, simbolo: String? = nil, papel: ButtonRole? = nil, destaque: Bool = false, fazer: @escaping () async -> Void) { titulo = t; self.simbolo = simbolo; self.papel = papel; self.destaque = destaque; self.fazer = fazer }
    var body: some View {
        let b = Button(role: papel) { ocupado = true; Task { await fazer(); ocupado = false } } label: { if let simbolo { Label(titulo, systemImage: simbolo) } else { Text(titulo) } }.disabled(ocupado)
        if destaque { b.buttonStyle(.borderedProminent) } else { b }
    }
}
/// Texto com **negrito** vindo dos dicionários.
struct Dica: View { let s: String; init(_ s: String) { self.s = s }; var body: some View { Text(.init(s)).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) } }

// ---------- login ----------
struct Login: View {
    @EnvironmentObject var m: Modelo
    @State private var porTelefone = false
    @State private var tel = ""; @State private var cod = ""; @State private var senha = ""
    var body: some View {
        let st = m.e["status"].s
        VStack(spacing: 18) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 72, height: 72)
            Text("T-Disk").font(.largeTitle.bold())
            switch st {
            case "reconectando":
                ProgressView()
                Dica(m.e["semRede"].b ? t("Niente internet o Telegram non ha risposto. Nuovo tentativo automatico... (l'accesso resta salvato)") : t("Uso l'accesso salvato. Non serve scansionare di nuovo."))
                Acao(t("Accedi con un altro account")) { await m.fazer("pararReconexao") }
            case "aguardando-codigo":
                Dica(t("Inserisci il codice arrivato nell'app di Telegram."))
                TextField(t("Codice"), text: $cod).frame(width: 160).onSubmit { Task { await m.fazer("entrar", cod) } }
                Acao(t("Accedi"), destaque: true) { await m.fazer("entrar", cod) }
            case "aguardando-senha":
                Dica(t("Il tuo account ha una password per la verifica in due passaggi. Inseriscila per completare."))
                SecureField(t("Password cloud di Telegram"), text: $senha).frame(width: 260).onSubmit { Task { await m.fazer("senha", senha) } }
                Acao(t("Conferma"), destaque: true) { await m.fazer("senha", senha); senha = "" }
            default:
                Picker("", selection: $porTelefone) { Text("QR Code").tag(false); Text(t("Telefono")).tag(true) }.pickerStyle(.segmented).labelsHidden().frame(width: 260)
                if porTelefone {
                    TextField("+39 333 1234567", text: $tel).frame(width: 260).onSubmit { Task { await m.fazer("enviarCodigo", tel) } }
                    Acao(t("Invia codice"), destaque: true) { await m.fazer("qrCancelar"); await m.fazer("enviarCodigo", tel) }
                } else {
                    ZStack {
                        RoundedRectangle(cornerRadius: 14).fill(.white).frame(width: 236, height: 236)
                        if let i = imagem(m.e["qr"]["dataUrl"].s) { Image(nsImage: i).interpolation(.none).resizable().frame(width: 216, height: 216) } else { ProgressView().colorScheme(.light) }
                    }
                    Dica(t("Sul telefono: Telegram > Impostazioni > Dispositivi > Collega dispositivo, poi inquadra il QR code."))
                }
            }
        }
        .textFieldStyle(.roundedBorder).multilineTextAlignment(.center).padding(40).frame(maxWidth: .infinity, maxHeight: .infinity)
        .task(id: "\(st)\(porTelefone)") { if st == "desconectado" && !porTelefone { try? await Task.sleep(for: .milliseconds(300)); await m.fazer("qrIniciar") } }
    }
    func imagem(_ u: String) -> NSImage? { u.split(separator: ",").last.flatMap { Data(base64Encoded: String($0)) }.flatMap { NSImage(data: $0) } }
}

// ---------- unidade ----------
struct TelaUnidade: View {
    @EnvironmentObject var m: Modelo
    var body: some View {
        let e = m.e, d = e["mounted"]
        Form {
            Section {
                HStack(spacing: 16) {
                    Image(systemName: m.montada ? "externaldrive.fill.badge.icloud" : "externaldrive.badge.icloud").font(.system(size: 44)).symbolRenderingMode(.hierarchical).foregroundStyle(m.montada ? Color.accentColor : Color.secondary)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("T-Disk").font(.title2.bold())
                        Text(m.montada ? t("Montata — aprila dal Finder come un disco normale") : t("Pronta per il montaggio")).foregroundStyle(.secondary)
                        Text(m.montada ? d["letter"].s : e["pontoMontagem"].s).font(.caption).foregroundStyle(.tertiary).textSelection(.enabled)
                    }
                    Spacer()
                    if m.montada {
                        Button(t("Apri nel Finder")) { m.abrirUnidade() }.buttonStyle(.borderedProminent)
                        Acao(t("Smonta")) { await m.fazer("desmontar") }
                    } else {
                        Acao(t("Cambia cartella...")) { await m.fazer("pontoMontagem") }
                        Acao(t("Monta unità"), destaque: true) { await m.fazer("montar") }
                    }
                }.padding(.vertical, 6)
            }
            let tr = e["trasferimenti"]
            Computer(c: tr["qui"], io: true)
            ForEach(Array(tr["altri"].lista.enumerated()), id: \.offset) { Computer(c: $1, io: false) }
            Section {
                LabeledContent(t("file").capitalized, value: m.num(e["stats"]["files"].i))
                LabeledContent(t("cartelle").capitalized, value: m.num(e["stats"]["dirs"].i))
                LabeledContent(t("su Telegram").prefix(1).uppercased() + t("su Telegram").dropFirst(), value: m.tam(e["stats"]["bytes"].d))
                if m.montada { LabeledContent(t("modalità").capitalized, value: d["mode"].s == "nfs" ? "NFS" : t("Completa")) }
            }
            if d["mode"].s == "nfs" {
                Section {
                    Dica(t("L'unità è in <b>modalità NFS</b>, già inclusa in macOS: funziona senza installare nulla, ma ogni copia passa prima da una cache sul disco del Mac. Per l'<b>invio diretto</b> (niente sul disco), installa <b>FUSE-T</b> (gratuito): T-Disk lo scarica, lo installa e rimonta l'unità da solo; macOS chiede la password del Mac."))
                    Acao(t("Installa FUSE-T")) { if let r = await m.fazer("instalarFuse") { m.avisar(r.s == "depois" ? t("FUSE-T installato! Verrà usato quando gli invii saranno finiti e l'unità verrà rimontata.") : t("FUSE-T installato! L'unità è stata rimontata con l'invio diretto.")) } }
                }
            }
            if e["nomeFinder"].tem && !e["nomeFinder"].b {
                Section {
                    Dica(t("Nella barra laterale del Finder l'unità compare come \"fuse-t\". Per vedere \"T-Disk\" macOS chiede una volta la password."))
                    Acao(t("Mostra come T-Disk")) { if let r = await m.fazer("nomeFinder"), r.s != "annullato" { m.avisar(r.s == "depois" ? t("Fatto: il nome cambia quando finiscono gli invii e rimonti l'unità.") : t("Fatto: ora nella barra laterale trovi T-Disk.")) } }
                }
            }
            Section(t("Simboli nel Finder")) {
                Label(t("Solo su Telegram: si scarica quando lo apri"), systemImage: "icloud").foregroundStyle(.primary, .blue)
                Label(t("Anche su questo computer"), systemImage: "checkmark.circle.fill").foregroundStyle(.primary, .green)
                Label(t("In caricamento"), systemImage: "arrow.up.circle.fill").foregroundStyle(.primary, .orange)
                Button(t("Attiva i simboli...")) { FinderExt.abrirAjustes() }
            }
        }.formStyle(.grouped)
    }
}
/// Cosa sta trasferendo un computer e cosa ha in coda.
struct Computer: View {
    @EnvironmentObject var m: Modelo; let c: J; let io: Bool
    var body: some View {
        Section {
            let corso = c["corso"].lista, coda = c["coda"].lista, n = c["codaN"].i
            if corso.isEmpty && n == 0 { Text(t("Nessun trasferimento in corso.")).foregroundStyle(.secondary) }
            ForEach(Array(corso.enumerated()), id: \.offset) { Trasferimento(a: $1) }
            if n > 0 {
                DisclosureGroup {
                    ForEach(Array(coda.enumerated()), id: \.offset) { _, x in HStack { Text(x["nome"].s).lineLimit(1).truncationMode(.middle); Spacer(); Text(m.tam(x["s"].d)).monospacedDigit().foregroundStyle(.secondary) } }
                    if n > coda.count { Text(t("e altri {n}", ["n": m.num(n - coda.count)])).foregroundStyle(.secondary) }
                } label: { Label(t("In coda: {n} file, {s}", ["n": m.num(n), "s": m.tam(c["codaByte"].d)]), systemImage: "clock") }
            }
        } header: { Label(io ? t("Questo computer: {n}", ["n": c["nome"].s]) : c["nome"].s, systemImage: io ? "desktopcomputer" : "network") }
    }
}
struct Trasferimento: View {
    @EnvironmentObject var m: Modelo; let a: J
    var body: some View {
        let sec = Date().timeIntervalSince(a["da"].data), vel = sec > 3 ? a["fatto"].d / sec : 0, resta = vel > 0 && a["totale"].d > 0 ? (a["totale"].d - a["fatto"].d) / vel : 0
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                let giu = a["tipo"].s == "baixando"
                Label(giu ? t("Download") : t("Caricamento"), systemImage: giu ? "arrow.down.circle.fill" : "arrow.up.circle.fill").foregroundStyle(giu ? Color.green : Color.accentColor).fontWeight(.medium)
                Text(a["nome"].s).lineLimit(1).truncationMode(.middle).help(a["nome"].s)
                Spacer(); Text(m.tam(a["fatto"].d) + (a["totale"].d > 0 ? " / " + m.tam(a["totale"].d) : "")).monospacedDigit().foregroundStyle(.secondary)
            }
            if a["totale"].d > 0 { ProgressView(value: min(1, a["fatto"].d / a["totale"].d)) } else { ProgressView().progressViewStyle(.linear) }
            if vel > 0 { Text(m.tam(vel) + "/s" + (resta > 60 ? " · " + m.durata(resta) : "")).font(.caption).monospacedDigit().foregroundStyle(.secondary) }
        }
    }
}

// ---------- sincronizar ----------
struct TelaSync: View {
    @EnvironmentObject var m: Modelo
    struct Conversa: Identifiable { let id: String; let bruto: [String: Any]; let j: J; var on: Bool }
    @State private var conversas: [Conversa]?
    @State private var filtro = ""
    @State private var auto = true; @State private var modo = "intervalo"; @State private var cada = 15; @State private var hora = Date()
    var body: some View {
        let s = m.e["sync"]
        Form {
            Section {
                Dica(t("Porta nell'unità i file che hai già su Telegram, organizzati in cartelle. Niente viene ricaricato né occupa spazio extra."))
                if s["rodando"].b { HStack { ProgressView().controlSize(.small); Text(s["progresso"].tem ? t("Sincronizzazione di \"{c}\"... {v} controllati, {n} nuovi", ["c": s["progresso"]["conversa"].s, "v": s["progresso"]["vistos"].i, "n": s["progresso"]["novos"].i]) : t("Sincronizzazione...")) } }
                else if s["ultimo"].tem { Text(t("Ultima sincronizzazione: {q} · {m} chat selezionate", ["q": m.quando(s["ultimo"].data), "m": s["marcadas"].i])) }
                Acao(t("Sincronizza ora"), destaque: true) { if await salvar() { await m.fazer("sincronizar", ok: t("Sincronizzazione... i file compariranno nella cartella Telegram dell'unità.")) } }.disabled(s["rodando"].b)
            }
            Section(t("Pianificazione")) {
                Toggle(t("Sincronizza automaticamente"), isOn: $auto)
                if auto {
                    Picker(t("Quando"), selection: $modo) { Text(t("A intervalli regolari")).tag("intervalo"); Text(t("Ogni giorno all'ora")).tag("horario") }
                    if modo == "intervalo" { Picker(t("Intervallo"), selection: $cada) { ForEach(opcoesIntervalo, id: \.0) { Text($0.1).tag($0.0) } } }
                    else { DatePicker(t("Ora"), selection: $hora, displayedComponents: .hourAndMinute) }
                }
                Acao(t("Salva pianificazione")) {
                    let c = Calendar.current.dateComponents([.hour, .minute], from: hora)
                    await m.fazer("salvarSync", ["conversas": [], "auto": auto, "modo": modo, "intervaloMin": cada, "horario": String(format: "%02d:%02d", c.hour ?? 3, c.minute ?? 0)], ok: t("Pianificazione salvata."))
                }
            }
            Section(t("Chat da sincronizzare")) {
                Dica(t("Scegli da dove prendere i file (finiscono nella cartella Telegram). I tuoi canali privati non compaiono qui perché sono già cartelle."))
                if let lista = conversas {
                    HStack {
                        TextField("", text: $filtro, prompt: Text(t("Cerca chat..."))).labelsHidden()
                        Button(t("Solo i miei")) { for i in lista.indices { conversas![i].on = lista[i].j["kind"].s == "salvas" || lista[i].j["criador"].b } }
                        Button(t("Deseleziona tutti")) { for i in lista.indices { conversas![i].on = false } }
                    }
                    ForEach(lista.indices.filter { filtro.isEmpty || lista[$0].j["title"].s.localizedCaseInsensitiveContains(filtro) }, id: \.self) { i in
                        Toggle(isOn: Binding(get: { conversas?[i].on ?? false }, set: { conversas?[i].on = $0 })) {
                            HStack { Text(lista[i].j["title"].s); Spacer(); Text(rotulo(lista[i].j)).font(.caption).foregroundStyle(.secondary) }
                        }.toggleStyle(.checkbox)
                    }
                    Acao(t("Salva selezione")) { if await salvar() { m.avisar(t("Selezione salvata.")) } }
                } else { HStack { ProgressView().controlSize(.small); Text(t("Caricamento delle tue chat...")) } }
            }
            Section(t("Cartelle = canali privati")) {
                Dica(t("Se elimini una cartella va nel cestino con i suoi file: dopo 30 giorni, o quando lo svuoti, si elimina anche il canale su Telegram."))
                ForEach(Array(s["pastas"].lista.enumerated()), id: \.offset) { _, p in
                    HStack {
                        Label(String(p["path"].s.dropFirst()), systemImage: "folder"); Spacer()
                        Text(t("{n} file · sincronizzata", ["n": p["arquivos"].i])).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Section(t("Altri computer")) {
                Acao(t("Cerca modifiche ora")) { if let r = await m.fazer("buscarMudancas") { m.avisar(r.b ? t("Modifiche dell'altro computer applicate.") : t("È già tutto aggiornato.")) } }
            }
        }.formStyle(.grouped)
        .task {
            auto = s["auto"].b; modo = s["modo"].s; cada = s["intervaloMin"].i
            let p = s["horario"].s.split(separator: ":").compactMap { Int($0) }
            if p.count == 2 { hora = Calendar.current.date(bySettingHour: p[0], minute: p[1], second: 0, of: Date()) ?? hora }
            if let r = await m.fazer("conversas") { conversas = r.lista.map { Conversa(id: $0["key"].s, bruto: $0.v as? [String: Any] ?? [:], j: $0, on: $0["on"].b) } }
        }
    }
    var opcoesIntervalo: [(Int, String)] {
        var l = [(5, t("5 minuti")), (15, t("15 minuti")), (30, t("30 minuti")), (60, t("1 ora")), (120, t("2 ore")), (360, t("6 ore")), (720, t("12 ore")), (1440, t("1 volta al giorno"))]
        if !l.contains(where: { $0.0 == cada }) { l.append((cada, t("{n} minuti", ["n": cada]))) }
        return l
    }
    func rotulo(_ c: J) -> String { [["canal": t("Canale"), "grupo": t("Gruppo")][c["kind"].s], c["kind"].s != "salvas" && c["criador"].b ? t("tuo") : nil, c["jaSincronizada"].b ? t("sincronizzata") : nil].compactMap { $0 }.joined(separator: " · ") }
    func salvar() async -> Bool {
        guard let l = conversas else { return true }
        return await m.fazer("salvarSync", ["conversas": l.map { c in var o: [String: Any] = ["on": c.on]; for k in ["key", "title", "kind", "ref"] { o[k] = c.bruto[k] }; return o }]) != nil
    }
}

struct TelaRegistro: View {
    @EnvironmentObject var m: Modelo
    var body: some View {
        ScrollViewReader { r in
            ScrollView {
                Text(m.e["log"].lista.map(\.s).joined(separator: "\n")).font(.system(size: 11, design: .monospaced)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(16)
                Color.clear.frame(height: 1).id("fim")
            }.onAppear { r.scrollTo("fim") }
        }.toolbar { Button(t("Apri cartella dei dati"), systemImage: "folder") { NSWorkspace.shared.open(URL(fileURLWithPath: m.e["dataDir"].s)) } }
    }
}
