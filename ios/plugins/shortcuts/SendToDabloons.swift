import AppIntents
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct SendToDabloons: AppIntent {
  static let title: LocalizedStringResource = "Send to dabloons"
  static let description = IntentDescription("Send text, photos or files to the AI agent. Find replies in the Shortcuts chat.")
  static let openAppWhenRun = false

  // Keep both identifiers stable for existing automations. An empty IntentFile
  // opens Files on tap, so the empty inline editor must always be a String.
  @Parameter(title: "Input", description: "Type text or choose a variable such as Notification → Body.",
             inputConnectionBehavior: .never)
  var input: String?

  @Parameter(title: "Attachments", description: "Choose files or use the previous action’s output.",
             inputConnectionBehavior: .connectToPreviousIntentResult, resolvers: { TextInputResolver() })
  var files: [IntentFile]?

  @Parameter(title: "Instructions", description: "What the agent should do, for example: Record this payment if it’s new.")
  var instructions: String?

  @Parameter(title: "Source", description: "Optional label, such as a bank or app name.")
  var source: String?

  static var parameterSummary: some ParameterSummary {
    When(\.$files, .hasAnyValue) {
      Summary("Send \(\.$files) to dabloons") {
        \.$input
        \.$instructions
        \.$source
      }
    } otherwise: {
      Summary("Send \(\.$input) to dabloons") {
        \.$files
        \.$instructions
        \.$source
      }
    }
  }

  func perform() async throws -> some IntentResult & ReturnsValue<String> {
    let message = try ShortcutMessage(input: files ?? [], text: input ?? "", instructions: instructions, source: source)
    return .result(value: try await ShortcutOutbox.shared.send(message))
  }
}

// Accept text variables (including Notification → Body) without asking the
// shortcut author to save them to a file or change the action's input mode.
private struct TextInputResolver: Resolver {
  func resolve(from input: String, context: IntentParameterContext<[IntentFile]>) async throws -> [IntentFile]? {
    [IntentFile(data: Data(input.utf8), filename: "Input.txt", type: .utf8PlainText)]
  }
}

// Siri resolves the required string in a second turn; Shortcuts can supply it directly.
struct AskDabloons: AppIntent {
  static let title: LocalizedStringResource = "Ask dabloons"
  static let description = IntentDescription("Ask a question about your ledger and hear the answer. This action can’t make changes.")
  static let openAppWhenRun = false
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

  @Parameter(title: "Question", requestValueDialog: "What would you like to know?", inputConnectionBehavior: .never)
  var question: String

  static var parameterSummary: some ParameterSummary {
    Summary("Ask dabloons \(\.$question)")
  }

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let answer = try await ShortcutOutbox.shared.ask(question)
    return .result(value: answer, dialog: "\(answer)")
  }
}

struct DabloonsShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: SendToDabloons(), phrases: ["Send to \(.applicationName)"],
                shortTitle: "Send to dabloons", systemImageName: "paperplane")
    AppShortcut(intent: AskDabloons(), phrases: ["Ask \(.applicationName)", "Ask \(.applicationName) a question"],
                shortTitle: "Ask dabloons", systemImageName: "bubble.left.and.text.bubble.right")
  }
}

struct ShortcutMessage: Encodable {
  let requestId = UUID().uuidString
  let capturedAt = ISO8601DateFormatter().string(from: Date())
  let content: String
  let instructions: String?
  let source: String?
  let attachments: [Upload]

  init(input: [IntentFile], text: String, instructions: String?, source: String?) throws {
    self.instructions = instructions?.trimmingCharacters(in: .whitespacesAndNewlines)
    self.source = source?.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text.utf16.count <= 20_000, (self.instructions?.utf16.count ?? 0) <= 2_000,
          (self.source?.utf16.count ?? 0) <= 120 else {
      throw ShortcutError.tooLarge
    }

    var text = text
    var uploads: [Upload] = []
    var bytes = 0
    for file in input {
      let ext = (file.filename as NSString).pathExtension
      let type = file.type ?? UTType(filenameExtension: ext)
      // Shortcuts can also hand us text as an in-memory plain text file. Keep
      // documents (including CSV) and anything too long for chat as uploads.
      if let type, [.plainText, .utf8PlainText, .utf16PlainText, .utf16ExternalPlainText].contains(type),
         file.data.count <= 80_000,
         let value = String(data: file.data, encoding: type == .utf16PlainText || type == .utf16ExternalPlainText ? .utf16 : .utf8),
         text.utf16.count + value.utf16.count + (text.isEmpty ? 0 : 1) <= 20_000 {
        if !text.isEmpty { text += "\n" }
        text += value
      } else {
        guard uploads.count < 10 else { throw ShortcutError.tooLarge }
        let upload = try Upload(file)
        bytes += upload.data.count
        guard bytes < 48 * 1024 * 1024 else { throw ShortcutError.tooLarge }
        uploads.append(upload)
      }
    }
    content = text.trimmingCharacters(in: .whitespacesAndNewlines)
    attachments = uploads
    guard !content.isEmpty || !attachments.isEmpty else { throw ShortcutError.empty }
  }

  struct Upload: Encodable {
    let name: String
    let mimeType: String
    let data: Data // JSONEncoder emits the same base64 used by chat uploads.

    init(_ file: IntentFile) throws {
      let bytes = file.data
      guard !bytes.isEmpty else { throw ShortcutError.empty }
      let type = file.type ?? UTType(filenameExtension: (file.filename as NSString).pathExtension)
      if type?.conforms(to: .image) == true {
        // Convert HEIC and resize camera photos without decoding the full image.
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2048]
        let output = NSMutableData()
        guard let image = CGImageSourceCreateWithData(bytes as CFData, nil),
              let preview = CGImageSourceCreateThumbnailAtIndex(image, 0, options as CFDictionary),
              let dest = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw ShortcutError.image }
        CGImageDestinationAddImage(dest, preview, [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { throw ShortcutError.image }
        data = output as Data
        name = (file.filename as NSString).deletingPathExtension + ".jpg"
        mimeType = "image/jpeg"
      } else {
        data = bytes
        name = file.filename
        mimeType = type?.preferredMIMEType ?? "application/octet-stream"
      }
      guard data.count <= 20 * 1024 * 1024 else { throw ShortcutError.tooLarge }
    }
  }
}
