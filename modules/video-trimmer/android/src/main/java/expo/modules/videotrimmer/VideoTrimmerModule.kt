package expo.modules.videotrimmer

import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class TrimException(message: String) : CodedException("Video trim failed: $message")

@OptIn(UnstableApi::class)
class VideoTrimmerModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("VideoTrimmer")

    // Writes the [startMs, endMs] range of the video to a new MP4 in the
    // cache directory. The source file is never modified.
    AsyncFunction("trim") { videoUri: String, startMs: Double, endMs: Double, promise: Promise ->
      if (endMs <= startMs) throw TrimException("end must be after start")
      val source = File(pathOf(videoUri))
      val mediaItem = MediaItem.Builder()
        .setUri(Uri.fromFile(source))
        .setClippingConfiguration(
          MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs(maxOf(0.0, startMs).toLong())
            .setEndPositionMs(endMs.toLong())
            .build()
        )
        .build()
      val output = File(context.cacheDir, "trim-${System.currentTimeMillis()}.mp4")

      // Transformer must be built and started on a thread with a Looper.
      Handler(Looper.getMainLooper()).post {
        try {
          Transformer.Builder(context)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .addListener(object : Transformer.Listener {
              override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                promise.resolve(Uri.fromFile(output).toString())
              }

              override fun onError(
                composition: Composition,
                exportResult: ExportResult,
                exportException: ExportException
              ) {
                output.delete()
                promise.reject(TrimException(exportException.message ?: "export failed"))
              }
            })
            .build()
            .start(EditedMediaItem.Builder(mediaItem).build(), output.absolutePath)
        } catch (e: Exception) {
          promise.reject(TrimException(e.message ?: "could not start export"))
        }
      }
    }
  }

  // Accepts both file:// URIs and bare paths.
  private fun pathOf(uri: String): String = Uri.parse(uri).path ?: uri
}
