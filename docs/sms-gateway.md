# SMS gateway: SOS by text message when there is no mobile data

**Status: written and covered by automated tests with hand-made webhook payloads. Not yet tested with a real phone, a real SMS, the real app or a SIM800L.** The payload shape and signing rules come from the app's documentation (read 17 Dec 2026), not from a captured request.

When the rider's phone has no data, it opens a pre-filled SMS with a compact SOS code; when the phone does not answer at all, the crash unit (ESP32 + SIM800L) sends the same code itself. Until now nothing on the server side received those texts unless someone pasted them into `POST /api/sms-inbound`. This adds a receiving path built from free, open-source parts:

```
crash unit (SIM800L)  ─┐
                       ├─ SMS ─> spare Android phone running "SMS Gateway for Android"
rider phone (sms: link)┘            │  POST, signed (HMAC-SHA256)
                                    v
                        Fall Guard server  POST /api/sms-gateway
                        checks signature + time, reads the code, checks its checksum,
                        raises the alert through the same path as an online SOS
                        (hospital choice, pre-alert, desk), or adds a line to the alert
                        already raised for the same crash
```

## The SMS code (GHC2)

```
GHC2|20.30051,85.84401|1765000000|C|B+|a1b2c3d4e5|1363 SOS road crash. Map: https://maps.google.com/?q=20.30051,85.84401
     lat,lon           crash time  sev blood rider   CRC
```

- `sev`: C critical, S serious, M minor. `blood` and `rider` are `-` when unknown. Time 0 means the unit had no clock from the phone; the server then uses the time it received the SMS.
- `CRC`: CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) of everything from `GHC2` up to and including the `|` before it, as 4 hex digits. It catches a text that was garbled or cut on the way. **It is not a signature:** anyone who knows the format can compute it (see "What this does not protect against").
- Length: at most 160 GSM-7 characters. Each `|` takes two (it is in the GSM extended table), and the tests check the longest possible code against that.
- Phone (`lib/triage.js` `encodeSms`) and firmware (`hardware/crash-unit/sms_code.h`) write exactly the same text; `tests/sms-gateway.test.js` compiles the C++ and compares 203 cases.
- The older `GHC1` code (no checksum, firmware before this change) is still accepted and marked "old GHC1 code, no checksum" on the alert's timeline.

## Setup for the team

Cost: ₹0 software. You need a spare Android phone, a SIM that receives SMS (plan price not checked), and the Fall Guard server running somewhere the phone can reach over HTTPS.

1. **SIM for the crash unit.** The SIM800L is a 2G module. Jio has no 2G network, so a Jio SIM will not work in it. Use **Airtel, Vi or BSNL** (one vendor reports Airtel has removed most 2G in metros while BSNL and Vi keep it in rural areas; that claim is unverified). Sources below (btw.media on Jio having no 2G; zbotic.in vendor blog). The 4G drop-in for later is the A7670C Cat-1 module (same AT-command SMS); not tested.
2. **Gateway phone.** Any spare Android phone with a SIM (any operator: this phone only receives). Install **SMS Gateway for Android** (open source: https://github.com/capcom6/android-sms-gateway, docs https://docs.sms-gate.app/). Give it permission to read SMS. Keep it on charge, with automatic date and time on (signatures older than 5 minutes are refused) and battery optimisation off for the app.
3. **Server over HTTPS.** The app's docs say a webhook URL must be HTTPS with a valid certificate; only `http://127.0.0.1` may use plain HTTP. The GitHub Pages demo has no server, so run `npm start` on a laptop and put an HTTPS address in front of it, for example a free Cloudflare quick tunnel (`cloudflared tunnel --url http://localhost:8080`; not tried here) or the team's own HTTPS host.
4. **Signing key.** In the app: Settings → Webhooks → Signing Key. Set your own long random value there (the docs say a key is generated at the first request and can be changed there). Start the server with the same value:
   ```
   RR_SMS_GATEWAY_KEY='<the signing key>' RR_SMS_ALLOWED_SENDERS='+919xxxxxxxxx,+918xxxxxxxxx' npm start
   ```
   `RR_SMS_ALLOWED_SENDERS` (optional but recommended): the SIM numbers of the crash units and the riders' phones, comma-separated; numbers are compared by their last 10 digits. Texts from other numbers are dropped. Without `RR_SMS_GATEWAY_KEY` the endpoint answers 503 and accepts nothing.
5. **Register the webhook** (event `sms:received`, URL `https://<your-server>/api/sms-gateway`). From the docs: POST `{"url": "...", "event": "sms:received"}` with the username and password shown on the app's Home tab, to the phone's own address in local mode (`https://<phone-ip>:<port>/webhooks`) or to `https://api.sms-gate.app/3rdparty/v1/webhooks` in cloud mode. Example (cloud mode):
   ```
   curl -X POST -u '<username>:<password>' -H 'Content-Type: application/json' \
     -d '{"url":"https://<your-server>/api/sms-gateway","event":"sms:received"}' \
     https://api.sms-gate.app/3rdparty/v1/webhooks
   ```
   The app lists registered webhooks under Settings → Webhooks → Registered webhooks.
6. **Point the senders at it.** Firmware: put the gateway phone's number in `SOS_NUMBER` and set `USE_SIM800 1` (`hardware/crash-unit/crash-unit.ino`). Rider app: save the gateway number as the rider's contact so the offline `sms:` link goes to it.
7. **Test** (not yet done): send a GHC2 code from another phone (copy one from `node -e 'console.log(require("./lib/triage.js").encodeSms({lat:20.3,lon:85.84,t:Date.now(),severity:"serious"}))'`) to the gateway phone and watch the hospital desk. Then a real SIM800L send. Film both for the demo only after they work.

## What the server does (`POST /api/sms-gateway`, `lib/sms-gateway.js`, `lib/core.js`)

- Checks `X-Signature` = hex HMAC-SHA256(key, raw body + `X-Timestamp`) with a constant-time compare, and refuses timestamps more than 5 minutes from the server clock (401). The key is used as its text bytes; whether the app does the same is **not checked**.
- Ignores (200) signed events other than `sms:received` and texts from numbers not on `RR_SMS_ALLOWED_SENDERS`.
- Reads the code. A text with no code (an operator offer), a code whose checksum does not match, a GHC2 code without its checksum, or a place out of range is answered **200 with `accepted: false`** and the reason, and raises nothing. It is not a 4xx on purpose: the app's docs say it retries any non-2xx answer 14 times over about 2 days, and a retry cannot fix a bad text.
- Deduplicates: the same webhook delivered twice (same message or event id) returns the first result; the same crash already on the desk (same rider id within 2 minutes; the alert the server raised when the phone went silent; or an open rider alert within 500 m and 5 minutes that is not a different registered rider) gets a timeline line "the same SOS also arrived by SMS…" instead of a second alert.
- Otherwise raises the alert with `createIncident`, exactly like an online SOS (hospital ranking, pre-alert, requests, handover), marked "via SMS".
- Rate limits: 6 SOS codes per sender number per 10 minutes (429, which the app retries later, so a real SOS still arrives); 30 unsigned or wrongly signed requests per address per 10 minutes. Texts flooding the gateway SIM do not use up the budget for real codes.

The older `POST /api/sms-inbound` (`{ from, body }`, for forwarders that cannot sign) still works and now also refuses a GHC2 code with a bad checksum, but it is **not authenticated**: use `/api/sms-gateway` in a deployment.

## What this does not protect against

- The checksum stops garbled texts, not forged ones. Anyone who knows the gateway number and the format can text a valid code. `RR_SMS_ALLOWED_SENDERS` narrows that to known numbers; how easily an SMS sender number can be spoofed in India was not researched.
- No delivery receipt goes back to the crash unit, and nothing confirms to the rider that the SMS alert was raised.
- **Outgoing SMS (to the hospital or the rider's contact) is not part of this change.** The same app can send SMS through its API (`/3rdparty/v1/message`, per the app author's write-up https://dev.to/capcom6/sms-gateway-for-android-a-simple-and-private-sms-gateway-for-your-projects-1c0m ; not checked against the API docs); wiring that in is a later step and would also be untested.
- The in-browser demo (GitHub Pages) has no server, so it does not take webhooks.

## Sources

- SMS Gateway for Android webhook docs (payload, signing, HTTPS rule, retries): https://docs.sms-gate.app/features/webhooks/ (read 17 Dec 2026)
- App source: https://github.com/capcom6/android-sms-gateway
- SIM800L and 2G in India, A7670C (team research notes, 17 Dec 2026): https://btw.media/en/india-moves-to-protect-telecom-choice , https://zbotic.in/sim800l-vs-sim7600-gsm-vs-4g-lte-module-comparison-india/ (vendor blog), https://robosap.in/product/sim-a7670c-4g-lte-ttl-modem-with-nano-sim-slot
