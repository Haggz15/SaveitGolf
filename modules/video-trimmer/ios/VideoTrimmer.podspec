Pod::Spec.new do |s|
  s.name           = 'VideoTrimmer'
  s.version        = '1.0.0'
  s.summary        = 'Trims a video to a start/end range before upload'
  s.description    = 'Trims a video to a start/end range before upload'
  s.author         = ''
  s.homepage       = 'https://saveitgolf.com'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,swift}"
end
