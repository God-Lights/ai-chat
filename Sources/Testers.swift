import AVFoundation
import ARKit

/// ARKit sceneDepth를 몇 초간 받아 해상도, 갱신율, 유효 거리 분포를 측정한다.
/// 먼 벽이나 실외 원경을 향해 두고 실행하면 최대 거리를 볼 수 있다.
final class LiDARTester: NSObject, ARSessionDelegate {
    private let session = ARSession()
    private var stamps: [TimeInterval] = []
    private var changedStamps: [TimeInterval] = []
    private var lastSample: [Float] = []
    private var mapW = 0
    private var mapH = 0
    private var minDepth: Float = .infinity
    private var maxDepth: Float = 0
    private var validRatioSum = 0.0
    private var depthFrames = 0
    private var hist = [Int](repeating: 0, count: 13) // 0.5m 단위, 마지막 칸은 6m 이상

    func run(seconds: Double = 5, done: @escaping (String) -> Void) {
        guard ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) else {
            done("LiDAR sceneDepth 미지원")
            return
        }
        stamps = []; changedStamps = []; lastSample = []
        minDepth = .infinity; maxDepth = 0
        validRatioSum = 0; depthFrames = 0
        hist = [Int](repeating: 0, count: 13)

        let cfg = ARWorldTrackingConfiguration()
        cfg.frameSemantics = [.sceneDepth]
        session.delegate = self
        session.run(cfg, options: [.resetTracking, .removeExistingAnchors])

        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            guard let self else { return }
            self.session.pause()
            done(self.report())
        }
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard let depth = frame.sceneDepth else { return }
        stamps.append(frame.timestamp)

        let map = depth.depthMap
        CVPixelBufferLockBaseAddress(map, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
        let w = CVPixelBufferGetWidth(map)
        let h = CVPixelBufferGetHeight(map)
        let rowBytes = CVPixelBufferGetBytesPerRow(map)
        guard let base = CVPixelBufferGetBaseAddress(map) else { return }
        mapW = w; mapH = h

        var confBase: UnsafeMutableRawPointer?
        var confRow = 0
        let confMap = depth.confidenceMap
        if let c = confMap {
            CVPixelBufferLockBaseAddress(c, .readOnly)
            confBase = CVPixelBufferGetBaseAddress(c)
            confRow = CVPixelBufferGetBytesPerRow(c)
        }
        defer { if let c = confMap { CVPixelBufferUnlockBaseAddress(c, .readOnly) } }

        var valid = 0
        var sample: [Float] = []
        sample.reserveCapacity(64)
        let stepY = max(1, h / 8)
        let stepX = max(1, w / 8)

        for y in 0..<h {
            let row = base.advanced(by: y * rowBytes).assumingMemoryBound(to: Float32.self)
            let crow = confBase?.advanced(by: y * confRow).assumingMemoryBound(to: UInt8.self)
            for x in 0..<w {
                let d = row[x]
                if y % stepY == 0 && x % stepX == 0 { sample.append(d.isFinite ? d : -1) }
                let conf = crow?[x] ?? 2
                guard d.isFinite, d > 0, conf >= 1 else { continue }
                valid += 1
                if d < minDepth { minDepth = d }
                if d > maxDepth { maxDepth = d }
                hist[min(Int(d / 0.5), 12)] += 1
            }
        }
        depthFrames += 1
        validRatioSum += Double(valid) / Double(max(1, w * h))

        if sample != lastSample { changedStamps.append(frame.timestamp) }
        lastSample = sample
    }

    private func rate(_ t: [TimeInterval]) -> Double {
        guard t.count > 1, let a = t.first, let b = t.last, b > a else { return 0 }
        return Double(t.count - 1) / (b - a)
    }

    private func report() -> String {
        let total = max(1, hist.reduce(0, +))
        let histText = hist.enumerated().map { i, c -> String in
            let lo = Double(i) * 0.5
            let label = i == 12 ? "≥6.0m" : String(format: "%.1f–%.1fm", lo, lo + 0.5)
            return String(format: "    %@ %5.1f%%", label, Double(c) * 100 / Double(total))
        }.joined(separator: "\n")
        return """
        [LiDAR 실측]
          뎁스맵 해상도: \(mapW)x\(mapH)
          수신 프레임: \(depthFrames)
          ARFrame 갱신율: \(String(format: "%.1f", rate(stamps)))fps
          뎁스 변화 갱신율(추정): \(String(format: "%.1f", rate(changedStamps)))fps
          유효 픽셀 비율 평균: \(String(format: "%.1f", validRatioSum / Double(max(1, depthFrames)) * 100))%
          최소/최대 유효 거리: \(String(format: "%.2f", minDepth.isFinite ? minDepth : 0))m / \(String(format: "%.2f", maxDepth))m
          거리 분포:
        \(histText)
        """
    }
}

/// 지정한 렌즈/포맷으로 실제 캡처해서 프레임 간격(실측 fps, 지터, 드롭)을 측정한다.
final class FrameRateTester: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let queue = DispatchQueue(label: "probe.frametest")
    private var session: AVCaptureSession?
    private var stamps: [Double] = []
    private var drops = 0

    func run(lens: LensInfo, format: FormatInfo, seconds: Double = 3, done: @escaping (String) -> Void) {
        let finish: (String) -> Void = { text in DispatchQueue.main.async { done(text) } }
        AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
            guard let self else { return }
            guard granted else { finish("카메라 권한 거부"); return }
            self.queue.async { self.start(lens: lens, format: format, seconds: seconds, finish: finish) }
        }
    }

    private func start(lens: LensInfo, format: FormatInfo, seconds: Double, finish: @escaping (String) -> Void) {
        let title = "[\(lens.name) #\(format.index) \(format.width)x\(format.height)@\(Int(format.maxFPS)) 실측]"
        guard let device = AVCaptureDevice(uniqueID: lens.id), format.index < device.formats.count else {
            finish("\(title)\n  장치/포맷을 찾지 못함")
            return
        }
        let s = AVCaptureSession()
        do {
            let input = try AVCaptureDeviceInput(device: device)
            s.beginConfiguration()
            s.sessionPreset = .inputPriority
            guard s.canAddInput(input) else { finish("\(title)\n  입력 추가 실패"); return }
            s.addInput(input)
            let out = AVCaptureVideoDataOutput()
            out.setSampleBufferDelegate(self, queue: queue)
            guard s.canAddOutput(out) else { finish("\(title)\n  출력 추가 실패"); return }
            s.addOutput(out)
            s.commitConfiguration()

            try device.lockForConfiguration()
            device.activeFormat = device.formats[format.index]
            let d = CMTime(value: 1, timescale: CMTimeScale(format.maxFPS))
            device.activeVideoMinFrameDuration = d
            device.activeVideoMaxFrameDuration = d
            device.unlockForConfiguration()
        } catch {
            finish("\(title)\n  설정 실패: \(error.localizedDescription)")
            return
        }

        stamps = []
        drops = 0
        session = s
        s.startRunning()

        queue.asyncAfter(deadline: .now() + seconds) { [weak self] in
            guard let self else { return }
            s.stopRunning()
            self.session = nil
            finish(self.report(title: title, target: format.maxFPS, device: device))
        }
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        stamps.append(CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer)))
    }

    func captureOutput(_ output: AVCaptureOutput, didDrop sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        drops += 1
    }

    private func report(title: String, target: Double, device: AVCaptureDevice) -> String {
        guard stamps.count > 2, let first = stamps.first, let last = stamps.last, last > first else {
            return "\(title)\n  프레임 수신 부족 (\(stamps.count))"
        }
        let deltas = zip(stamps.dropFirst(), stamps).map { ($0 - $1) * 1000 }
        let fps = Double(stamps.count - 1) / (last - first)
        let expected = 1000 / target
        let gaps = deltas.filter { $0 > expected * 1.5 }.count
        let actualMin = device.activeVideoMinFrameDuration
        return """
        \(title)
          수신 프레임: \(stamps.count), 드롭 콜백: \(drops)
          실측 fps: \(String(format: "%.1f", fps)) (목표 \(Int(target)))
          프레임 간격 ms: 평균 \(String(format: "%.2f", deltas.reduce(0, +) / Double(deltas.count))), 최소 \(String(format: "%.2f", deltas.min() ?? 0)), 최대 \(String(format: "%.2f", deltas.max() ?? 0))
          간격 > 1.5배 횟수: \(gaps)
          활성 최소 프레임 듀레이션: \(String(format: "%.3f", CMTimeGetSeconds(actualMin) * 1000))ms
        """
    }
}
