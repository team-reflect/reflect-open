import ActivityKit
import RecordingShared
import SwiftUI
import WidgetKit

/// The recording Live Activity: a lock-screen banner and Dynamic Island with a
/// live elapsed timer and a stop button (a `LiveActivityIntent` that performs
/// in the app's process, see `StopRecordingLiveActivityIntent.swift`). The
/// timer renders from `startedAt`, so the activity needs no updates.
struct RecordingActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RecordingActivityAttributes.self) { context in
      HStack(spacing: 12) {
        Image(systemName: "mic.fill")
          .font(.title3)
          .foregroundStyle(.red)
        VStack(alignment: .leading, spacing: 2) {
          Text("Recording")
            .font(.headline)
          Text("Reflect")
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        Spacer()
        RecordingTimerText(startedAt: context.state.startedAt)
          .font(.title3.monospacedDigit())
        StopRecordingButton()
      }
      .padding()
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: "mic.fill")
            .font(.title2)
            .foregroundStyle(.red)
        }
        DynamicIslandExpandedRegion(.center) {
          VStack(spacing: 2) {
            Text("Recording")
              .font(.headline)
            RecordingTimerText(startedAt: context.state.startedAt)
              .font(.title3.monospacedDigit())
              .frame(maxWidth: 80)
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          StopRecordingButton()
        }
      } compactLeading: {
        Image(systemName: "mic.fill")
          .foregroundStyle(.red)
      } compactTrailing: {
        RecordingTimerText(startedAt: context.state.startedAt)
          .font(.caption.monospacedDigit())
          .frame(width: 44)
      } minimal: {
        Image(systemName: "mic.fill")
          .foregroundStyle(.red)
      }
    }
  }
}

/// The counting-up elapsed display. It updates itself, so the activity needs
/// no content refresh while recording.
private struct RecordingTimerText: View {
  let startedAt: Date

  var body: some View {
    Text(timerInterval: startedAt...Date.distantFuture, countsDown: false)
      .multilineTextAlignment(.trailing)
  }
}

private struct StopRecordingButton: View {
  var body: some View {
    Button(intent: StopRecordingLiveActivityIntent()) {
      Image(systemName: "stop.fill")
        .font(.title3)
        .foregroundStyle(.red)
        .padding(8)
    }
    .buttonStyle(.plain)
  }
}
