import SwiftUI

/// Cestino: ciò che è stato eliminato dall'unità, per 30 giorni.
struct TelaCestino: View {
    @EnvironmentObject var m: Modelo
    struct Voce: Identifiable, Hashable { let id: String, nome: String, p: String, dir: Bool, n: Int, tam: Double, eliminato: Date, scade: Date; var file: String; var attesa: Bool }
    @State private var dir = "/"; @State private var voci: [Voce] = []; @State private var sel: Set<String> = []
    @State private var svuota = false; @State private var elimina = false; @State private var lavora = false
    var body: some View {
        let c = m.e["cestino"]
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                Button(t("Cestino")) { ir("/") }
                ForEach(briciole, id: \.1) { x in Text("›").foregroundStyle(.secondary); Button(x.0) { ir(x.1) } }
                Spacer(); if lavora { ProgressView().controlSize(.small) }
                Text(t("{n} file · {s}", ["n": m.num(c["file"].i), "s": m.tam(c["byte"].d)])).foregroundStyle(.secondary)
            }.buttonStyle(.link).padding(.horizontal, 16).padding(.vertical, 10)
            if voci.isEmpty && dir != "/" { ContentUnavailable(titulo: t("Cartella vuota."), texto: t("Qui non ci sono file da recuperare."), simbolo: "folder") { Button(t("Torna al cestino")) { ir("/") } } }
            else if voci.isEmpty { ContentUnavailable(titulo: t("Il cestino è vuoto"), texto: t("Ciò che elimini dall'unità resta qui per 30 giorni, poi viene cancellato anche da Telegram."), simbolo: "trash") { EmptyView() } }
            else {
                Table(voci, selection: $sel) {
                    TableColumn(t("Nome")) { x in Label(x.nome, systemImage: x.dir ? "folder.fill" : "doc").help(x.p) }
                    TableColumn(t("Dimensione")) { x in Text(x.dir ? t("{n} file · {s}", ["n": x.n, "s": m.tam(x.tam)]) : m.tam(x.tam)).monospacedDigit().foregroundStyle(.secondary) }.width(140)
                    TableColumn(t("Eliminato")) { x in Text(m.quando(x.eliminato)).foregroundStyle(.secondary) }.width(150)
                    TableColumn(t("Rimane")) { x in Text(x.attesa ? t("in eliminazione") : giorni(x.scade)).foregroundStyle(.secondary) }.width(110)
                }
                .contextMenu(forSelectionType: String.self) { ids in Button(t("Ripristina")) { Task { await ripristina(ids) } }; Button(t("Elimina i selezionati..."), role: .destructive) { sel = ids; elimina = true } }
                primaryAction: { ids in if let x = voci.first(where: { $0.id == ids.first }), x.dir { ir(x.p) } }
            }
            HStack {
                Button(t("Svuota tutto..."), role: .destructive) { svuota = true }.disabled(c["file"].i + c["cartelle"].i == 0)
                Spacer()
                Button(t("Elimina i selezionati..."), role: .destructive) { elimina = true }.disabled(sel.isEmpty)
                Acao(t("Ripristina"), destaque: true) { await ripristina(sel) }.disabled(sel.isEmpty)
            }.padding(12)
        }
        .task { await ler() }
        .onChange(of: "\(c["file"].i)-\(c["cartelle"].i)") { _ in Task { await ler() } }
        .confirmationDialog(t("Svuotare il cestino? {n} file e le cartelle eliminate vengono cancellati per sempre, anche da Telegram.", ["n": m.num(c["file"].i)]), isPresented: $svuota) { Button(t("Svuota il cestino"), role: .destructive) { Task { await fa { esito(await m.fazer("cestinoSvuota")) } } } }
        .confirmationDialog(t("Eliminare per sempre gli elementi selezionati, anche da Telegram?"), isPresented: $elimina) { Button(t("Elimina per sempre"), role: .destructive) { Task { let x = scelte(sel); await fa { esito(await m.fazer("cestinoElimina", x)) } } } }
    }
    var briciole: [(String, String)] { var c = "", o: [(String, String)] = []; for x in dir.split(separator: "/") { c += "/" + x; o.append((String(x), c)) }; return o }
    func giorni(_ d: Date) -> String { let g = max(0, Int(ceil(d.timeIntervalSinceNow / 86400))); return g == 1 ? t("1 giorno") : t("{n} giorni", ["n": g]) }
    func ir(_ p: String) { dir = p; sel = []; Task { await ler() } }
    func ler() async {
        guard let r = await m.fazer("cestinoLista", dir) else { return }
        voci = r.lista.map { Voce(id: $0["dir"].b ? "d" + $0["p"].s : $0["id"].s, nome: $0["nome"].s, p: $0["p"].s, dir: $0["dir"].b, n: $0["n"].i, tam: $0["tam"].d, eliminato: $0["eliminato"].data, scade: $0["scade"].data, file: $0["id"].s, attesa: $0["inEliminazione"].b) }
        sel = sel.filter { s in voci.contains { $0.id == s } }
    }
    func scelte(_ ids: Set<String>) -> [[String: String]] { voci.filter { ids.contains($0.id) }.map { $0.dir ? ["p": $0.p] : ["id": $0.file] } }
    func ripristina(_ ids: Set<String>) async { let x = scelte(ids); await fa { if let r = await m.fazer("cestinoRipristina", x) { m.avisar(t("Ripristinati {n} file nell'unità.", ["n": r.i])) } } }
    /// Telegram può rimandare l'eliminazione dei canali: lo dice, e T-Disk riprova da solo.
    func esito(_ r: J?) { guard let r else { return }; m.avisar(r["attesa"].i > 0 ? t("Telegram chiede di aspettare circa {m} minuti per eliminare i canali: T-Disk riproverà da solo.", ["m": r["attesa"].i]) : t("Eliminato per sempre.")) }
    func fa(_ f: () async -> Void) async { lavora = true; await f(); await ler(); lavora = false }
}
