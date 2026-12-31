import Foundation
import Security
import UIKit

enum ShortcutError: LocalizedError {
  case empty, tooLarge, image, pairing, rejected(Int)

  var errorDescription: String? {
    switch self {
    case .empty: return "Provide text or a non-empty file."
    case .tooLarge: return "Shorten the input or send fewer files (up to 10, 20 MB each)."
    case .image: return "Could not read this image."
    case .pairing: return "Open dabloons and check your server pairing."
    case .rejected(let code): return "The server declined this submission (\(code)). Check the AI agent in dabloons."
    }
  }
}

// server.ts publishes only a pointer to the existing expo-secure-store item.
// No bearer token in the Shortcut, its result or the on-disk queue.
private struct Pairing: Decodable {
  let url: URL
  let deviceId: String
  let tokenKey: String

  static func current() throws -> Pairing {
    guard let data = item("shortcuts.server"), let server = try? JSONDecoder().decode(Self.self, from: data),
          !server.deviceId.isEmpty, server.deviceId.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
    else { throw ShortcutError.pairing }
    return server
  }

  func token() throws -> String {
    guard let data = Self.item(tokenKey), let token = String(data: data, encoding: .utf8), !token.isEmpty
    else { throw ShortcutError.pairing }
    return token
  }

  private static func item(_ key: String) -> Data? {
    let account = Data(key.utf8)
    let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "app:no-auth",
      kSecAttrAccount: account, kSecAttrGeneric: account, kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
    return result as? Data
  }
}

actor ShortcutOutbox {
  static let shared = ShortcutOutbox()
  private var sending = Set<URL>()
  private var retry: Task<Void, Never>?
  private let session = URLSession(configuration: .ephemeral)

  static func observeActivation() {
    _ = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification,
      object: nil, queue: .main) { _ in Task { await shared.flush() } }
  }

  // Scope each file to its original pairing, not whichever server is selected later.
  private func folder(_ server: Pairing) throws -> URL {
    let fm = FileManager.default
    var url = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      .appendingPathComponent("ShortcutOutbox").appendingPathComponent(server.deviceId)
    try fm.createDirectory(at: url, withIntermediateDirectories: true,
                           attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    return url
  }

  // Unlike an automation, a spoken question must not be queued or replayed later.
  func ask(_ input: String) async throws -> String {
    let question = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !question.isEmpty, question.utf16.count <= 2000 else {
      return "Please ask a question of up to 2,000 characters."
    }
    let server = try Pairing.current()
    var request = URLRequest(url: server.url.appendingPathComponent("v1/chat/ask"), timeoutInterval: 12)
    request.httpMethod = "POST"
    request.setValue("Bearer \(try server.token())", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(["requestId": UUID().uuidString, "question": question])
    struct Answer: Decodable { let answer: String }
    let (data, response) = try await session.data(for: request)
    switch (response as? HTTPURLResponse)?.statusCode {
    case 200: return try JSONDecoder().decode(Answer.self, from: data).answer
    case 202: return "That’s taking a little longer. Check the Siri chat in dabloons for the answer."
    case 401: throw ShortcutError.pairing
    case 404: return "Update your dabloons server to use Ask dabloons."
    case 409: return "Open dabloons and check your AI agent settings."
    default: return "I couldn’t get an answer. Check the AI tab in dabloons."
    }
  }

  func send(_ message: ShortcutMessage) async throws -> String {
    let server = try Pairing.current()
    _ = try server.token()
    let file = try folder(server).appendingPathComponent(message.requestId + ".json")
    let data = try JSONEncoder().encode(message)
    guard data.count <= 64 * 1024 * 1024 else { throw ShortcutError.tooLarge }
    try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    do {
      let sent = try await deliver(file, server)
      if sent { Task { await flush() } } else { scheduleRetry() }
      return sent ? "Sent" : "Queued"
    } catch {
      try? FileManager.default.removeItem(at: file)
      throw error
    }
  }

  private func deliver(_ file: URL, _ server: Pairing) async throws -> Bool {
    guard sending.insert(file).inserted else { return false }
    defer { sending.remove(file) }
    var request = URLRequest(url: server.url.appendingPathComponent("v1/chat/shortcuts"), timeoutInterval: 8)
    request.httpMethod = "POST"
    request.setValue("Bearer \(try server.token())", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    guard let (_, response) = try? await session.upload(for: request, fromFile: file),
          let http = response as? HTTPURLResponse else { return false }
    switch http.statusCode {
    case 202:
      try? FileManager.default.removeItem(at: file)
      return true
    case 408, 429, 500...599: return false
    case 401: throw ShortcutError.pairing
    default: throw ShortcutError.rejected(http.statusCode)
    }
  }

  // iOS can suspend retries. A foreground launch or a later intent also drains the queue.
  private func scheduleRetry() {
    guard retry == nil else { return }
    retry = Task {
      try? await Task.sleep(for: .seconds(60))
      retry = nil
      await flush()
    }
  }

  private func flush() async {
    guard let server = try? Pairing.current(),
          let files = try? FileManager.default.contentsOfDirectory(at: folder(server), includingPropertiesForKeys: nil)
    else { return }
    for file in files where file.pathExtension == "json" && !sending.contains(file) {
      do {
        if try await !deliver(file, server) { scheduleRetry(); return }
      } catch ShortcutError.pairing { return }
      catch { continue } // Retain a declined queued item until the server configuration is fixed.
    }
  }
}
