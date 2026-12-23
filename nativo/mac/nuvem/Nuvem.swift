// Extensão do Finder: símbolo em cada arquivo da unidade (na nuvem, também neste Mac, sendo enviado).
// O motor grava a situação em nuvem.json; a extensão só lê esse arquivo.
import Cocoa
import FinderSync

final class Nuvem: FIFinderSync {
    private let arq = String(cString: getpwuid(getuid()).pointee.pw_dir) + "/Library/Application Support/Xerife TeleDisco/dados/nuvem.json"
    private var ponto = "", locais = Set<String>(), enviando = Set<String>(), vistos = Set<URL>(), mudou = Date.distantPast
    override init() {
        super.init()
        let c = FIFinderSyncController.default()
        for (id, simbolo, cor) in [("nuvem", "icloud", NSColor.systemBlue), ("local", "checkmark.circle.fill", NSColor.systemGreen), ("enviando", "arrow.up.circle.fill", NSColor.systemOrange)] {
            let cfg = NSImage.SymbolConfiguration(pointSize: 64, weight: .bold).applying(.init(paletteColors: id == "nuvem" ? [cor] : [.white, cor]))
            if let i = NSImage(systemSymbolName: simbolo, accessibilityDescription: id)?.withSymbolConfiguration(cfg) { c.setBadgeImage(i, label: id, forBadgeIdentifier: id) }
        }
        ler()
        Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.ler() }
    }
    private func ler() {
        guard let m = try? FileManager.default.attributesOfItem(atPath: arq)[.modificationDate] as? Date, m != mudou, let d = FileManager.default.contents(atPath: arq), let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return }
        mudou = m
        let p = j["ponto"] as? String ?? ""
        locais = Set(j["locais"] as? [String] ?? []); enviando = Set(j["enviando"] as? [String] ?? [])
        if p != ponto { ponto = p; vistos = []; FIFinderSyncController.default().directoryURLs = p.isEmpty ? [] : [URL(fileURLWithPath: p)] }
        for u in vistos { marcar(u) } // atualiza o que está na tela
    }
    private func marcar(_ u: URL) {
        guard !ponto.isEmpty, u.path.hasPrefix(ponto + "/") else { return }
        let r = String(u.path.dropFirst(ponto.count + 1)).precomposedStringWithCanonicalMapping
        FIFinderSyncController.default().setBadgeIdentifier(enviando.contains(r) ? "enviando" : locais.contains(r) ? "local" : "nuvem", for: u)
    }
    override func requestBadgeIdentifier(for url: URL) { if vistos.count > 5000 { vistos = [] }; vistos.insert(url); marcar(url) }
    override func endObservingDirectory(at url: URL) { vistos = vistos.filter { $0.deletingLastPathComponent() != url } }
}
