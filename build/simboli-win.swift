// Disegna le icone sovrapposte di Esplora file: swift build/simboli-win.swift (scrive nativo/win/simboli/*.ico)
// Ogni icona è grande quanto quella del file, con il simbolo nell'angolo in basso a sinistra come vuole Windows.
import AppKit
func disegna(_ tipo: String, _ n: Int) -> [UInt8] {
    var px = [UInt8](repeating: 0, count: n * n * 4)
    let c = CGContext(data: &px, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let lato = CGFloat(n) * (n <= 16 ? 0.62 : n <= 48 ? 0.5 : 0.36)
    c.translateBy(x: CGFloat(n) * 0.01, y: CGFloat(n) * 0.01); c.scaleBy(x: lato / 100, y: lato / 100)
    let bianco = CGColor(red: 1, green: 1, blue: 1, alpha: 1)
    func cerchio(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGRect { CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r) }
    if tipo == "nuvola" {
        func nuvola(_ g: CGFloat) { // g = quanto è più larga: serve per il bordo bianco
            c.addPath(CGPath(roundedRect: CGRect(x: 6 - g, y: 16 - g, width: 88 + 2 * g, height: 38 + 2 * g), cornerWidth: 19 + g, cornerHeight: 19 + g, transform: nil)); c.fillPath()
            c.fillEllipse(in: cerchio(36, 50, 21 + g)); c.fillEllipse(in: cerchio(62, 56, 25 + g))
        }
        c.setFillColor(bianco); nuvola(6)
        c.setFillColor(CGColor(red: 0.05, green: 0.47, blue: 0.95, alpha: 1)); nuvola(n <= 16 ? 0 : -1)
    } else {
        c.setFillColor(bianco); c.fillEllipse(in: cerchio(50, 50, 50))
        c.setFillColor(tipo == "qui" ? CGColor(red: 0.13, green: 0.62, blue: 0.29, alpha: 1) : CGColor(red: 0.93, green: 0.49, blue: 0.05, alpha: 1)); c.fillEllipse(in: cerchio(50, 50, 44))
        c.setStrokeColor(bianco); c.setLineWidth(11); c.setLineCap(.round); c.setLineJoin(.round)
        if tipo == "qui" { c.move(to: CGPoint(x: 28, y: 50)); c.addLine(to: CGPoint(x: 44, y: 34)); c.addLine(to: CGPoint(x: 72, y: 64)) }
        else { c.move(to: CGPoint(x: 50, y: 26)); c.addLine(to: CGPoint(x: 50, y: 73)); c.move(to: CGPoint(x: 30, y: 54)); c.addLine(to: CGPoint(x: 50, y: 74)); c.addLine(to: CGPoint(x: 70, y: 54)) }
        c.strokePath()
    }
    return px
}
func le(_ v: Int, _ n: Int) -> [UInt8] { (0..<n).map { UInt8((v >> (8 * $0)) & 255) } }
func bmp(_ px: [UInt8], _ n: Int) -> [UInt8] {
    var o = le(40, 4) + le(n, 4) + le(2 * n, 4) + le(1, 2) + le(32, 2) + le(0, 24)
    for y in (0..<n).reversed() { for x in 0..<n { let i = (y * n + x) * 4, a = Int(px[i + 3]); func p(_ k: Int) -> UInt8 { a == 0 ? 0 : UInt8(min(255, Int(px[i + k]) * 255 / a)) }; o += [p(2), p(1), p(0), UInt8(a)] } }
    let riga = ((n + 31) / 32) * 4
    for y in (0..<n).reversed() { var r = [UInt8](repeating: 0, count: riga); for x in 0..<n where px[(y * n + x) * 4 + 3] == 0 { r[x / 8] |= UInt8(128 >> (x % 8)) }; o += r }
    return o
}
func png(_ px: [UInt8], _ n: Int) -> [UInt8] {
    let i = CGImage(width: n, height: n, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: n * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: CGDataProvider(data: Data(px) as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
    return [UInt8](NSBitmapImageRep(cgImage: i).representation(using: .png, properties: [:])!)
}
for tipo in ["nuvola", "qui", "invio"] {
    let dim = [16, 20, 24, 32, 40, 48, 64, 96, 256]
    let img = dim.map { n -> [UInt8] in let p = disegna(tipo, n); return n == 256 ? png(p, n) : bmp(p, n) }
    var o = le(0, 2) + le(1, 2) + le(dim.count, 2), pos = 6 + 16 * dim.count
    for (n, d) in zip(dim, img) { o += [UInt8(n & 255), UInt8(n & 255), 0, 0] + le(1, 2) + le(32, 2) + le(d.count, 4) + le(pos, 4); pos += d.count }
    for d in img { o += d }
    try! Data(o).write(to: URL(fileURLWithPath: "nativo/win/simboli/\(tipo).ico"))
    if CommandLine.arguments.count > 1 { try! Data(png(disegna(tipo, 256), 256)).write(to: URL(fileURLWithPath: "\(CommandLine.arguments[1])/\(tipo).png")) }
}
