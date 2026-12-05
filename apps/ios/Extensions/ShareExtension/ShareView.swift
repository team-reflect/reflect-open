import SwiftUI

/// The share sheet's content: a saving spinner, then "Saved to Reflect" (and
/// the sheet dismisses itself) or a failure with a Dismiss button. The save
/// starts on appear, with no confirm step.
struct ShareView: View {
  @EnvironmentObject var state: ShareState

  var body: some View {
    VStack(spacing: 16) {
      Spacer()
      switch state.status {
      case .saving:
        ProgressView()
        Text("Saving to Reflect…")
          .font(.body.weight(.medium))
          .foregroundColor(.secondary)
      case .saved:
        Image(systemName: "checkmark.circle.fill")
          .font(.system(size: 44))
          .foregroundColor(.green)
        Text("Saved to Reflect")
          .font(.body.weight(.medium))
      case .failed:
        Image(systemName: "exclamationmark.circle.fill")
          .font(.system(size: 44))
          .foregroundColor(.secondary)
        Text("Couldn’t save")
          .font(.body.weight(.medium))
      }
      Spacer()
      if case .failed = state.status {
        Button(action: { state.dismiss() }) {
          Text("Dismiss")
            .frame(maxWidth: .infinity)
            .padding()
            .overlay(
              RoundedRectangle(cornerRadius: 10)
                .stroke(Color.secondary.opacity(0.4), lineWidth: 1)
            )
        }
        .foregroundColor(.primary)
      }
    }
    .padding(24)
    .onAppear {
      state.save()
    }
  }
}
