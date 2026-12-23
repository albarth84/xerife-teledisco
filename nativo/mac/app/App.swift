import SwiftUI

@main struct TDisk: App {
    @NSApplicationDelegateAdaptor(Delegado.self) var delegado
    @StateObject var m = Modelo.eu
    var body: some Scene {
        Window("T-Disk", id: "principal") { Raiz().environmentObject(m).frame(minWidth: 760, minHeight: 520) }
            .defaultSize(width: 980, height: 680)
            .commands {
                CommandGroup(replacing: .newItem) {}
                CommandGroup(after: .appInfo) { Button(t("Cerca aggiornamenti")) { Task { await m.fazer("atualizacaoVerificar") } } }
            }
        MenuBarExtra { MenuBarra().environmentObject(m) } label: { Image(systemName: m.montada ? "externaldrive.fill.badge.icloud" : "externaldrive.badge.icloud") }
    }
}

struct MenuBarra: View {
    @EnvironmentObject var m: Modelo
    @Environment(\.openWindow) var abrir
    var body: some View {
        Button(t("Apri T-Disk")) { abrir(id: "principal"); NSApp.activate(ignoringOtherApps: true) }
        Divider()
        if m.montada {
            Button(t("Apri l'unità nel Finder")) { m.abrirUnidade() }
            Button(t("Smonta")) { Task { await m.fazer("desmontar") } }
        } else { Button(t("Monta unità")) { Task { await m.fazer("montar") } }.disabled(!m.conectado) }
        ForEach(Array(m.e["trasferimenti"]["qui"]["corso"].lista.prefix(3).enumerated()), id: \.offset) { _, a in Text("\(a["tipo"].s == "baixando" ? "↓" : "↑") \(a["nome"].s)") }
        Divider()
        Button(t("Esci")) { NSApp.terminate(nil) }.keyboardShortcut("q")
    }
}

final class Delegado: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ n: Notification) {
        // uma cópia só: duas montariam a mesma unidade
        if let id = Bundle.main.bundleIdentifier, let outra = NSRunningApplication.runningApplications(withBundleIdentifier: id).first(where: { $0 != .current }), ProcessInfo.processInfo.environment["TDISK_DADOS"] == nil { outra.activate(); exit(0) }
        Modelo.eu.iniciar()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        Task { @MainActor in
            let m = Modelo.eu
            if m.pronto, let r = try? await m.chamar("ocupado"), r.b {
                let a = NSAlert(); a.messageText = t("Invio in corso")
                a.informativeText = t("Ci sono file in invio a Telegram. Se esci, queste copie vengono interrotte e il Finder avviserà che non sono terminate: basterà copiarle di nuovo.")
                a.addButton(withTitle: t("Aspetta")); a.addButton(withTitle: t("Esci comunque"))
                if a.runModal() == .alertFirstButtonReturn { app.reply(toApplicationShouldTerminate: false); return }
            }
            if !m.fechar() { app.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }
}
