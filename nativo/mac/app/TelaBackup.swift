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
            Section(t("Backup deste computador")) {
                Dica(t("O T-Disk salva no Telegram as pastas que você escolher, já cifradas. Depois do primeiro backup só vai o que mudou, e dá para recuperar versões anteriores."))
                TextField(t("Nome deste computador"), text: $nome)
                SecureField(t("Senha do backup"), text: $a); SecureField(t("Repita a senha"), text: $b)
                Label { Dica(t("<b>Guarde esta senha fora deste computador.</b> Se ele quebrar, é ela que abre o backup; sem ela ninguém consegue recuperar os arquivos. Já tinha um backup? Use o mesmo nome e a mesma senha.")) } icon: { Image(systemName: "key.fill").foregroundStyle(.orange) }
                Acao(t("Continuar"), destaque: true) {
                    if a != b { return m.avisar(t("As senhas não são iguais."), erro: true) }
                    if let r = await m.fazer("bkSenha", a, nome) { m.avisar(r["existia"].b ? t("Backup existente encontrado.") : t("Agora escolha as pastas.")) }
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
                LabeledContent(t("Último backup"), value: b["ultimoBom"].tem ? m.quando(b["ultimoBom"].data) : t("Nenhum backup completo ainda."))
                if u["ok"].b { Dica(t("{a} arquivos, {b} no total; {c} novos na última vez.", ["a": m.num(u["arquivos"].i), "b": m.tam(u["total"].d), "c": m.tam(u["novos"].d)])) }
                if u["interrotto"].b && !b["emCurso"].tem { Dica(t("O último foi interrompido: o próximo continua do que já foi enviado.")) }
                if u.tem && !u["ok"].b && !u["interrotto"].b && !b["emCurso"].tem { Label(t("O último backup falhou ({d})", ["d": m.quando(u["fim"].data)]) + "\n" + u["mensagem"].s, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red).textSelection(.enabled) }
                LabeledContent(t("Próximo backup"), value: b["proximo"].tem ? m.quando(b["proximo"].data) : t("O backup automático está desligado."))
                if u["ok"].b && u["nNaoLidos"].i > 0 {
                    DisclosureGroup(t("{n} itens não puderam ser lidos e ficaram fora", ["n": u["nNaoLidos"].i])) {
                        Text(u["naoLidos"].lista.map(\.s).joined(separator: "\n")).font(.caption).textSelection(.enabled)
                        Dica(t("Se forem pastas inteiras, dê ao T-Disk o \"Acesso total ao disco\" em Ajustes do Sistema > Privacidade e Segurança e abra o app de novo."))
                        Button(t("Abrir os Ajustes")) { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")!) }
                    }
                }
                HStack {
                    if b["emCurso"].tem { Button(t("Parar"), role: .destructive) { confirmar = true } }
                    else { Acao(t("Fazer backup agora"), destaque: true) { await m.fazer("bkFazer") }.disabled(b["pastas"].lista.isEmpty) }
                    Button(t("Procurar e recuperar arquivos..."), systemImage: "magnifyingglass") { navegar = true }
                }
            }
            Section(t("Pastas")) {
                ForEach(b["pastas"].lista.map(\.s), id: \.self) { x in HStack { Label(x, systemImage: "folder").lineLimit(1).truncationMode(.middle); Spacer(); Acao(t("Tirar")) { await m.fazer("bkTirar", x) }.buttonStyle(.link) } }
                if b["pastas"].lista.isEmpty { Text(t("Nenhuma pasta escolhida.")).foregroundStyle(.secondary) }
                HStack {
                    Acao(t("Adicionar pasta...")) { await m.fazer("bkAdicionar") }
                    Acao(t("Adicionar Mesa, Documentos e Imagens")) { await m.fazer("bkAdicionar", ["Desktop", "Documents", "Pictures"].map { NSHomeDirectory() + "/" + $0 }) }
                }
            }
            Section(t("Programação")) {
                Toggle(t("Backup automático nos dias marcados"), isOn: $attivo)
                LabeledContent(t("Dias")) { HStack(spacing: 4) { ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { Dia(curto: dia($0), longo: diaLongo($0), d: $0, giorni: $giorni) } })).toggleStyle(.button).help(diaLongo(d)).accessibilityLabel(diaLongo(d)) } } }
                Picker(t("Hora"), selection: $ora) { ForEach(0..<24) { Text(String(format: "%02d:00", $0)).tag($0) } }
                Stepper(value: $g, in: 1...365) { LabeledContent(t("Dias guardados"), value: "\(g)") }
                Stepper(value: $s, in: 0...520) { LabeledContent(t("Semanas guardadas"), value: "\(s)") }
                Stepper(value: $me, in: 0...120) { LabeledContent(t("Meses guardados"), value: "\(me)") }
                Toggle(t("Baixar e salvar também os arquivos que estão só na nuvem (iCloud, OneDrive)"), isOn: $nuvola)
                Dica(t("Se nessa hora o computador estiver desligado ou dormindo, o backup começa quando o T-Disk voltar a rodar."))
                Acao(t("Salvar")) { await m.fazer("bkConfigurar", ["attivo": attivo, "giorni": Array(giorni), "ora": ora, "tieni": [g, s, me], "nuvola": nuvola], ok: t("Programação salva.")) }
            }
        }.formStyle(.grouped)
        .onAppear { attivo = b["attivo"].b; giorni = Set(b["giorni"].lista.map(\.i)); ora = b["ora"].i; let x = b["tieni"].lista.map(\.i); if x.count == 3 { g = x[0]; s = x[1]; me = x[2] }; nuvola = b["nuvola"].b; if ProcessInfo.processInfo.environment["TDISK_NAVEGAR"] != nil { navegar = true } }
        .sheet(isPresented: $navegar) { Navegador().environmentObject(m) }
        .confirmationDialog(t("Parar? O que já foi enviado não se perde."), isPresented: $confirmar) { Button(t("Parar"), role: .destructive) { Task { await m.fazer("bkParar") } } }
    }
    func fase(_ b: J, _ p: J) -> String {
        let v: [String: Any] = ["a": m.tam(p["fatti"].d), "b": m.tam(p["totali"].d)]
        if b["emCurso"].s == "ripristino" { return p["totali"].d > 0 ? t("Restaurando: {a} de {b}.", v) : t("Preparando a restauração...") }
        if b["fase"].s == "limpeza" { return t("Apagando as versões antigas...") }
        if b["fase"].s == "conferencia" { return t("Conferindo o backup no Telegram...") }
        return p["totali"].d > 0 ? t("Backup em andamento: {a} de {b}.", v) : t("Preparando o backup...")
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
    @State private var lendo = false; @State private var previa: URL?; @State private var vez = 0
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Picker(t("Backup de"), selection: $versao) { ForEach(versoes.map { $0["id"].s }, id: \.self) { id in Text(rotulo(id)).tag(id) } }.frame(maxWidth: 380)
                Spacer()
                TextField(t("Procurar pelo nome"), text: $busca).textFieldStyle(.roundedBorder).frame(width: 220).onSubmit { Task { await procurar() } }
            }.padding(12)
            HStack(spacing: 4) {
                Button(t("Pastas salvas")) { ir(nil) }
                if let r = resultado { Text("› " + r).foregroundStyle(.secondary) }
                else { ForEach(migalhas, id: \.1) { x in Text("›").foregroundStyle(.secondary); Button(x.0) { ir(x.1) } } }
                Spacer(); if lendo { ProgressView().controlSize(.small) }
            }.buttonStyle(.link).padding(.horizontal, 14).padding(.bottom, 8)
            Table(itens, selection: $sel) {
                TableColumn(t("Nome")) { x in Label(x.nome, systemImage: x.dir ? "folder.fill" : "doc").help(x.id) }
                TableColumn(t("Tamanho")) { x in Text(x.dir ? "—" : m.tam(x.tam)).monospacedDigit().foregroundStyle(.secondary) }.width(90)
                TableColumn(t("Data")) { x in Text(x.dir ? "" : m.quando(x.data)).foregroundStyle(.secondary) }.width(170)
            }
            .contextMenu(forSelectionType: String.self) { ids in
                if ids.count == 1, let x = itens.first(where: { $0.id == ids.first }), !x.dir { Button(t("Visualização rápida")) { Task { await ver(x) } } }
                Button(t("Restaurar...")) { Task { await restaurar(ids) } }
            } primaryAction: { ids in if let x = itens.first(where: { $0.id == ids.first }) { if x.dir { ir(x.id) } else { Task { await ver(x) } } } }
            .onKeyPress(.space) { if let x = itens.first(where: { $0.id == sel.first }), sel.count == 1, !x.dir { Task { await ver(x) }; return .handled }; return .ignored }
            .quickLookPreview($previa)
            HStack {
                Text(t("Duplo clique abre a pasta ou mostra o arquivo. O que já existe na pasta de destino não é sobrescrito.")).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button(t("Fechar")) { fechar() }.keyboardShortcut(.cancelAction)
                Acao(t("Restaurar os marcados..."), destaque: true) { await restaurar(sel) }.disabled(sel.isEmpty)
            }.padding(12)
        }
        .frame(minWidth: 820, minHeight: 540)
        .task { await carregar() }
        .onChange(of: versao) { _ in ir(nil) }
    }
    func rotulo(_ id: String) -> String { guard let v = versoes.first(where: { $0["id"].s == id }) else { return "" }; return m.quando(v["data"].data) + " · " + m.num(v["arquivos"].i) + " " + t("arquivos") }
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
        if versoes.isEmpty { resultado = t("Nenhum backup completo ainda.") }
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
        resultado = r["total"].i > itens.count ? t("{a} resultados, mostrando {b}", ["a": m.num(r["total"].i), "b": itens.count]) : t("{a} resultados", ["a": r["total"].i])
    }
    func ver(_ x: Item) async {
        lendo = true; defer { lendo = false }
        if let r = await m.fazer("bkPrevia", versao, x.id, x.tam) { previa = URL(fileURLWithPath: r.s) }
    }
    func restaurar(_ ids: Set<String>) async {
        var g: [String: [String]] = [:] // o restic restaura por pasta
        for c in ids { let u = c as NSString; g[u.deletingLastPathComponent, default: []].append(u.lastPathComponent) }
        if let r = await m.fazer("bkRestaurar", versao, g.map { [$0.key, $0.value] as [Any] }), r.tem {
            m.avisar(t("Restauração pronta: {n} arquivos em {p}.", ["n": m.num(r["arquivos"].i), "p": r["destino"].s])); NSWorkspace.shared.open(URL(fileURLWithPath: r["destino"].s))
        }
    }
}
