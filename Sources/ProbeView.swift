import SwiftUI
import UIKit

final class ProbeModel: ObservableObject {
    @Published var lenses: [LensInfo] = []
    @Published var ar: ARProbeInfo?
    @Published var testLog: [String] = []
    @Published var busy = false

    let deviceLine = "\(DeviceProbe.machine()) · iOS \(UIDevice.current.systemVersion)"

    private let lidar = LiDARTester()
    private let frameTester = FrameRateTester()

    func scan() {
        lenses = DeviceProbe.scanLenses()
        ar = DeviceProbe.scanAR()
    }

    func runLiDAR() {
        guard !busy else { return }
        busy = true
        testLog.append("LiDAR 측정 중… 5초 (먼 벽/원경을 향하게)")
        lidar.run { [weak self] text in
            self?.testLog.append(text)
            self?.busy = false
        }
    }

    func runFPS(lens: LensInfo) {
        guard !busy, let f = lens.bestTestFormat else { return }
        busy = true
        testLog.append("\(lens.name) 실측 중… 3초")
        frameTester.run(lens: lens, format: f) { [weak self] text in
            self?.testLog.append(text)
            self?.busy = false
        }
    }

    var reportText: String {
        var parts = ["SpeedProbe 보고서", deviceLine, ""]
        if let ar { parts += ["== ARKit ==", ar.text, ""] }
        for l in lenses {
            parts.append("== \(l.name) ==")
            parts.append(l.summary)
            parts.append("  포맷 전체:")
            parts += l.formats.map { "    " + $0.line }
            parts.append("")
        }
        if !testLog.isEmpty { parts += ["== 실측 ==" ] + testLog }
        return parts.joined(separator: "\n")
    }
}

struct ProbeView: View {
    @StateObject private var m = ProbeModel()

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(m.deviceLine).font(.footnote.monospaced())

                    HStack {
                        Button("다시 스캔") { m.scan() }
                            .buttonStyle(.borderedProminent)
                        Button("LiDAR 실측 5초") { m.runLiDAR() }
                            .buttonStyle(.bordered)
                            .disabled(m.busy)
                        if m.busy { ProgressView() }
                    }

                    if let ar = m.ar {
                        GroupBox("ARKit") { mono(ar.text) }
                    }

                    ForEach(m.lenses) { lens in
                        GroupBox(lens.name) {
                            VStack(alignment: .leading, spacing: 8) {
                                mono(lens.summary)
                                Button("최고 fps 포맷 실측 3초") { m.runFPS(lens: lens) }
                                    .buttonStyle(.bordered)
                                    .disabled(m.busy)
                                DisclosureGroup("포맷 \(lens.formats.count)개") {
                                    mono(lens.formats.map { $0.line }.joined(separator: "\n"))
                                }
                            }
                        }
                    }

                    if !m.testLog.isEmpty {
                        GroupBox("실측 로그") { mono(m.testLog.joined(separator: "\n\n")) }
                    }
                }
                .padding()
            }
            .navigationTitle("SpeedProbe")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: m.reportText)
                }
            }
        }
        .onAppear { if m.lenses.isEmpty { m.scan() } }
    }

    private func mono(_ s: String) -> some View {
        Text(s)
            .font(.system(.caption2, design: .monospaced))
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
