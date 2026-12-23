import SwiftUI

enum Tela: String, CaseIterable, Identifiable {
    case unidade, backup, sync, opcoes, registro
    var id: String { rawValue }
    var simbolo: String { ["unidade": "externaldrive.badge.icloud", "backup": "clock.arrow.circlepath", "sync": "arrow.triangle.2.circlepath", "opcoes": "gearshape", "registro": "doc.plaintext"][rawValue]! }
    @MainActor var nome: String { ["unidade": t("Unidade"), "backup": "Backup", "sync": t("Sincronizar"), "opcoes": t("Opções"), "registro": t("Registro")][rawValue]! }
}

struct Raiz: View {
    @EnvironmentObject var m: Modelo
    @State private var tela: Tela? = .unidade
    var body: some View {
        Group {
            if let p = m.parou {
                ContentUnavailable(titulo: "T-Disk", texto: p, simbolo: "exclamationmark.triangle") { Button(t("Tentar de novo")) { m.reiniciar() }.buttonStyle(.borderedProminent) }
            } else if !m.pronto { ProgressView() }
            else if !m.conectado { Login() }
            else {
                NavigationSplitView {
                    List(Tela.allCases, selection: $tela) { Label($0.nome, systemImage: $0.simbolo).tag($0) }
                        .navigationSplitViewColumnWidth(min: 170, ideal: 190, max: 240)
                        .safeAreaInset(edge: .bottom) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t("Conectado como")).foregroundStyle(.secondary)
                                Text(m.e["user"]["name"].s).fontWeight(.medium)
                                if m.e["semRede"].b { Label(t("Sem internet"), systemImage: "wifi.slash").foregroundStyle(.orange) }
                            }.font(.caption).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        }
                } detail: {
                    switch tela ?? .unidade {
                    case .unidade: TelaUnidade()
                    case .backup: TelaBackup()
                    case .sync: TelaSync()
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
                Dica(m.e["semRede"].b ? t("Sem internet ou o Telegram não respondeu. Tentando de novo sozinho... (o login continua salvo)") : t("Usando o login salvo. Não precisa escanear de novo."))
                Acao(t("Entrar com outra conta")) { await m.fazer("pararReconexao") }
            case "aguardando-codigo":
                Dica(t("Digite o código que chegou no app do Telegram."))
                TextField(t("Código"), text: $cod).frame(width: 160).onSubmit { Task { await m.fazer("entrar", cod) } }
                Acao(t("Entrar"), destaque: true) { await m.fazer("entrar", cod) }
            case "aguardando-senha":
                Dica(t("Sua conta tem senha de duas etapas. Digite-a para concluir."))
                SecureField(t("Senha da nuvem do Telegram"), text: $senha).frame(width: 260).onSubmit { Task { await m.fazer("senha", senha) } }
                Acao(t("Confirmar"), destaque: true) { await m.fazer("senha", senha); senha = "" }
            default:
                Picker("", selection: $porTelefone) { Text("QR Code").tag(false); Text(t("Telefone")).tag(true) }.pickerStyle(.segmented).labelsHidden().frame(width: 260)
                if porTelefone {
                    TextField("+39 333 1234567", text: $tel).frame(width: 260).onSubmit { Task { await m.fazer("enviarCodigo", tel) } }
                    Acao(t("Enviar código"), destaque: true) { await m.fazer("qrCancelar"); await m.fazer("enviarCodigo", tel) }
                } else {
                    ZStack {
                        RoundedRectangle(cornerRadius: 14).fill(.white).frame(width: 236, height: 236)
                        if let i = imagem(m.e["qr"]["dataUrl"].s) { Image(nsImage: i).interpolation(.none).resizable().frame(width: 216, height: 216) } else { ProgressView().colorScheme(.light) }
                    }
                    Dica(t("No celular: Telegram > Configurações > Dispositivos > Conectar dispositivo, e leia o QR Code."))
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
                        Text(m.montada ? t("Montado — abra pelo Finder como um disco comum") : t("Pronto para montar")).foregroundStyle(.secondary)
                        Text(m.montada ? d["letter"].s : e["pontoMontagem"].s).font(.caption).foregroundStyle(.tertiary).textSelection(.enabled)
                    }
                    Spacer()
                    if m.montada {
                        Button(t("Abrir no Finder")) { m.abrirUnidade() }.buttonStyle(.borderedProminent)
                        Acao(t("Desmontar")) { await m.fazer("desmontar") }
                    } else {
                        Acao(t("Trocar pasta...")) { await m.fazer("pontoMontagem") }
                        Acao(t("Montar unidade"), destaque: true) { await m.fazer("montar") }
                    }
                }.padding(.vertical, 6)
            }
            Section {
                LabeledContent(t("arquivos").capitalized, value: m.num(e["stats"]["files"].i))
                LabeledContent(t("pastas").capitalized, value: m.num(e["stats"]["dirs"].i))
                LabeledContent(t("no Telegram").prefix(1).uppercased() + t("no Telegram").dropFirst(), value: m.tam(e["stats"]["bytes"].d))
                if m.montada { LabeledContent(t("modo").capitalized, value: d["mode"].s == "nfs" ? "NFS" : t("Completo")) }
            }
            if d["mode"].s == "nfs" {
                Section {
                    Dica(t("A unidade está no <b>modo NFS</b>, que já vem no macOS: funciona sem instalar nada, mas cada cópia passa antes por um cache no disco do Mac. Para o <b>envio direto</b> (nada no disco), instale o <b>FUSE-T</b> (grátis): o T-Disk baixa, instala e monta de novo sozinho; o macOS pede a senha do Mac."))
                    Acao(t("Instalar FUSE-T")) { if let r = await m.fazer("instalarFuse") { m.avisar(r.s == "depois" ? t("FUSE-T instalado! Ele vale quando os envios terminarem e a unidade for montada de novo.") : t("FUSE-T instalado! A unidade foi montada de novo com o envio direto.")) } }
                }
            }
            Section(t("Símbolos no Finder")) {
                Label(t("Só no Telegram: baixa quando você abre"), systemImage: "icloud").foregroundStyle(.primary, .blue)
                Label(t("Também neste computador"), systemImage: "checkmark.circle.fill").foregroundStyle(.primary, .green)
                Label(t("Sendo enviado"), systemImage: "arrow.up.circle.fill").foregroundStyle(.primary, .orange)
                Button(t("Ativar os símbolos...")) { FinderExt.abrirAjustes() }
            }
            Section(t("Transferências")) {
                let a = e["activity"].lista
                if a.isEmpty { Text(t("Nenhuma transferência agora.")).foregroundStyle(.secondary) }
                ForEach(Array(a.enumerated()), id: \.offset) { Transferencia(a: $1) }
            }
        }.formStyle(.grouped)
    }
}
struct Transferencia: View {
    @EnvironmentObject var m: Modelo; let a: J
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack { Label(a["name"].s, systemImage: a["type"].s == "baixando" ? "arrow.down.circle" : "arrow.up.circle").lineLimit(1).truncationMode(.middle); Spacer(); Text(m.tam(a["done"].d) + (a["total"].d > 0 ? " / " + m.tam(a["total"].d) : "")).monospacedDigit().foregroundStyle(.secondary) }
            if a["total"].d > 0 { ProgressView(value: min(1, a["done"].d / a["total"].d)) } else { ProgressView().progressViewStyle(.linear) }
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
                Dica(t("Traz para a unidade os arquivos que você já tem no Telegram, organizados em pastas. Nada é reenviado nem ocupa espaço extra."))
                if s["rodando"].b { HStack { ProgressView().controlSize(.small); Text(s["progresso"].tem ? t("Sincronizando \"{c}\"... {v} verificados, {n} novos", ["c": s["progresso"]["conversa"].s, "v": s["progresso"]["vistos"].i, "n": s["progresso"]["novos"].i]) : t("Sincronizando...")) } }
                else if s["ultimo"].tem { Text(t("Última sincronização: {q} · {m} conversa(s) marcada(s)", ["q": m.quando(s["ultimo"].data), "m": s["marcadas"].i])) }
                Acao(t("Sincronizar agora"), destaque: true) { if await salvar() { await m.fazer("sincronizar", ok: t("Sincronizando... os arquivos vão aparecendo na pasta Telegram da unidade.")) } }.disabled(s["rodando"].b)
            }
            Section(t("Agenda")) {
                Toggle(t("Sincronizar sozinho"), isOn: $auto)
                if auto {
                    Picker(t("Quando"), selection: $modo) { Text(t("A cada intervalo")).tag("intervalo"); Text(t("Todo dia no horário")).tag("horario") }
                    if modo == "intervalo" { Picker(t("Intervalo"), selection: $cada) { ForEach(opcoesIntervalo, id: \.0) { Text($0.1).tag($0.0) } } }
                    else { DatePicker(t("Horário"), selection: $hora, displayedComponents: .hourAndMinute) }
                }
                Acao(t("Salvar agenda")) {
                    let c = Calendar.current.dateComponents([.hour, .minute], from: hora)
                    await m.fazer("salvarSync", ["conversas": [], "auto": auto, "modo": modo, "intervaloMin": cada, "horario": String(format: "%02d:%02d", c.hour ?? 3, c.minute ?? 0)], ok: t("Agenda salva."))
                }
            }
            Section(t("Conversas para sincronizar")) {
                Dica(t("Marque de onde trazer os arquivos (vão para a pasta Telegram). Seus canais privados não aparecem aqui porque já viram pastas."))
                if let lista = conversas {
                    HStack {
                        TextField("", text: $filtro, prompt: Text(t("Procurar conversa..."))).labelsHidden()
                        Button(t("Só os meus")) { for i in lista.indices { conversas![i].on = lista[i].j["kind"].s == "salvas" || lista[i].j["criador"].b } }
                        Button(t("Desmarcar todos")) { for i in lista.indices { conversas![i].on = false } }
                    }
                    ForEach(lista.indices.filter { filtro.isEmpty || lista[$0].j["title"].s.localizedCaseInsensitiveContains(filtro) }, id: \.self) { i in
                        Toggle(isOn: Binding(get: { conversas?[i].on ?? false }, set: { conversas?[i].on = $0 })) {
                            HStack { Text(lista[i].j["title"].s); Spacer(); Text(rotulo(lista[i].j)).font(.caption).foregroundStyle(.secondary) }
                        }.toggleStyle(.checkbox)
                    }
                    Acao(t("Salvar escolha")) { if await salvar() { m.avisar(t("Escolha salva.")) } }
                } else { HStack { ProgressView().controlSize(.small); Text(t("Carregando suas conversas...")) } }
            }
            Section(t("Pastas = canais privados")) {
                Dica(t("Apagar a pasta inteira só tira ela da unidade: o canal continua no Telegram, com tudo, e você traz de volta aqui."))
                ForEach(Array(s["pastas"].lista.enumerated()), id: \.offset) { _, p in
                    HStack {
                        Label(String(p["path"].s.dropFirst()), systemImage: "folder"); Spacer()
                        Text(p["apagado"].b ? t("canal apagado no Telegram") : p["off"].b ? t("fora da unidade") : t("{n} arquivo(s) · sincronizada", ["n": p["arquivos"].i])).font(.caption).foregroundStyle(.secondary)
                        if p["off"].b && !p["apagado"].b { Acao(t("Trazer de volta")) { await m.fazer("reativarPasta", p["chave"].s, ok: t("Pasta de volta na unidade. Os arquivos vão aparecendo.")) } }
                    }
                }
            }
            Section(t("Outros computadores")) {
                Acao(t("Buscar mudanças agora")) { if let r = await m.fazer("buscarMudancas") { m.avisar(r.b ? t("Mudanças do outro computador aplicadas.") : t("Já está tudo igual.")) } }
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
        var l = [(5, t("5 minutos")), (15, t("15 minutos")), (30, t("30 minutos")), (60, t("1 hora")), (120, t("2 horas")), (360, t("6 horas")), (720, t("12 horas")), (1440, t("1 vez por dia"))]
        if !l.contains(where: { $0.0 == cada }) { l.append((cada, t("{n} minutos", ["n": cada]))) }
        return l
    }
    func rotulo(_ c: J) -> String { [["canal": t("Canal"), "grupo": t("Grupo")][c["kind"].s], c["kind"].s != "salvas" && c["criador"].b ? t("seu") : nil, c["jaSincronizada"].b ? t("sincronizada") : nil].compactMap { $0 }.joined(separator: " · ") }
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
        }.toolbar { Button(t("Abrir pasta de dados"), systemImage: "folder") { NSWorkspace.shared.open(URL(fileURLWithPath: m.e["dataDir"].s)) } }
    }
}
