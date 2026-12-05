import AppKit
import Foundation

let icons = [
  (filename: "home", symbol: "house.fill"),
  (filename: "activity", symbol: "clock.fill"),
  (filename: "assistant", symbol: "sparkles"),
  (filename: "import", symbol: "tray.and.arrow.down.fill"),
  (filename: "accounts", symbol: "building.columns.fill"),
]

let outputDirectory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)

for icon in icons {
  guard let symbol = NSImage(systemSymbolName: icon.symbol, accessibilityDescription: nil),
        let configured = symbol.withSymbolConfiguration(
          NSImage.SymbolConfiguration(pointSize: 19, weight: .medium)
        ) else {
    fatalError("Missing SF Symbol: \(icon.symbol)")
  }

  for scale in 1...3 {
    let pixels = 24 * scale
    guard let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil,
      pixelsWide: pixels,
      pixelsHigh: pixels,
      bitsPerSample: 8,
      samplesPerPixel: 4,
      hasAlpha: true,
      isPlanar: false,
      colorSpaceName: .deviceRGB,
      bytesPerRow: 0,
      bitsPerPixel: 0
    ) else {
      fatalError("Could not create bitmap for \(icon.filename)")
    }

    bitmap.size = NSSize(width: 24, height: 24)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSColor.clear.setFill()
    NSRect(x: 0, y: 0, width: 24, height: 24).fill()
    configured.draw(
      in: NSRect(x: 2, y: 2, width: 20, height: 20),
      from: .zero,
      operation: .sourceOver,
      fraction: 1
    )
    NSGraphicsContext.restoreGraphicsState()

    guard let data = bitmap.representation(using: .png, properties: [:]) else {
      fatalError("Could not encode \(icon.filename)")
    }
    let suffix = scale == 1 ? "" : "@\(scale)x"
    try data.write(to: outputDirectory.appendingPathComponent("\(icon.filename)\(suffix).png"))
  }
}
