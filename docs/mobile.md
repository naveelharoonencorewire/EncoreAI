# Nudge mobile apps

Android and iOS package the existing React application with Capacitor. The app interface is bundled locally; account data, conversations, and live voice use the hosted Nudge API. The website remains a PWA built from the same source.

This release serves existing Data Whispers accounts. It requires an internet connection. Voice runs only while Nudge is open. Camera workflows, push notifications, registration, payments, and offline account/history storage are deferred.

## Prerequisites

- Install the repository's Node 22 and pnpm 10 toolchain, then run `pnpm install` and `pnpm build:shared` from the repository root.
- Android development needs Android Studio, its JDK, and Android SDK 36. The generated app supports Android API 24 and newer.
- iOS development and archives need macOS and Xcode 26 or newer. The generated deployment target is iOS 15.0. Windows can build the shared interface and Android app; it cannot compile or sign an iOS app.
- Use a physical iPhone and Android phone for the voice acceptance gate below. Simulator compilation alone does not validate microphone, audio routing, or interruption behavior.

See the current [Capacitor environment requirements](https://capacitorjs.com/docs/getting-started/environment-setup) when updating the native toolchain.

The checked-in app identifier is `com.idea4industry.nudge`, and the display name is `Nudge`. Confirm that the publishing organization controls this identifier and that it is available in both stores **before creating store records**. If it changes, update Capacitor configuration, Android namespace/application ID, Java package paths, and iOS bundle identifier together.

## Configure a deployment

Create `packages/web/.env.mobile.local`, which Git ignores. For example:

```dotenv
VITE_API_BASE_URL=https://nudge.example.com
VITE_PRIVACY_POLICY_URL=https://nudge.example.com/privacy
VITE_SUPPORT_URL=https://nudge.example.com/support
```

Replace every example address with a real, reachable HTTPS URL. `VITE_API_BASE_URL` must be an **origin**: no credentials, path, query, or fragment. Privacy and support URLs may include paths. Mobile release validation requires all three settings and rejects placeholder deployment URLs. Normal website builds continue to use same-origin API requests unless configured otherwise.

Every `VITE_` value is public and becomes part of the app. Never place model API keys, SQL credentials, signing passwords, or other secrets in these settings. Model and database credentials remain on the server.

On the hosted API, allow the two packaged-app origins:

```dotenv
NUDGE_CORS_ORIGINS=capacitor://localhost,https://localhost
```

Append any existing explicitly permitted website origins to that comma-separated list. This setting applies to REST requests and typed-chat WebSocket origin validation. Keep the exact native origins; do not allow `*` or the literal origin `null`. Mobile app authentication still requires a valid session token.

Deploy the server origin-handling change before testing the packaged apps. The deployment needs a valid HTTPS certificate, WebSocket upgrade forwarding, and outbound access to the live voice service. The same hosted server can serve the website and both apps; each store release fixes its configured deployment address at build time.

## Build and run

From the repository root:

```powershell
pnpm mobile:sync
pnpm --filter @nudge/web mobile:android
```

The first command builds the shared interface in mobile mode and copies it into both native projects. The second opens Android Studio. Select an emulator or connected phone and run the app there.

On a Mac, open the iOS project after syncing:

```sh
pnpm --filter @nudge/web mobile:ios
```

Select the organization signing team and an iPhone in Xcode, then Run. Native dependencies use Swift Package Manager. Run `pnpm mobile:sync` after changing application code or plugins; reopening the IDE alone does not update bundled JavaScript.

Mobile output is `packages/web/dist-mobile`; website output is `packages/web/dist`. Capacitor reads **only** `dist-mobile`. Never replace it with a regular web build: mobile builds disable PWA/service-worker installation and require a hosted API origin. Production packages bundle their assets rather than loading a remote `server.url`.

For interface-only browser development, keep using `pnpm dev:web` and `pnpm dev:api`. The offline browser voice simulator is useful for development but does not prove mobile production voice works.

## Checks and automated builds

Run the repository checks before preparing a release:

```powershell
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm test:web
pnpm build
```

The mobile GitHub workflow compiles an Android debug APK with native lint and an unsigned iOS simulator app. It uses `https://build.invalid` deliberately: those artifacts verify compilation and contain no usable production API configuration. They are **not release candidates**, signed iPhone builds, or evidence of successful device voice testing. Review the workflow results rather than assuming they ran successfully because the configuration exists.

## Prepare signed store builds

From the repository root, validate the actual public URLs and build the release interface:

```powershell
pnpm --filter @nudge/web release:check
pnpm --filter @nudge/web build:mobile:release
pnpm --filter @nudge/web exec cap sync
```

The preflight checks configuration, not the accuracy of a privacy policy, ownership of a domain, account access, or device behavior. Complete those checks separately. Never use `build.invalid` or example URLs in a submitted app.

### Android

Provide these environment variables through your local credential manager or a protected release runner:

- `NUDGE_ANDROID_KEYSTORE`: absolute path to the upload keystore.
- `NUDGE_ANDROID_KEYSTORE_PASSWORD`: keystore password.
- `NUDGE_ANDROID_KEY_ALIAS`: upload-key alias.
- `NUDGE_ANDROID_KEY_PASSWORD`: upload-key password.
- `NUDGE_VERSION_CODE`: positive integer that increases for every Play upload.
- `NUDGE_VERSION_NAME`: user-facing version, such as `1.0.0`.

Do not commit the keystore or passwords. Preserve and back up the organization's upload key. From `packages/web/android`, build the signed Android App Bundle:

```powershell
.\gradlew.bat :app:bundleRelease
```

On macOS/Linux use `./gradlew :app:bundleRelease`. Upload the resulting `app/build/outputs/bundle/release/app-release.aab` to the appropriate Play Console application. Verify the signer, application ID, version, and API configuration before upload. Use a testing track to validate the signed release before production rollout.

### iOS

Open the synced project in Xcode. In the App target, confirm the organization's team, bundle identifier, signing configuration, user-facing Version, and incremented Build number. The Android version environment variables do not replace these Xcode settings.

Choose a generic iOS device destination, then **Product → Archive**. Validate and distribute the archive through Xcode Organizer to the organization's App Store Connect account. Certificates and provisioning profiles must belong to that organization. Test the signed build on physical iPhones through TestFlight before submitting it for public review. See [Capacitor's App Store deployment guide](https://capacitorjs.com/docs/ios/deploying-to-app-store).

## Physical-device acceptance gate

### Voice input modes

In the side menu, open **Microphone** before starting voice. Choose **Hands-free** or **Push to talk**, and select the noise reduction profile for a headset/close phone or a laptop/speakerphone. These preferences are saved on the device; stop voice before changing them.

In push-to-talk mode, start voice once, then hold the microphone until the native feedback, speak, and release to send. Slide outside the button to cancel. Short taps do not record. Capture is muted between holds and while the previous input is checked. Stop, app backgrounding, gesture cancellation, and microphone disconnection release capture. Holds have a native 60-second cancellation limit. Browser users can hold the button with a pointer or hold Space/Enter while it is focused; Escape cancels.

The Capacitor apps use an Android `ImageButton` with `OnLongClickListener` and an iOS `UIButton` with `UILongPressGestureRecognizer`. Their native controls own hold timing, release, cancellation, and haptics. A Capacitor bridge aligns the control with the shared composer and forwards press events. Native apps do not fall back to JavaScript touch timers when the plugin is unavailable.

Both live voice modes configure noise reduction before speech detection. Hands-free uses a 0.65 activation threshold, 300 ms of leading audio, and 650 ms of silence. Automatic model responses and interruptions are disabled: the client waits for transcription, rejects non-speech and low-confidence input, removes rejected audio items from the voice conversation, and only then requests a response. Clear short answers remain valid. A push-to-talk release commits the held audio explicitly rather than ending the turn at a pause. Transcription timeout produces a retry notice. These settings reduce false triggers; they are not a guaranteed cough classifier. Validate quiet speech, account names, short choices, background voices, coughing, and interruption latency with real devices and representative audio before release.

The Microphone control shares the website's device-selection code. It lists only inputs exposed by Android/iOS; phone and Bluetooth routing can remain under OS control. The emulator generally exposes a virtual input rather than each Windows microphone. To feed it host audio, enable **Extended controls → Microphone → Enable Host Microphone Access** and choose the desired input in Windows sound settings. An app microphone permission alone does not enable host audio. Validate selected-device routing and the input-level meter on physical phones before release.

Complete this checklist on a physical iPhone and Android phone, against the intended hosted deployment with production voice enabled. Include an older supported OS and the current OS in the release test matrix.

- Sign in with an existing account; relaunch and restore the session. Verify sign-out, expired/refused credentials, unavailable server handling, and distributor switching without data crossing accounts.
- Ask typed questions and see progress, streaming text, final answers, sources, account choices, history, and feedback. Disconnect during an answer; verify a clear interruption message, retained draft/displayed text, and no automatic resend after reconnecting.
- Start voice for the first time. Accept the microphone prompt and complete a two-way conversation. Repeat with permission denied, later enabled in Settings, and revoked. Typed chat must remain usable.
- Verify speech recognition, answer playback, speaking over Nudge, mute, and stop. Test the device speaker, wired headphones where supported, and Bluetooth headphones. Check a Wi-Fi/mobile-data handoff and an incoming-call interruption.
- While listening and while speaking, lock the phone or switch apps. Verify capture/playback stops and the microphone indicator clears. On return, voice must remain off until explicitly restarted. A system permission prompt alone must not cancel voice startup.
- With the screen timeout at its shortest, keep voice on through a reply longer than the timeout. The screen must stay on while voice is live (the keep-awake plugin in the apps, a screen wake lock in a browser) and dim as usual once voice is stopped. In a phone browser, reload during a conversation and check the same conversation reopens.
- Verify Copy, external source links, support email, and PDF/Word/text sharing. Cancel the share sheet, retry, and exercise an unavailable target; do not show a successful save when it failed or was cancelled.
- Check Android Back with open menus/drawers, keyboard show/hide, scrolling, safe areas, portrait/landscape, text scaling, dark/light mode, screen readers, and keyboard focus where applicable.
- Repeat the main path with the signed release candidate. Record device/OS/build, deployment, results, and unresolved failures. Do not submit while production voice fails this gate.

Android sharing may leave a successful export in the app's private cache so the receiving app can finish reading it. Cleanup removes exports older than 24 hours when Nudge next starts or exports another conversation. This is not a background deletion timer: files can remain longer when the app is unused. Reflect this temporary storage behavior in the privacy review.

## Public listing and privacy review

Prepare store screenshots, icons, descriptions, age/content ratings, support details, and release notes using the actual signed app. State prominently that a company-provided Data Whispers account and internet connection are required. Provide reviewers a working account with representative sample data and keep the review backend available; never give reviewers unrestricted customer data.

Publish a privacy policy that matches the actual deployed data flows and retention, including account identifiers, questions, sales data, microphone audio sent to the voice provider, transcripts, feedback, and diagnostics. Verify third-party AI disclosures and consent behavior before sending data, along with microphone usage text and current Apple privacy and Google Data safety declarations. Check that reporting controls satisfy the applicable store rules for generated content. Do not infer that data is uncollected merely because the app does not save it locally.

Review the current [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/), [Google User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en), and [Google Data safety guidance](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) at submission time. The app requests microphone access for its current voice feature; it has no camera permission or background-audio entitlement in this release.

Store accounts, signing credentials, live policy/support pages, reviewer access, successful native CI runs, signed device testing, and store approval are release prerequisites. Repository implementation alone does not complete the public launch.
