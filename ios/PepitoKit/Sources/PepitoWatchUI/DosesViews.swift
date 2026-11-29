#if os(watchOS)
import SwiftUI
import PepitoCore
import PepitoTheme

/// The Doses screen: "2 of 4 left", then each row with its name, its dose
/// line, and Log (or Take) and Skip side by side. A ticked row collapses to
/// "Logged 7:42 am" and the next one moves up. Double tap logs the top row.
public struct WatchDosesContent: View {
    let screen: WatchHome.DoseScreen
    let loggedAt: [String: Date]
    let willSync: Bool
    let onLog: (DoseBoard.Row) -> Void
    let onSkip: (DoseBoard.Row) -> Void
    @Environment(\.isLuminanceReduced) private var dimmed

    public init(screen: WatchHome.DoseScreen, loggedAt: [String: Date], willSync: Bool,
                onLog: @escaping (DoseBoard.Row) -> Void, onSkip: @escaping (DoseBoard.Row) -> Void) {
        self.screen = screen; self.loggedAt = loggedAt; self.willSync = willSync; self.onLog = onLog; self.onSkip = onSkip
    }

    public var body: some View {
        let topId = screen.rows.first { $0.status == .due }?.id
        VStack(alignment: .leading, spacing: PepitoTheme.Space.s12) {
            Text(screen.left)
                .font(.system(size: 15, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(Pal.text2)
                .contentTransition(.numericText())
            ForEach(screen.rows) { row in
                if row.status == .due {
                    DueRow(row: row, isTop: row.id == topId, dimmed: dimmed, onLog: onLog, onSkip: onSkip)
                        .transition(.opacity)
                } else {
                    DoneRow(row: row, at: loggedAt[row.id])
                        .transition(.opacity)
                }
            }
            if willSync {
                Label("Will sync", systemImage: "arrow.triangle.2.circlepath")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Pal.text2)
                    .accessibilityLabel("Will sync with your iPhone")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(.snappy, value: screen.rows.map(\.status))
    }
}

struct DueRow: View {
    let row: DoseBoard.Row
    let isTop: Bool
    let dimmed: Bool
    let onLog: (DoseBoard.Row) -> Void
    let onSkip: (DoseBoard.Row) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: PepitoTheme.Space.s8) {
            VStack(alignment: .leading, spacing: 2) {
                if row.isGroup {
                    Text("Draw together").font(.system(size: 13, weight: .medium)).foregroundStyle(Pal.text2)
                }
                ForEach(row.items) { i in
                    Text(i.name).font(.system(size: 17, weight: .semibold)).foregroundStyle(Pal.text).lineLimit(2)
                }
                Text(WatchHome.doseLine(row))
                    .font(PepitoTheme.number(15, weight: .medium))
                    .foregroundStyle(Pal.text2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .accessibilityElement(children: .combine)
            if !dimmed {
                HStack(spacing: PepitoTheme.Space.s8) {
                    Button { onLog(row) } label: {
                        Image(systemName: "checkmark").font(.system(size: 20, weight: .bold))
                    }
                    .buttonStyle(WatchPrimaryButtonStyle())
                    .pepitoPrimaryGesture(isTop)
                    .accessibilityLabel(row.speech)
                    Button { onSkip(row) } label: {
                        Image(systemName: "xmark").font(.system(size: 18, weight: .bold))
                    }
                    .buttonStyle(WatchSecondaryButtonStyle(height: 52))
                    .accessibilityLabel("Skip \(row.title)")
                }
            }
        }
    }
}

struct DoneRow: View {
    let row: DoseBoard.Row
    let at: Date?

    var body: some View {
        let skipped = row.status == .skipped
        HStack(spacing: PepitoTheme.Space.s8) {
            Image(systemName: skipped ? "xmark.circle" : "checkmark.circle.fill")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(skipped ? Pal.text2 : Pal.accent)
            VStack(alignment: .leading, spacing: 0) {
                Text(row.items.map(\.name).joined(separator: " + "))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Pal.text2)
                    .lineLimit(1)
                Text(status(skipped))
                    .font(.system(size: 13, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(Pal.text2)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func status(_ skipped: Bool) -> String {
        if skipped { return "Skipped" }
        let verb = row.verb == "Take" ? "Taken" : "Logged"
        return at.map { "\(verb) \(Clock.time($0))" } ?? verb
    }
}

/// Right after a tick that leaves a vial about empty: one question, two answers.
/// Yes starts the next vial (the iPhone shows the mixing recipe); Still some left
/// keeps this one open and asks again at the next log.
public struct WatchVialQuestionContent: View {
    let name: String
    let onYes: () -> Void
    let onStill: () -> Void

    public init(name: String, onYes: @escaping () -> Void, onStill: @escaping () -> Void) {
        self.name = name; self.onYes = onYes; self.onStill = onStill
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: PepitoTheme.Space.s12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.system(size: 13, weight: .medium)).foregroundStyle(Pal.text2).lineLimit(1)
                Text("This vial should be about empty. Start a new one?")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Pal.text)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            Button(action: onYes) { Text("Yes") }
                .buttonStyle(WatchPrimaryButtonStyle())
            Button(action: onStill) { Text("Still some left").lineLimit(1).minimumScaleFactor(0.85) }
                .buttonStyle(WatchSecondaryButtonStyle())
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Everything in the slot is logged: a full-screen tick, "All logged" and the next slot.
public struct WatchAllLoggedContent: View {
    let next: String?
    let bounce: Int
    @Environment(\.isLuminanceReduced) private var dimmed

    public init(next: String?, bounce: Int = 0) { self.next = next; self.bounce = bounce }

    public var body: some View {
        VStack(spacing: PepitoTheme.Space.s8) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 64, weight: .semibold))
                .foregroundStyle(dimmed ? Pal.accent.opacity(0.6) : Pal.accent)
                .symbolEffect(.bounce, value: bounce)
            Text("All logged").font(.system(size: 20, weight: .semibold)).foregroundStyle(Pal.text)
            Text(next.map { "Next \($0)" } ?? "Nothing else due this week")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(Pal.text2)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// Before the first snapshot, or with the whole protocol paused.
public struct WatchMessageContent: View {
    let symbol: String
    let title: String
    let detail: String?
    public init(symbol: String, title: String, detail: String?) { self.symbol = symbol; self.title = title; self.detail = detail }
    public var body: some View {
        VStack(spacing: PepitoTheme.Space.s8) {
            Image(systemName: symbol)
                .symbolRenderingMode(.hierarchical)
                .font(.system(size: 40, weight: .semibold))
                .foregroundStyle(Pal.text2)
            Text(title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Pal.text).multilineTextAlignment(.center)
            if let detail {
                Text(detail).font(.system(size: 15, weight: .medium)).foregroundStyle(Pal.text2).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// "Log something else": suggested and recent items in any state, each with
/// its dose line and a chip when it is not due. A tap opens the dose.
public struct WatchLogElseListContent: View {
    let entries: [Snapshot.LogElse.Entry]
    let onPick: (Snapshot.LogElse.Entry) -> Void

    public init(entries: [Snapshot.LogElse.Entry], onPick: @escaping (Snapshot.LogElse.Entry) -> Void) {
        self.entries = entries; self.onPick = onPick
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: PepitoTheme.Space.s8) {
            if entries.isEmpty {
                Text("Nothing logged lately. Log from the iPhone once and it appears here.")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Pal.text2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(entries) { e in
                Button { onPick(e) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(e.name).font(.system(size: 17, weight: .semibold)).foregroundStyle(Pal.text).lineLimit(2)
                        if !e.line.isEmpty {
                            Text(e.line).font(PepitoTheme.number(15, weight: .medium)).foregroundStyle(Pal.text2).lineLimit(1).minimumScaleFactor(0.8)
                        }
                        if let chip = e.chip {
                            Text(chip).font(.system(size: 13, weight: .medium)).foregroundStyle(Pal.text2).lineLimit(1).minimumScaleFactor(0.8)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(PepitoTheme.Space.s12)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Pal.text.opacity(0.08)))
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One item's dose, turned with the Digital Crown. At the usual dose there is
/// one button; a changed dose offers Just this dose or Make this my new dose.
public struct WatchLogElseDoseContent: View {
    let entry: Snapshot.LogElse.Entry
    let dose: Double?
    let onLog: (String?) -> Void

    public init(entry: Snapshot.LogElse.Entry, dose: Double?, onLog: @escaping (String?) -> Void) {
        self.entry = entry; self.dose = dose; self.onLog = onLog
    }

    public static func amount(_ v: Double) -> String {
        v == v.rounded() ? String(Int(v)) : String(format: "%g", (v * 1000).rounded() / 1000)
    }

    public var body: some View {
        let changed = dose != nil && entry.dose != nil && abs((dose ?? 0) - (entry.dose ?? 0)) > 0.0001
        let verb = entry.kind == "supplement" ? "Take" : "Log"
        VStack(alignment: .leading, spacing: PepitoTheme.Space.s8) {
            Text(entry.name).font(.system(size: 17, weight: .semibold)).foregroundStyle(Pal.text).lineLimit(2)
            if let chip = entry.chip {
                Text(chip).font(.system(size: 13, weight: .medium)).foregroundStyle(Pal.text2).lineLimit(1).minimumScaleFactor(0.8)
            }
            if let dose {
                Text("\(Self.amount(dose)) \(entry.unit ?? "")")
                    .font(PepitoTheme.number(28))
                    .foregroundStyle(Pal.text)
                    .contentTransition(.numericText())
                if let per = entry.unitsPer {
                    Text("\(Int((dose * per).rounded())) units").font(PepitoTheme.number(15, weight: .medium)).foregroundStyle(Pal.text2)
                }
            }
            if changed {
                Button { onLog("once") } label: { Text("Just this dose").lineLimit(1).minimumScaleFactor(0.85) }
                    .buttonStyle(WatchPrimaryButtonStyle())
                Button { onLog("new") } label: { Text("Make this my new dose").lineLimit(1).minimumScaleFactor(0.7) }
                    .buttonStyle(WatchSecondaryButtonStyle())
            } else {
                Button { onLog(nil) } label: { Text(verb) }
                    .buttonStyle(WatchPrimaryButtonStyle())
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The bottom toolbar button.
public struct WatchLogAllLabel: View {
    let count: Int
    let verb: String
    public init(count: Int, verb: String) { self.count = count; self.verb = verb }
    public var body: some View {
        Label("\(verb) all", systemImage: "checkmark")
            .accessibilityLabel("\(verb) all \(count)")
    }
}
#endif
