// Conversa com o motor (nativo/nucleo.js) por linhas JSON e guarda o estado mostrado nas telas.
import AppKit
import SwiftUI

/// Valor JSON lido de forma tolerante: o que falta vira vazio, zero ou falso.
struct J {
    let v: Any?
    init(_ v: Any?) { self.v = v is NSNull ? nil : v }
    subscript(_ k: String) -> J { J((v as? [String: Any])?[k]) }
    subscript(_ i: Int) -> J { let l = v as? [Any]; return J(l.flatMap { i < $0.count ? $0[i] : nil }) }
    var s: String { v as? String ?? (v as? NSNumber)?.stringValue ?? "" }
    var i: Int { (v as? NSNumber)?.intValue ?? 0 }
    var d: Double { (v as? NSNumber)?.doubleValue ?? 0 }
    var b: Bool { (v as? NSNumber)?.boolValue ?? false }
    var lista: [J] { (v as? [Any] ?? []).map(J.init) }
    var tem: Bool { v != nil }
    var data: Date { Date(timeIntervalSince1970: d / 1000) }
}

struct Falha: LocalizedError { let msg: String; var errorDescription: String? { msg } }
struct Aviso: Identifiable, Equatable { let id = UUID(); let texto: String; let erro: Bool }

@MainActor final class Modelo: ObservableObject {
    static let eu = Modelo()
    @Published var e = J(nil)
    @Published var textos: [String: String] = [:]
    @Published var idioma = "it"
    @Published var aviso: Aviso?
    @Published var pronto = false
    @Published var parou: String?

    private var proc: Process?
    private var entrada: FileHandle?
    private var resto = Data()
    private var n = 0
    private var esperas: [Int: CheckedContinuation<J, Error>] = [:]
    private(set) var fechando = false

    static let dados = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Xerife TeleDisco/dados").path
    var recursos: String { Bundle.main.resourcePath! }

    func iniciar() {
        guard proc == nil else { return }
        let p = Process(), pin = Pipe(), pout = Pipe()
        p.executableURL = URL(fileURLWithPath: recursos + "/motor/node")
        p.arguments = [ProcessInfo.processInfo.environment["TDISK_MOTOR"] ?? recursos + "/motor/nativo/nucleo.js"]
        p.standardInput = pin; p.standardOutput = pout; p.standardError = FileHandle.nullDevice
        entrada = pin.fileHandleForWriting
        pout.fileHandleForReading.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            Task { @MainActor in Modelo.eu.receber(d) }
        }
        p.terminationHandler = { p in Task { @MainActor in Modelo.eu.saiu(p.terminationStatus) } }
        signal(SIGPIPE, SIG_IGN)
        do { try p.run() } catch { parou = error.localizedDescription; return }
        proc = p
        Task {
            do {
                var op: [String: Any] = ["dados": ProcessInfo.processInfo.environment["TDISK_DADOS"] ?? Self.dados, "vendor": recursos + "/vendor", "chave": try Chaveiro.chave(), "idioma": Locale.preferredLanguages.first ?? "it"]
                if ProcessInfo.processInfo.environment["TDISK_DADOS"] != nil { op["dev"] = true }
                var r = try await chamar("inicio", op)
                if r["precisaChaveAntiga"].b { // login da versão com Electron: o macOS pede a senha uma vez
                    if let k = Chaveiro.antiga() { op["chaveAntiga"] = k } else { op["semChaveAntiga"] = true }
                    r = try await chamar("inicio", op)
                }
                e = try await chamar("estado"); pronto = true
            } catch { parou = error.localizedDescription }
        }
    }

    private func saiu(_ c: Int32) {
        proc = nil
        for (_, k) in esperas { k.resume(throwing: Falha(msg: "\(c)")) }
        esperas = [:]
        if fechando { NSApp.reply(toApplicationShouldTerminate: true) } else { pronto = false; parou = t("Il motore di T-Disk si è fermato (codice {c}).", ["c": c]) }
    }
    func reiniciar() { parou = nil; iniciar() }

    func fechar() -> Bool { // false = já não há motor para esperar
        fechando = true
        guard proc != nil else { return false }
        escrever(["id": 0, "m": "fechar", "a": []])
        return true
    }

    private func escrever(_ o: [String: Any]) {
        guard var d = try? JSONSerialization.data(withJSONObject: o) else { return }
        d.append(10)
        try? entrada?.write(contentsOf: d)
    }

    @discardableResult func chamar(_ m: String, _ a: Any...) async throws -> J {
        guard proc != nil else { throw Falha(msg: t("Il motore di T-Disk non è in funzione.")) }
        n += 1; let id = n
        return try await withCheckedThrowingContinuation { k in esperas[id] = k; escrever(["id": id, "m": m, "a": a]) }
    }
    /// Chama e mostra o erro, se houver. Devolve nil quando falhou.
    @discardableResult func fazer(_ m: String, _ a: Any..., ok: String? = nil) async -> J? {
        do {
            guard proc != nil else { throw Falha(msg: t("Il motore di T-Disk non è in funzione.")) }
            n += 1; let id = n
            let r: J = try await withCheckedThrowingContinuation { k in esperas[id] = k; escrever(["id": id, "m": m, "a": a]) }
            if let ok { avisar(ok) }
            return r
        } catch { avisar(error.localizedDescription, erro: true); return nil }
    }
    func avisar(_ s: String, erro: Bool = false) {
        let a = Aviso(texto: s, erro: erro); withAnimation { aviso = a }
        Task { try? await Task.sleep(for: .seconds(erro ? 7 : 3.5)); if aviso == a { withAnimation { aviso = nil } } }
    }

    private func receber(_ d: Data) {
        resto.append(d)
        while let i = resto.firstIndex(of: 10) {
            let linha = resto[resto.startIndex..<i]; resto = Data(resto[resto.index(after: i)...])
            guard let o = try? JSONSerialization.jsonObject(with: linha) as? [String: Any] else { continue }
            let j = J(o)
            if let id = o["id"] as? Int { esperas.removeValue(forKey: id)?.resume(with: j["ok"].b ? .success(j["data"]) : .failure(Falha(msg: j["error"].s))) }
            else if o["pede"] != nil { responder(j) }
            else {
                switch j["ev"].s {
                case "estado": e = j["data"]
                case "idioma": idioma = j["data"]["idioma"].s; textos = (o["data"] as? [String: Any])?["textos"] as? [String: String] ?? [:]
                case "erro": avisar(j["data"].s, erro: true)
                case "notificacao": Notificador.mostrar(j["data"].s)
                default: break
                }
            }
        }
    }

    private func responder(_ j: J) {
        let o = j["a"][0]
        if j["pede"].tem, j["m"].s == "conflitto" {
            let a = NSAlert(); a.messageText = t("{n} elementi esistono già nella destinazione", ["n": o["n"].i])
            a.informativeText = o["nomi"].lista.map(\.s).joined(separator: "\n") + (o["n"].i > 5 ? "\n…" : "")
            a.addButton(withTitle: t("Mantieni entrambi")); a.addButton(withTitle: t("Sostituisci")).hasDestructiveAction = true; a.addButton(withTitle: t("Annulla"))
            NSApp.activate(ignoringOtherApps: true)
            let r = a.runModal()
            escrever(["resposta": j["pede"].i, "data": r == .alertFirstButtonReturn ? "entrambi" as Any : r == .alertSecondButtonReturn ? "sostituisci" as Any : NSNull()]); return
        }
        let p = NSOpenPanel()
        p.canChooseDirectories = true; p.canChooseFiles = false
        p.allowsMultipleSelection = o["varias"].b; p.canCreateDirectories = o["criar"].b
        p.message = o["mensagem"].tem ? o["mensagem"].s : o["titulo"].s
        if o["botao"].tem { p.prompt = o["botao"].s }
        if o["inicio"].tem { p.directoryURL = URL(fileURLWithPath: o["inicio"].s) }
        NSApp.activate(ignoringOtherApps: true)
        p.begin { r in self.escrever(["resposta": j["pede"].i, "data": r == .OK ? p.urls.map(\.path) : []]) }
    }

    // ---------- textos: la chiave è la frase in italiano, come nel resto del progetto ----------
    func t(_ k: String, _ v: [String: Any] = [:]) -> String {
        var s = textos[k] ?? k
        for (a, b) in v { s = s.replacingOccurrences(of: "{\(a)}", with: "\(b)") }
        return s.replacingOccurrences(of: "<b>", with: "**").replacingOccurrences(of: "</b>", with: "**")
    }
    var local: Locale { Locale(identifier: ["it": "it_IT", "en": "en_US"][idioma] ?? "it_IT") }
    func quando(_ d: Date) -> String { d.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: local)) }
    func tam(_ b: Double) -> String {
        if b < 1 { return "0 B" }
        let u = ["B", "KB", "MB", "GB", "TB", "PB"], i = min(Int(log(b) / log(1024)), 5)
        return (b / pow(1024, Double(i))).formatted(.number.precision(.fractionLength(i == 0 ? 0 : 1)).locale(local)) + " " + u[i]
    }
    func durata(_ s: Double) -> String { let x = Int(s / 60); return x < 60 ? t("{m} min rimanenti", ["m": x]) : t("{h} h {m} min rimanenti", ["h": x / 60, "m": x % 60]) }
    func num(_ n: Int) -> String { n.formatted(.number.locale(local)) }

    var conectado: Bool { ["conectado", "montado"].contains(e["status"].s) }
    var montada: Bool { e["mounted"].tem }
    func abrirUnidade() { if montada { NSWorkspace.shared.open(URL(fileURLWithPath: e["mounted"]["letter"].s)) } }
}

@MainActor func t(_ k: String, _ v: [String: Any] = [:]) -> String { Modelo.eu.t(k, v) }
