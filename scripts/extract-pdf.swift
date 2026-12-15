import Foundation
import PDFKit
import Vision
import AppKit

func writeError(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

let arguments = CommandLine.arguments
if arguments.count < 3 {
    writeError("Usage: swift scripts/extract-pdf.swift <input.pdf> <output.json> [start-page] [end-page]")
    exit(2)
}

let input = arguments[1]
let output = arguments[2]
guard let document = PDFDocument(url: URL(fileURLWithPath: input)) else {
    writeError("Cannot open PDF: \(input)")
    exit(1)
}
let start = arguments.count > 3 ? Int(arguments[3]) ?? 1 : 1
let end = arguments.count > 4 ? Int(arguments[4]) ?? document.pageCount : document.pageCount
var pages: [[String: Any]] = []

for pageNumber in start...end {
    autoreleasepool {
        guard let page = document.page(at: pageNumber - 1) else { return }
        let bounds = page.bounds(for: .mediaBox)
        let scale: CGFloat = 2.0
        let width = Int(bounds.width * scale)
        let height = Int(bounds.height * scale)
        guard let representation = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: width,
            pixelsHigh: height,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else { return }

        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: representation)
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        let context = NSGraphicsContext.current!.cgContext
        context.scaleBy(x: scale, y: scale)
        page.draw(with: .mediaBox, to: context)
        NSGraphicsContext.restoreGraphicsState()

        guard let image = representation.cgImage else { return }
        let request = VNRecognizeTextRequest()
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true

        do {
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
            let observations = request.results ?? []
            let lines = observations.compactMap { $0.topCandidates(1).first?.string }
            let confidence = observations.isEmpty ? 0 : observations.map { Double($0.confidence) }.reduce(0, +) / Double(observations.count)
            pages.append([
                "page": pageNumber,
                "text": lines.joined(separator: "\n"),
                "confidence": confidence
            ])
            writeError("OCR page \(pageNumber)/\(end), lines \(lines.count), confidence \(String(format: "%.3f", confidence))")
        } catch {
            writeError("OCR failed on page \(pageNumber): \(error.localizedDescription)")
            pages.append(["page": pageNumber, "text": "", "confidence": 0])
        }
    }
}

let data = try JSONSerialization.data(withJSONObject: ["pages": pages], options: [.prettyPrinted])
try FileManager.default.createDirectory(at: URL(fileURLWithPath: output).deletingLastPathComponent(), withIntermediateDirectories: true)
try data.write(to: URL(fileURLWithPath: output))
writeError("Wrote \(pages.count) pages to \(output)")
