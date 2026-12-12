Pod::Spec.new do |s|
  s.name           = 'WidgetPreview'
  s.version        = '1.0.0'
  s.summary        = 'Renders a home screen widget inside the app, as WidgetKit would'
  s.license        = 'MIT'
  s.author         = 'dabloons'
  s.homepage       = 'https://github.com/g-tejas/dabloons'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoWidgets'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
