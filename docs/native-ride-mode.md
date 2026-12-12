# Ride mode: what a browser can do, what a native app would add

Ride mode (`public/index.html`, logic in `lib/ridemode.js`) turns the rider app into a pocket screen for the length of
a ride. This note says plainly what works in a browser, what does not, and what a native wrapper would change.
Platform facts were checked on 2026-12-12; the sources are listed at the end.

## What works in the browser today

| Feature | Chrome on Android | Safari on iPhone | How Ride mode uses it |
|---|---|---|---|
| Motion sensor (`devicemotion`) | Yes, **only while the page is visible** | Yes after a permission tap, **only while visible** | Crash detector, road bumps, calibration, drop guard |
| Screen Wake Lock | Yes | iOS 16.4+ in Safari; in a Home Screen web app only from iOS 18.4 | Keeps the screen on during the ride; asked for again whenever the page comes back, because the browser drops it when the page is hidden |
| Vibration API | Yes | No | Countdown and warnings vibrate on Android only; iPhones get the siren and the voice |
| Web Bluetooth (frame unit) | Yes | No | Frame unit connects from Android Chrome only |
| Notifications | Yes | Home Screen web apps only (iOS 16.4+) | One "crash detection paused" notice when the screen goes off mid-ride |
| App badge (`setAppBadge`) | Desktop Chrome only; Android shows none | Home Screen web apps, iOS 16.4+, needs notification permission | A badge while detection is paused, where supported |
| Manifest shortcuts | Long-press the installed app icon (Chrome shows up to 3) | Not supported | "SOS screen", "Call 112", "Start ride" |

## The hard limit: screen off = no detection on the phone

The W3C Device Orientation and Motion spec tells browsers not to fire `devicemotion` while the document's visibility
state is not "visible", as a privacy safeguard. So when the screen turns off or the rider switches to another app, the
phone stops getting motion readings and **cannot detect a crash**. No setting in a web page changes this. Ride mode
therefore:

- keeps the screen on with a Screen Wake Lock, and says so on the pocket screen when the browser refuses or cannot;
- uses a near-black pocket screen with dim text, to save battery on OLED phones (a web page cannot dim the
  backlight itself);
- warns the rider on screen, and with a notification where allowed, that detection is paused;
- reports the gap when the page comes back ("crash detection on the phone was off for 4 min 12 s, 12:01–12:05").

## Why the frame unit already covers the gap

The ESP32 frame unit (`hardware/crash-unit/`) runs the same two-stage detection on its own sensor and does not need
the phone's screen. When the phone stops sending speed, the unit falls back to road and engine vibration to decide
whether the bike was moving (`crash_logic.h`, `wasMoving`). If it detects a crash and no phone answers within 15 s,
it sounds its siren and sends the SOS itself. Two limits: that SOS needs the optional SIM800L module or Wi-Fi, and the
unit has no GPS, so the location it sends is the last one the phone gave it.

## What a native wrapper would add

**Android (foreground service).** A small Kotlin wrapper around the same JavaScript (or a port of `lib/detector.js`)
would run a foreground service with a visible "Ride in progress" notification. Since Android 14 every foreground
service must declare a type. The fitting ones are `location` (needs `FOREGROUND_SERVICE_LOCATION` and a location
permission; meant for navigation and location sharing) and `health` (needs `FOREGROUND_SERVICE_HEALTH` plus, for
example, `ACTIVITY_RECOGNITION` or `HIGH_SAMPLING_RATE_SENSORS`; meant for fitness tracking). With that, the phone keeps
reading the accelerometer and GPS with the screen off. It could also send the SOS SMS without a tap (`SEND_SMS`), but
Google Play restricts the SMS and call-log permission groups to default handlers and listed exception cases, so that
part needs a Play policy check before anyone relies on it.

**iPhone (background location + Core Motion).** Core Motion has no background mode of its own: it delivers data only
while the app is awake. Apple's engineers say on the developer forums that motion apps usually stay awake through the
"location" background mode, and that "if your app doesn't involve tracking the user's location, then you shouldn't be
using location". Ride mode does share location during an SOS, so this fits, but App Review has the last word, and
even then iOS gives no guarantee of real-time processing. Apple's own Crash Detection runs inside the system and
is built for cars; it is not available to apps.

We have not written native code: we could not build or test it here, and a wrapper that has never run on a phone
would be a claim, not a feature.

## Verify on a real phone (not yet done)

These can only be checked on hardware; none has been run yet.

1. Android Chrome, installed to the home screen: Start ride → the screen stays on for 30 min in a pocket; the
   wake-lock chip reads "Screen kept on".
2. Turn the screen off for 1 min → the "crash detection paused" notification appears; back in the app, the pocket
   screen reports a gap of about 1 min.
3. Long-press the app icon → three shortcuts; "Call 112" opens the SOS screen with Call 112 highlighted.
4. Ride 10 km with the phone in a trouser pocket and in a handlebar mount → no "phone not secured" warning while it
   stays put; push it loose → the warning after three slides.
5. Drop the phone (onto a cushion) from a pocket while walking and while riding slowly as a pillion → the
   "phone dropped?" prompt only when still moving.
6. iPhone, Safari and Home Screen web app on iOS 18.4 or later: the same checks; no vibration is expected.
7. Countdown loudness: is the siren audible from a pocket with a helmet on, at the phone's media volume?

## Sources

- Screen Wake Lock in all three engines (Baseline, May 2024): https://web.dev/blog/screen-wake-lock-supported-in-all-browsers
- Browser support tables: https://caniuse.com/wake-lock, https://caniuse.com/web-bluetooth, https://caniuse.com/vibration, https://caniuse.com/mdn-api_navigator_setappbadge
- Wake Lock in Home Screen web apps fixed in iOS/iPadOS 18.4 (WebKit bug 254545): https://bugs.webkit.org/show_bug.cgi?id=254545
- Motion events only while the document is visible (W3C Device Orientation and Motion, §6.3 and §7): https://www.w3.org/TR/2024/WD-orientation-event-20240509/
- Android foreground service types (location, health): https://developer.android.com/develop/background-work/services/fgs/service-types
- Google Play restricts call- and messaging-related permission groups to default handlers, with exceptions listed in the Play Console Help Center: https://developer.android.com/guide/topics/permissions/default-handlers
- Core Motion in the background depends on the app being awake, usually through location (Apple DTS reply): https://developer.apple.com/forums/thread/841001
- Background motion on iPhone is best effort; check-ins and manual SOS are the dependable paths (developer forum discussion, not Apple's own answer): https://developer.apple.com/forums/thread/852709
- Manifest shortcuts: Android shows up to 3 for an installed PWA: https://web.dev/articles/app-shortcuts ; MDN: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Expose_common_actions_as_shortcuts
- Web Push and notifications for Home Screen web apps, iOS 16.4: https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- Badging for Home Screen web apps, iOS 16.4, needs notification permission: https://webkit.org/blog/14112/badging-for-home-screen-web-apps/
