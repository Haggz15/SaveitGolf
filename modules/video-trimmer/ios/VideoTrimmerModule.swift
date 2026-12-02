import AVFoundation
import ExpoModulesCore

final class TrimException: GenericException<String> {
  override var reason: String {
    "Video trim failed: \(param)"
  }
}

public class VideoTrimmerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VideoTrimmer")

    AsyncFunction("trim") { (videoUri: String, startMs: Double, endMs: Double) async throws -> String in
      try await trim(video: fileURL(videoUri), startMs: startMs, endMs: endMs).absoluteString
    }
  }
}

private func fileURL(_ uri: String) -> URL {
  if let url = URL(string: uri), url.isFileURL {
    return url
  }
  return URL(fileURLWithPath: uri)
}

// Copies the [start, end] range into a new file without re-encoding
// (passthrough), so it's fast and keeps the original quality and rotation.
private func trim(video: URL, startMs: Double, endMs: Double) async throws -> URL {
  guard endMs > startMs else {
    throw TrimException("end must be after start")
  }
  let asset = AVURLAsset(url: video)
  let duration = try await asset.load(.duration)
  let start = CMTime(seconds: max(0, startMs / 1000), preferredTimescale: 600)
  let end = CMTimeMinimum(CMTime(seconds: endMs / 1000, preferredTimescale: 600), duration)

  guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else {
    throw TrimException("could not create export session")
  }
  let fileType: AVFileType = session.supportedFileTypes.contains(.mp4) ? .mp4 : .mov
  let output = FileManager.default.temporaryDirectory
    .appendingPathComponent("trim-\(UUID().uuidString).\(fileType == .mp4 ? "mp4" : "mov")")
  session.outputURL = output
  session.outputFileType = fileType
  session.timeRange = CMTimeRange(start: start, end: end)
  session.shouldOptimizeForNetworkUse = true

  await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
    session.exportAsynchronously {
      continuation.resume()
    }
  }
  guard session.status == .completed else {
    try? FileManager.default.removeItem(at: output)
    throw TrimException(session.error?.localizedDescription ?? "export ended with status \(session.status.rawValue)")
  }
  return output
}
