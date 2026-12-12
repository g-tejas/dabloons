import ExpoModulesCore
import ExpoWidgets
import SwiftUI

/**
 * A home screen widget drawn inside the app: the layout and the latest
 * snapshot that the app stored for WidgetKit, evaluated and rendered by
 * expo-widgets' own view, so the preview is what the home screen shows.
 */
public class WidgetPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WidgetPreview")

    /**
     * In the simulator only: a launch argument (`simctl launch … -DabloonsOpen
     * /widgets`), so a script can pair the app and open a screen without
     * tapping through iOS's "Open in dabloons?" prompt. nil on a device.
     */
    Function("simulatorArgument") { (key: String) -> String? in
      #if targetEnvironment(simulator)
      return UserDefaults.standard.string(forKey: key)
      #else
      return nil
      #endif
    }

    View(WidgetPreviewView.self) {
      Prop("name") { (view: WidgetPreviewView, name: String) in view.name = name }
      Prop("family") { (view: WidgetPreviewView, family: String) in view.family = family }
      Prop("renderingMode") { (view: WidgetPreviewView, mode: String) in view.renderingMode = mode }
      /** Bump to render again (after a new snapshot). */
      Prop("revision") { (view: WidgetPreviewView, _: Double) in view.refresh() }
    }
  }
}

final class WidgetPreviewView: ExpoView {
  var name = "" { didSet { refresh() } }
  var family = "systemSmall" { didSet { refresh() } }
  var renderingMode = "fullColor" { didSet { refresh() } }
  private let host = UIHostingController(rootView: AnyView(EmptyView()))

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    host.view.backgroundColor = .clear
    addSubview(host.view)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    host.view.frame = bounds
  }

  func refresh() {
    host.rootView = AnyView(WidgetPreviewContent(name: name, family: family, renderingMode: renderingMode))
  }
}

private struct WidgetPreviewContent: View {
  let name: String
  let family: String
  let renderingMode: String

  var body: some View {
    let layout = WidgetsStorage.getString(forKey: "__expo_widgets_\(name)_layout") ?? ""
    let timeline = WidgetsStorage.getArray(forKey: "__expo_widgets_\(name)_timeline") ?? []
    let props = (timeline.last as? [String: Any])?["props"] as? [String: Any] ?? [:]
    let environment: [String: Any] = [
      "widgetFamily": family,
      "widgetRenderingMode": renderingMode,
      "showsContainerBackground": true,
      "colorScheme": "dark",
      "timestamp": Int(Date().timeIntervalSince1970 * 1000),
    ]
    if layout.isEmpty {
      Text("No layout for \(name)").foregroundColor(.red)
    } else {
      WidgetsDynamicView(name: name, kind: .widget, node: evaluateLayout(layout: layout, props: props, environment: environment))
    }
  }
}
