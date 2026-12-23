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
            Section(t("Geral")) {
                Picker("Idioma · Lingua · Language", selection: $idioma) { Text(t("Automático (idioma do sistema)")).tag("auto"); ForEach(o["idiomas"].lista.map { ($0[0].s, $0[1].s) }, id: \.0) { Text($0.1).tag($0.0) } }
                    .onChange(of: idioma) { v in if o.tem && v != o["idioma"].s { Task { await m.fazer("salvarOpcoes", ["idioma": v]); await ler() } } }
                HStack { TextField(t("Nome deste computador no Telegram (Configurações › Dispositivos)"), text: $nome, prompt: Text("T-Disk")); Acao(t("Salvar")) { await m.fazer("salvarOpcoes", ["dispositivo": nome], ok: t("Nome do dispositivo salvo.")) } }
                Toggle(t("Montar a unidade automaticamente ao abrir"), isOn: $montarAuto).onChange(of: montarAuto) { v in if o.tem && v != o["autoMount"].b { Task { await m.fazer("salvarOpcoes", ["autoMount": v]); await ler() } } }
                Toggle(t("Abrir ao iniciar a sessão no Mac (na barra de menus)"), isOn: $inicio).onChange(of: inicio) { v in guard v != Inicio.ligado else { return }; do { try Inicio.mudar(v) } catch { m.avisar(error.localizedDescription, erro: true); inicio = Inicio.ligado } }
            }
            Section(t("Como a cópia vai para o Telegram")) {
                Picker("", selection: $modo) { Text(t("Envio direto (recomendado)")).tag("direto"); Text(t("Com cache no disco")).tag("cache") }.pickerStyle(.radioGroup).labelsHidden()
                if modo == "cache" { Dica(t("A cópia termina rápido e o envio continua em segundo plano. Também deixa editar arquivos direto na unidade (Word, Excel). Ocupa espaço na pasta do cache.")); Stepper(value: $cache, in: 1...500) { LabeledContent(t("Tamanho máximo do cache de envio (GB)"), value: "\(cache)") } }
                Picker(t("Cache de carregamento (ícones e miniaturas)"), selection: $previas) { Text(t("Desligado (não guarda nada)")).tag(0); ForEach([256, 512, 1024, 2048, 5120, 10240], id: \.self) { Text(m.tam(Double($0) * 1_048_576)).tag($0) } }
                LabeledContent(t("Pasta do cache")) { VStack(alignment: .trailing) { Text(m.e["pastaCache"].s).font(.caption).textSelection(.enabled); HStack { Acao(t("Escolher outra pasta...")) { if let r = await m.fazer("escolherPastaCache"), r.tem { await salvar(["pastaCache": r.s]) } }; Acao(t("Usar a pasta padrão")) { await salvar(["pastaCache": ""]) } } } }
                HStack { Acao(t("Salvar"), destaque: true) { await salvar([:]) }; Acao(t("Limpar cache de carregamento")) { await m.fazer("limparPrevias", ok: t("Cache de carregamento limpo.")) } }
            }
            Cifra()
            Atualizacoes()
            Section(t("Conta e dados")) {
                HStack { Acao(t("Salvar índice no Telegram agora")) { await m.fazer("salvarIndice", ok: t("Índice salvo no canal.")) }; Button(t("Abrir pasta de dados")) { NSWorkspace.shared.open(URL(fileURLWithPath: m.e["dataDir"].s)) }; Spacer(); Button(t("Sair da conta"), role: .destructive) { sair = true } }
            }
        }.formStyle(.grouped).task { await ler() }
        .confirmationDialog(t("Sair da conta? A unidade será desmontada. Os arquivos continuam no canal do Telegram."), isPresented: $sair) { Button(t("Sair da conta"), role: .destructive) { Task { await m.fazer("sair") } } }
    }
    func ler() async {
        guard let r = await m.fazer("opcoes") else { return }
        o = r; idioma = r["idioma"].s; nome = r["dispositivo"].s; montarAuto = r["autoMount"].b; modo = r["modoEnvio"].s; cache = r["cacheSizeGB"].i; previas = r["cachePreviasMB"].i
    }
    func salvar(_ x: [String: Any]) async {
        let r = await m.fazer("salvarOpcoes", ["modoEnvio": modo, "cacheSizeGB": cache, "cachePreviasMB": previas].merging(x) { $1 })
        if let r { m.avisar(r.s == "feito" ? t("Opções salvas. A unidade foi remontada com o novo modo.") : r.s == "depois" ? t("Opções salvas. O novo modo vale quando os envios terminarem e a unidade for montada de novo.") : t("Opções salvas.")) }
        await ler()
    }
}

struct Cifra: View {
    @EnvironmentObject var m: Modelo
    @State private var a = ""; @State private var b = ""; @State private var atual = ""; @State private var confirmar = false
    var body: some View {
        let c = m.e["cifra"]
        Section(t("Criptografia dos arquivos (opcional)")) {
            Dica(!c["existe"].b ? t("Desligada.") : c["precisaSenha"].b ? t("Esta conta tem arquivos cifrados. Digite a senha para abri-los neste computador.") : c["ligado"].b ? t("🔒 Ligada: os próximos arquivos enviados vão cifrados.") : t("Desligada para os próximos envios (os arquivos já cifrados continuam abrindo)."))
            if !c["existe"].b {
                Dica(t("Se você esquecer essa senha, os arquivos cifrados não podem ser recuperados por ninguém. E eles não abrem pelo app do Telegram no celular, só pelo T-Disk. Os arquivos que já estão na unidade não mudam: vale para os próximos envios."))
                SecureField(t("Crie uma senha (mínimo 6 caracteres)"), text: $a); SecureField(t("Repita a senha"), text: $b)
                Button(t("Ligar criptografia")) { if a != b { m.avisar(t("As duas senhas não são iguais."), erro: true) } else { confirmar = true } }.disabled(a.count < 6)
                    .confirmationDialog(t("Anote essa senha em um lugar seguro. Se esquecer, ninguém consegue abrir os arquivos cifrados. Ligar a criptografia?"), isPresented: $confirmar) { Button(t("Ligar criptografia")) { Task { await m.fazer("cifraLigar", a, ok: t("Criptografia ligada.")); limpar() } } }
            } else if c["precisaSenha"].b {
                SecureField(t("Senha de criptografia"), text: $a)
                Acao(t("Desbloquear neste computador"), destaque: true) { await m.fazer("cifraDesbloquear", a, ok: t("Senha aceita: os arquivos cifrados já abrem aqui.")); limpar() }.disabled(a.isEmpty)
            } else {
                Toggle(t("Cifrar os próximos arquivos enviados"), isOn: Binding(get: { c["ligado"].b }, set: { v in Task { if v { await m.fazer("cifraLigar", "") } else { await m.fazer("cifraDesligar") } } }))
                DisclosureGroup(t("Trocar a senha")) {
                    SecureField(t("Senha atual"), text: $atual); SecureField(t("Nova senha"), text: $a); SecureField(t("Repita a nova"), text: $b)
                    Acao(t("Trocar senha")) { if a != b { return m.avisar(t("As duas senhas novas não são iguais."), erro: true) }; if await m.fazer("cifraTrocar", atual, a, ok: t("Senha trocada.")) != nil { limpar() } }.disabled(a.count < 6)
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
        Section(t("Atualizações")) {
            LabeledContent(t("Versão instalada: {v}", ["v": a["versao"].s]), value: n.tem ? t("Versão {v} disponível", ["v": n["versao"].s]) : a["ultima"].tem ? t("Você está com a versão mais nova (verificado em {q}).", ["q": m.quando(a["ultima"].data)]) : "")
            if a["erro"].tem { Text(a["erro"].s).foregroundStyle(.red) }
            Toggle(t("Procurar atualizações sozinho (ao abrir e a cada 6 horas)"), isOn: $auto).onChange(of: auto) { v in if lido { Task { await m.fazer("salvarOpcoes", ["atualizarAuto": v]) } } }
            if a["baixando"].tem { ProgressView(value: min(1, max(0, a["baixando"]["feito"].d / max(1, a["baixando"]["total"].d)))) }
            HStack {
                Acao(t("Procurar agora")) { await m.fazer("atualizacaoVerificar") }
                if n["arquivo"].tem { Acao(t("Baixar e instalar"), destaque: true) { if let r = await m.fazer("atualizacaoBaixar") { NSWorkspace.shared.open(URL(fileURLWithPath: r.s)); m.avisar(t("Arraste o T-Disk para Aplicativos e abra de novo.")) } } }
                Acao(t("Ver versões no GitHub")) { if let r = await m.fazer("atualizacaoPagina"), let u = URL(string: r.s) { NSWorkspace.shared.open(u) } }
            }
        }.task { if let r = await m.fazer("opcoes") { auto = r["atualizarAuto"].b; try? await Task.sleep(for: .milliseconds(100)); lido = true } }
    }
}
