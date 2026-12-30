import CoreHaptics
import UIKit

/// The app's designed haptics, played with Core Haptics.
///
/// One pattern per moment rather than one generic tap: `tick` for steppers and
/// scrubbing, `press` for buttons, `log` a soft double thump, `complete` a rising
/// three-beat when a slot is fully logged, `undo` the log in reverse, `warn` for
/// expired or overdue, `vialOpen` a short pop. Devices without a haptic engine
/// fall back to the UIKit generators.
final class PepitoHaptics {
    static let shared = PepitoHaptics()

    private var engine: CHHapticEngine?
    private let supported = CHHapticEngine.capabilitiesForHardware().supportsHaptics

    private init() {}

    private func ensureEngine() -> CHHapticEngine? {
        guard supported else { return nil }
        if let engine { return engine }
        do {
            let e = try CHHapticEngine()
            e.isAutoShutdownEnabled = true
            e.playsHapticsOnly = true
            e.resetHandler = { [weak self] in try? self?.engine?.start() }
            e.stoppedHandler = { [weak self] _ in self?.engine = nil }
            try e.start()
            engine = e
            return e
        } catch {
            return nil
        }
    }

    /// (time in seconds, intensity, sharpness) for each transient of a pattern.
    static func transients(_ kind: String) -> [(Double, Float, Float)] {
        switch kind {
        case "tick": return [(0, 0.35, 0.8)]
        case "press": return [(0, 0.5, 0.5)]
        case "log": return [(0, 0.7, 0.3), (0.09, 0.45, 0.25)]
        case "complete": return [(0, 0.45, 0.4), (0.11, 0.65, 0.5), (0.22, 0.95, 0.6)]
        case "undo": return [(0, 0.45, 0.25), (0.09, 0.7, 0.3)]
        case "warn": return [(0, 0.9, 0.85), (0.14, 0.9, 0.85)]
        case "vialOpen": return [(0, 0.85, 0.95)]
        default: return [(0, 0.5, 0.5)]
        }
    }

    func play(_ kind: String) {
        guard let engine = ensureEngine() else { fallback(kind); return }
        let events = Self.transients(kind).map { t, i, s in
            CHHapticEvent(eventType: .hapticTransient, parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: i),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: s),
            ], relativeTime: t)
        }
        do {
            let pattern = try CHHapticPattern(events: events, parameters: [])
            try engine.makePlayer(with: pattern).start(atTime: CHHapticTimeImmediate)
        } catch {
            fallback(kind)
        }
    }

    private func fallback(_ kind: String) {
        switch kind {
        case "complete", "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warn": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "tick": UISelectionFeedbackGenerator().selectionChanged()
        case "log", "undo", "skip": UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        case "vialOpen": UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
        default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }
}
