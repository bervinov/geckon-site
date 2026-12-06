// Draws the 1200x630 share card for the geckon site.
// Usage: swift tools/og.swift www/images/logo.png www/images/og.png
import AppKit

let args = CommandLine.arguments
let logo = NSImage(contentsOfFile: args[1])!
let W = 1200, H = 630

let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: W, pixelsHigh: H,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

func hex(_ v: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255,
            blue: CGFloat(v & 255) / 255, alpha: a)
}

hex(0x080808).setFill()
NSRect(x: 0, y: 0, width: W, height: H).fill()

logo.draw(in: NSRect(x: 110, y: 165, width: 300, height: 300 * logo.size.height / logo.size.width))

// y is the baseline, counted from the bottom of the card.
func text(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight, _ color: NSColor, _ x: CGFloat, _ y: CGFloat) {
    let font = NSFont.systemFont(ofSize: size, weight: weight)
    NSAttributedString(string: s, attributes: [.font: font, .foregroundColor: color])
        .draw(at: NSPoint(x: x, y: y + font.descender))
}

text("geckon", 104, .bold, hex(0xeeeeee), 476, 360)
text("A native code editor for macOS", 40, .regular, hex(0x9a9a9a), 482, 290)
text("with an AI assistant built in", 40, .regular, hex(0x9a9a9a), 482, 240)
text("ide.geckon.io", 30, .medium, hex(0x61afef), 484, 170)

NSGraphicsContext.restoreGraphicsState()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[2]))
