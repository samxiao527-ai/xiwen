import Foundation
import PDFKit
import AppKit

let arguments = CommandLine.arguments
if arguments.count < 4 {
    FileHandle.standardError.write(Data("Usage: swift scripts/render-pages.swift <input.pdf> <output-dir> <comma-separated-pages>\n".utf8))
    exit(2)
}
let input = arguments[1]
let outputDirectory = arguments[2]
let pageNumbers = arguments[3].split(separator: ",").compactMap { Int($0) }
guard let document = PDFDocument(url: URL(fileURLWithPath: input)) else { exit(1) }
try FileManager.default.createDirectory(at: URL(fileURLWithPath: outputDirectory), withIntermediateDirectories: true)

for pageNumber in pageNumbers {
    autoreleasepool {
        guard let page = document.page(at: pageNumber - 1) else { return }
        let bounds = page.bounds(for: .mediaBox)
        let scale: CGFloat = 2.0
        let width = Int(bounds.width * scale)
        let height = Int(bounds.height * scale)
        guard let representation = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: representation)
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        let context = NSGraphicsContext.current!.cgContext
        context.scaleBy(x: scale, y: scale)
        page.draw(with: .mediaBox, to: context)
        NSGraphicsContext.restoreGraphicsState()
        guard let data = representation.representation(using: .png, properties: [:]) else { return }
        try? data.write(to: URL(fileURLWithPath: outputDirectory).appendingPathComponent("page-\(pageNumber).png"))
    }
}
print("Rendered \(pageNumbers.count) pages")
