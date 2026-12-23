// Coisas do macOS: Keychain, notificações, abrir com a sessão.
import AppKit
import Security
import ServiceManagement
import UserNotifications

enum Chaveiro {
    private static func ler(_ servico: String) -> Data? {
        var r: CFTypeRef?
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: servico, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        return SecItemCopyMatching(q as CFDictionary, &r) == errSecSuccess ? r as? Data : nil
    }
    /// Chave (32 bytes, base64) que cifra o login e as senhas no arquivo de configuração.
    static func chave() throws -> String {
        if ProcessInfo.processInfo.environment["TDISK_DADOS"] != nil { return Data(repeating: 7, count: 32).base64EncodedString() } // testes
        if let d = ler("T-Disk"), let s = String(data: d, encoding: .utf8) { return s }
        var b = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, 32, &b) == errSecSuccess else { throw Falha(msg: "SecRandomCopyBytes") }
        let s = Data(b).base64EncodedString()
        let st = SecItemAdd([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "T-Disk", kSecAttrAccount as String: "chave", kSecAttrLabel as String: "T-Disk", kSecValueData as String: Data(s.utf8)] as CFDictionary, nil)
        guard st == errSecSuccess else { throw Falha(msg: "Keychain: " + (SecCopyErrorMessageString(st, nil) as String? ?? "\(st)")) }
        return s
    }
    /// Senha com que a versão Electron cifrava o login.
    static func antiga() -> String? {
        for n in ["T-Disk", "Xerife TeleDisco", "xerife-teledisco"] { if let d = ler("\(n) Safe Storage") { return String(data: d, encoding: .utf8) } }
        return nil
    }
}

enum Notificador {
    static func mostrar(_ s: String) {
        let c = UNUserNotificationCenter.current()
        c.requestAuthorization(options: [.alert]) { ok, _ in
            guard ok else { return }
            let n = UNMutableNotificationContent(); n.title = "T-Disk"; n.body = s
            c.add(UNNotificationRequest(identifier: UUID().uuidString, content: n, trigger: nil))
        }
    }
}

enum Inicio {
    static var ligado: Bool { SMAppService.mainApp.status == .enabled }
    static func mudar(_ sim: Bool) throws { if sim { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() } }
}
