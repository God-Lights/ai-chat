import AVFoundation
import ARKit

struct DepthFormatInfo {
    let width: Int
    let height: Int
    let maxFPS: Double
    let pixelFormat: String
}

struct FormatInfo: Identifiable {
    let index: Int
    var id: Int { index }
    let width: Int
    let height: Int
    let maxFPS: Double
    let fovH: Float
    let binned: Bool
    let maxZoom: Double
    let upscaleZoom: Double
    let minExposureS: Double
    let maxExposureS: Double
    let depth: [DepthFormatInfo]

    /// 초점거리(px) 추정: f = (w/2) / tan(fov/2)
    var focalPx: Double {
        let rad = Double(fovH) * .pi / 180
        guard rad > 0 else { return 0 }
        return (Double(width) / 2) / tan(rad / 2)
    }

    var line: String {
        let depthText: String
        if depth.isEmpty {
            depthText = "-"
        } else {
            var seen = Set<String>()
            depthText = depth.compactMap { d -> String? in
                let s = "\(d.width)x\(d.height)@\(Int(d.maxFPS))"
                return seen.insert(s).inserted ? s : nil
            }.joined(separator: ",")
        }
        return String(
            format: "#%d %dx%d %.0ffps fov%.1f f≈%.0fpx bin%@ zoom≤%.1f up@%.1f exp %.3f–%.1fms depth[%@]",
            index, width, height, maxFPS, fovH, focalPx, binned ? "Y" : "N",
            maxZoom, upscaleZoom, minExposureS * 1000, maxExposureS * 1000, depthText
        )
    }
}

struct LensInfo: Identifiable {
    let id: String
    let name: String
    let type: String
    let aperture: Float
    let minFocusMM: Int
    let formats: [FormatInfo]

    var fps240: [FormatInfo] { formats.filter { $0.maxFPS >= 239 } }
    var depthCapable: [FormatInfo] { formats.filter { !$0.depth.isEmpty } }
    var fps240WithDepth: [FormatInfo] { fps240.filter { !$0.depth.isEmpty } }

    /// 실측 대상: 최대 fps 중 픽셀 수가 가장 작은 포맷
    var bestTestFormat: FormatInfo? {
        guard let top = formats.map({ $0.maxFPS }).max() else { return nil }
        return formats.filter { $0.maxFPS == top }.min { $0.width * $0.height < $1.width * $1.height }
    }

    var summary: String {
        func best(_ f: [FormatInfo]) -> String {
            guard let m = f.max(by: { $0.maxFPS < $1.maxFPS }) else { return "없음" }
            return "\(Int(m.maxFPS))fps (\(m.width)x\(m.height))"
        }
        let p1080 = formats.filter { $0.height == 1080 }
        let p4k = formats.filter { $0.height >= 2160 }
        var lines = [
            "\(name) [\(type)] ƒ/\(String(format: "%.2f", aperture)) minFocus \(minFocusMM)mm",
            "  1080p 최대: \(best(p1080))",
            "  4K 이상 최대: \(best(p4k))",
            "  240fps 포맷: " + (fps240.isEmpty ? "없음" : fps240.map { "#\($0.index) \($0.width)x\($0.height)" }.joined(separator: ", ")),
            "  뎁스 동시 가능 포맷: " + (depthCapable.isEmpty ? "없음" : "\(depthCapable.count)개, 영상 최대 \(best(depthCapable))"),
            "  240fps + 뎁스: " + (fps240WithDepth.isEmpty ? "불가" : "가능 (\(fps240WithDepth.count)개)")
        ]
        if let d = depthCapable.flatMap({ $0.depth }).max(by: { $0.maxFPS < $1.maxFPS }) {
            lines.append("  뎁스 최대: \(d.width)x\(d.height)@\(Int(d.maxFPS)) \(d.pixelFormat)")
        }
        return lines.joined(separator: "\n")
    }
}

struct ARFormatInfo {
    let width: Int
    let height: Int
    let fps: Int
    let device: String
}

struct ARProbeInfo {
    let sceneDepth: Bool
    let smoothedDepth: Bool
    let mesh: Bool
    let formats: [ARFormatInfo]

    var text: String {
        var lines = [
            "sceneDepth(LiDAR): \(sceneDepth ? "지원" : "미지원")",
            "smoothedSceneDepth: \(smoothedDepth ? "지원" : "미지원")",
            "sceneReconstruction(mesh): \(mesh ? "지원" : "미지원")",
            "ARKit 비디오 포맷:"
        ]
        lines += formats.map { "  \($0.width)x\($0.height)@\($0.fps) \($0.device)" }
        return lines.joined(separator: "\n")
    }
}

enum DeviceProbe {
    static func fourCC(_ v: FourCharCode) -> String {
        let bytes = [24, 16, 8, 0].map { UInt8(truncatingIfNeeded: v >> $0) }
        return String(bytes: bytes, encoding: .ascii) ?? "\(v)"
    }

    static func machine() -> String {
        var sys = utsname()
        uname(&sys)
        return withUnsafePointer(to: &sys.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) }
        }
    }

    static func scanLenses() -> [LensInfo] {
        let types: [AVCaptureDevice.DeviceType] = [
            .builtInUltraWideCamera,
            .builtInWideAngleCamera,
            .builtInTelephotoCamera,
            .builtInLiDARDepthCamera
        ]
        let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .back)
        return discovery.devices.map(makeLens)
    }

    private static func maxFPS(_ f: AVCaptureDevice.Format) -> Double {
        f.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0
    }

    private static func makeLens(_ d: AVCaptureDevice) -> LensInfo {
        let formats = d.formats.enumerated().map { (i, f) -> FormatInfo in
            let dim = CMVideoFormatDescriptionGetDimensions(f.formatDescription)
            let depth = f.supportedDepthDataFormats.map { df -> DepthFormatInfo in
                let dd = CMVideoFormatDescriptionGetDimensions(df.formatDescription)
                return DepthFormatInfo(
                    width: Int(dd.width),
                    height: Int(dd.height),
                    maxFPS: maxFPS(df),
                    pixelFormat: fourCC(CMFormatDescriptionGetMediaSubType(df.formatDescription))
                )
            }
            return FormatInfo(
                index: i,
                width: Int(dim.width),
                height: Int(dim.height),
                maxFPS: maxFPS(f),
                fovH: f.videoFieldOfView,
                binned: f.isVideoBinned,
                maxZoom: Double(f.videoMaxZoomFactor),
                upscaleZoom: Double(f.videoZoomFactorUpscaleThreshold),
                minExposureS: CMTimeGetSeconds(f.minExposureDuration),
                maxExposureS: CMTimeGetSeconds(f.maxExposureDuration),
                depth: depth
            )
        }
        return LensInfo(
            id: d.uniqueID,
            name: d.localizedName,
            type: d.deviceType.rawValue.replacingOccurrences(of: "AVCaptureDeviceType", with: ""),
            aperture: d.lensAperture,
            minFocusMM: d.minimumFocusDistance,
            formats: formats
        )
    }

    static func scanAR() -> ARProbeInfo {
        let formats = ARWorldTrackingConfiguration.supportedVideoFormats.map {
            ARFormatInfo(
                width: Int($0.imageResolution.width),
                height: Int($0.imageResolution.height),
                fps: $0.framesPerSecond,
                device: $0.captureDeviceType.rawValue.replacingOccurrences(of: "AVCaptureDeviceType", with: "")
            )
        }
        return ARProbeInfo(
            sceneDepth: ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth),
            smoothedDepth: ARWorldTrackingConfiguration.supportsFrameSemantics(.smoothedSceneDepth),
            mesh: ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh),
            formats: formats
        )
    }
}
