import UIKit
import Capacitor

class NudgeBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PushToTalkPlugin())
    }
}

@objc(PushToTalkPlugin)
public class PushToTalkPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PushToTalkPlugin"
    public let jsName = "PushToTalk"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hide", returnType: CAPPluginReturnPromise)
    ]
    private var button: UIButton?
    private var holding = false
    private var timeout: DispatchWorkItem?
    private var inactiveObserver: NSObjectProtocol?

    public override func load() {
        inactiveObserver = NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification,
            object: nil, queue: .main) { [weak self] _ in self?.hideButton() }
    }
    deinit {
        if let observer = inactiveObserver { NotificationCenter.default.removeObserver(observer) }
        timeout?.cancel()
    }
    private func emit(_ phase: String) { notifyListeners("press", data: ["phase": phase]) }
    private func finish(_ cancelled: Bool) {
        guard holding else { return }
        holding = false
        timeout?.cancel()
        button?.alpha = 1
        button?.accessibilityLabel = "Hold to talk"
        emit(cancelled ? "cancelled" : "ended")
    }
    @objc private func pressed(_ gesture: UILongPressGestureRecognizer) {
        switch gesture.state {
        case .began:
            begin()
        case .changed:
            if let button = button, !button.bounds.contains(gesture.location(in: button)) {
                finish(true)
                gesture.isEnabled = false
                gesture.isEnabled = true
            }
        case .ended: finish(false)
        case .cancelled, .failed: finish(true)
        default: break
        }
    }
    private func begin() {
        guard !holding else { return }
        holding = true
        button?.alpha = 0.65
        button?.accessibilityLabel = "Recording. Activate to send."
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        emit("began")
        let work = DispatchWorkItem { [weak self] in self?.finish(true) }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 60, execute: work)
    }
    @objc private func tapped() { if holding { finish(false) } else { emit("hint") } }
    @objc private func accessibleStart(_ action: UIAccessibilityCustomAction) -> Bool { begin(); return true }
    @objc private func accessibleSend(_ action: UIAccessibilityCustomAction) -> Bool { finish(false); return true }
    @objc private func accessibleCancel(_ action: UIAccessibilityCustomAction) -> Bool { finish(true); return true }
    @objc public func show(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let web = self.bridge?.webView, let host = web.superview else {
                call.reject("Native voice control is unavailable")
                return
            }
            if self.button == nil {
                let button = UIButton(type: .custom)
                button.setImage(UIImage(systemName: "mic.fill"), for: .normal)
                button.tintColor = .white
                button.backgroundColor = UIColor(red: 225/255, green: 91/255, blue: 8/255, alpha: 1)
                button.layer.cornerRadius = 14
                button.accessibilityLabel = "Hold to talk"
                button.accessibilityHint = "Release to send. Slide outside to cancel."
                button.accessibilityCustomActions = [
                    UIAccessibilityCustomAction(name: "Start recording", target: self, selector: #selector(self.accessibleStart(_:))),
                    UIAccessibilityCustomAction(name: "Send recording", target: self, selector: #selector(self.accessibleSend(_:))),
                    UIAccessibilityCustomAction(name: "Cancel recording", target: self, selector: #selector(self.accessibleCancel(_:)))
                ]
                // UIKit owns timing, gesture recognition and touch cancellation, not a JavaScript timer.
                button.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(self.pressed(_:))))
                button.addTarget(self, action: #selector(self.tapped), for: .touchUpInside)
                host.addSubview(button)
                self.button = button
            }
            let scale = web.bounds.width / max(1, CGFloat(call.getDouble("viewportWidth") ?? 1))
            let origin = web.convert(CGPoint(x: CGFloat(call.getDouble("x") ?? 0) * scale,
                y: CGFloat(call.getDouble("y") ?? 0) * scale), to: host)
            self.button?.frame = CGRect(origin: origin, size: CGSize(width: CGFloat(call.getDouble("width") ?? 48) * scale,
                height: CGFloat(call.getDouble("height") ?? 48) * scale))
            let enabled = call.getBool("enabled") ?? true
            if !enabled { self.finish(true) }
            self.button?.isEnabled = enabled
            self.button?.isHidden = false
            if let button = self.button { host.bringSubviewToFront(button) }
            call.resolve()
        }
    }
    private func hideButton() {
        finish(true)
        button?.isHidden = true
        for gesture in button?.gestureRecognizers ?? [] { gesture.isEnabled = false; gesture.isEnabled = true }
    }
    @objc public func hide(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in self?.hideButton(); call.resolve() }
    }
}
