import ExpoModulesCore
import UIKit

/**
 * iOS background time (UIApplication.beginBackgroundTask): a notification's
 * button runs the app in the background, and iOS may suspend it as soon as the
 * notification library hands the tap over, cutting off the request it starts.
 * `begin` asks for time to finish (about 30 s at most); `end` gives it back.
 */
public class BackgroundTimeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackgroundTime")

    Function("begin") { (name: String) -> Int in
      var task: UIBackgroundTaskIdentifier = .invalid
      task = UIApplication.shared.beginBackgroundTask(withName: name) {
        UIApplication.shared.endBackgroundTask(task)
      }
      return task.rawValue
    }

    Function("end") { (task: Int) in
      let id = UIBackgroundTaskIdentifier(rawValue: task)
      if id != .invalid { UIApplication.shared.endBackgroundTask(id) }
    }
  }
}
