/* Interface text for the rider app (crash countdown, "I'm OK", ride mode, voice cancel), the SOS screen and the
 * bystander report page, in the six languages of lib/firstaid.js: English, Hindi, Odia, Tamil, Telugu, Bengali.
 * Pure data and functions (window.RRI18n in a page, require() in Node), plus small DOM helpers that only touch the
 * document they are given.
 *
 * Every language other than English was machine-drafted and has not been reviewed by a native speaker (NEEDS_REVIEW).
 * Keys are flat ("cd.ok"); {name} placeholders must appear in every language (tests/i18n.test.js checks this). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRI18n = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // Same codes, names and speech voices as lib/firstaid.js (tests/i18n.test.js checks they stay equal).
  const LANGS = {
    en: { name: "English", voice: "en-IN" },
    hi: { name: "हिन्दी", voice: "hi-IN" },
    or: { name: "ଓଡ଼ିଆ", voice: "or-IN" },
    ta: { name: "தமிழ்", voice: "ta-IN" },
    te: { name: "తెలుగు", voice: "te-IN" },
    bn: { name: "বাংলা", voice: "bn-IN" },
  };
  const NEEDS_REVIEW = ["hi", "or", "ta", "te", "bn"];
  const STORAGE_KEY = "rrLang";

  const STRINGS = {
    en: {
      // nearby helper opt-in (public/helper.html)
      "helper.title": "Be a nearby helper", "helper.lead": "If a crash alert is raised within 2 km of you, this page tells you how far away it is. You choose whether to go.", "helper.privacy": "Privacy: we keep only an approximate location (rounded to about 400 m), whether you say you are trained in first aid, and when your opt-in ends (12 hours at most). No name, no phone number, no account. Your location is never shown to riders, families, hospitals or the public.", "helper.trained": "I am trained in first aid", "helper.optIn": "Opt in for 12 hours", "helper.optOut": "Stop alerts now", "helper.renew": "Update my location and renew", "helper.on": "You are a nearby helper until {time}.", "helper.off": "You are not opted in.", "helper.needLoc": "Allow location to opt in. Only an approximate location is kept.", "helper.locating": "Finding your location…", "helper.inbox": "Alerts near you", "helper.none": "No alerts near you yet. Keep this page open; it checks for new alerts.", "helper.notice": "Road crash about {km} km from you", "helper.kind.sos": "SOS from a rider's phone", "helper.kind.silent": "A rider's phone went silent after an impact", "helper.kind.bystander": "Reported by a bystander", "helper.going": "I'm going", "helper.goingSent": "Thank you. The hospital desk knows a helper is on the way (not who you are).", "helper.dir": "Directions to the crash", "helper.firstAid": "First aid steps", "helper.closed": "This alert is closed or more than an hour old.", "helper.call": "Call 112 first if you are the first person there.", "helper.untested": "This feature has not been tested with real helpers yet. Going is your choice: only go if it is safe for you.", "helper.sim": "SIMULATED helper (judge demo)", "helper.cta": "Trained in first aid? Get alerts for crashes near you", "helper.error": "Could not reach the server: {e}", "helper.withdrawn": "Alerts stopped. Nothing about your opt-in is kept.",
      "skip": "Skip to main content", "lang.label": "Language", "call112": "Call 112", "call108": "Call 108",
      "ride.start": "Start ride", "ride.stop": "Stop", "ride.pocket": "Pocket screen", "ride.notRiding": "Not riding", "ride.riding": "Riding",
      "ride.checking": "Checking impact…", "ride.sosSent": "SOS sent",
      "cd.title": "Crash detected", "cd.titleSos": "SOS", "cd.titleCheckin": "Are you OK?", "cd.textCheckin": "A hard sideways knock, then your bike stopped and has not moved since. If you are fine, tap I'm OK. If nobody answers, the alert goes to the nearest trauma hospital's desk with your location.", "cd.sayCheckin": "Are you OK? Tap I'm OK, or an SOS will be sent.",
      "cd.text": "Then the alert goes to the nearest trauma hospital's desk with your location, and you get one-tap Call 112 and a message to your emergency contact.",
      "cd.ok": "I'm OK — cancel", "cd.now": "Send now",
      "cd.fall": "Your phone fell freely for {s} s just before the impact. If only the phone fell and you are fine, tap I'm OK.",
      "cd.sayStart": "Crash detected. Tap I'm OK to cancel.", "cd.sayLeft": "Sending SOS in {n} seconds. Tap I'm OK to cancel.", "cd.left": "SOS in {n} seconds",
      "vc.toggle": "Voice cancel: during the countdown, say “I'm OK” twice to cancel (tapping still works)", "vc.phrase": "I'm OK",
      "vc.listening": "Listening. Say “{p}” twice to cancel.", "vc.heardOnce": "Heard “{p}”. Say it once more to cancel.", "vc.cancelled": "Cancelled by voice.",
      "vc.distress": "Heard a call for help. The SOS goes ahead.", "vc.unavailable": "Voice cancel is not available in this browser. Tap I'm OK.",
      "vc.stopped": "Voice cancel stopped. Tap I'm OK.",
      "pk.starting": "Starting…", "pk.noSensor": "No motion sensor readings: crash detection is not running", "pk.waiting": "Put the phone in your pocket or mount…",
      "pk.calibrating": "Hold still: learning how the phone sits (3 s)", "pk.checking": "Checking an impact…", "pk.watching": "Watching for crashes",
      "pk.ready": "Ready · arms above 15 km/h", "pk.keep": "Keep this screen on. If it turns off or you switch apps, crash detection on the phone stops (a browser limit).",
      "pk.holdSos": "Hold 2 s for SOS", "pk.holdExit": "Hold to show the app · or hold with two fingers", "pk.dropTitle": "Phone dropped?",
      "pk.dropText": "It fell, but you are still moving. Check it is secure when you stop.", "pk.dropOk": "It's fine",
      "ok.title": "Glad you're OK", "ok.sms": "Text my contact I'm OK", "ok.smsFamily": "Text family I'm OK", "ok.dismiss": "Dismiss",
      "ok.note": "Nothing is sent until you press send in your messaging app.",
      "sos.back": "‹ Ride app", "sos.firstAid": "First aid guide ›", "sos.helpComing": "Help is coming", "sos.bySms": "SOS by SMS", "sos.track": "Live tracking",
      "sos.sendSms": "Send SOS SMS", "sos.imOk": "I'm OK — tell the hospital", "sos.call112sub": "All emergencies (police, fire, ambulance)", "sos.call108sub": "Ambulance",
      "sos.callMe": "Call my emergency contact", "sos.noContact": "No contact saved: add one in your profile", "sos.share": "Share my live location",
      "sos.shareSub": "Sends a map link of where you are", "sos.shareWait": "Still finding your location… try again in a few seconds",
      "sos.nearest": "Nearest trauma hospital", "sos.finding": "Finding your location…", "sos.dir": "Directions", "sos.callHosp": "Call hospital",
      "sos.forHelper": "For whoever is helping", "sos.where": "Where I am",
      "sos.note": "This screen works offline once the app has been opened before. Calls and SMS use the phone network, not mobile data. A browser cannot dial by itself, so each call needs your tap. Hospital times are straight-line estimates; most phone numbers on our hospital list are not yet verified, so call 108 and name the hospital.",
      "sos.hospMeta": "{km} km · about {min} min by ambulance (straight-line estimate) · trauma level {lvl}",
      "sos.lvlAssumed": "(assumed from hospital type, not verified)", "sos.lvlReported": "(from a news report, not an official list)",
      "sos.noPhone": "No verified phone number on our list: call 108 and name this hospital.", "sos.dirData": "Directions need mobile data.", "sos.alsoNear": "Also near: {list}.",
      "sos.noList": "Hospital list not on this phone yet", "sos.noListNote": "Open the ride app once with data to save it. Call 108: they know the nearest trauma centre.",
      "sos.noHosp": "No hospital on our list", "sos.locNeeded": "Location needed to find the nearest hospital", "sos.noLoc": "No location: {e}",
      "sos.noGeo": "This browser gives no location.", "sos.gpsNow": "GPS now", "sos.lastKnown": "last known", "sos.minAgo": "{n} min ago", "sos.justNow": "just now",
      "sos.alertSent": "Alert sent", "sos.alertSentWhen": "Alert sent {when}", "sos.away": "about {m} min away", "sos.suggested": "Suggested hospital: {h}",
      "sos.smsMeta": "No data connection ({when}): the SOS went into an SMS for your contact. Check it was actually sent, and call 112",
      "sos.stAlerted": "Hospital alerted", "sos.stAccepted": "Hospital accepted: they are expecting you", "sos.stArrived": "At hospital", "sos.stClosed": "Closed",
      "sos.toldOk": "you told them you are OK", "sos.okNote": "You told the hospital desk you are OK. They may still call to check.",
      "sos.okDone": "The hospital desk now shows \"rider says OK\". They may still call you to check.",
      "sos.okFail": "Could not reach the hospital desk. If an ambulance is coming, call 112 and tell them you are OK.",
      "rep.ctx": "Anyone at the scene", "rep.eyebrow": "No app · no login · no name", "rep.title": "Someone is hurt on the road.",
      "rep.safe": "Stay safe first: stand away from traffic. You will NOT be asked your name.", "rep.where": "Your location", "rep.locating": "Finding your location…",
      "rep.nogps": "Location blocked. Allow location, or tell 112 the nearest landmark.",
      "rep.see": "What do you see?", "rep.seeHint": "Tap every picture that matches.", "rep.crash": "Crash", "rep.bleeding": "Heavy bleeding",
      "rep.notBreathing": "Not breathing", "rep.fire": "Fire", "rep.howmany": "How many people are hurt?", "rep.conscious": "Is the injured person awake and talking?",
      "rep.yes": "Yes", "rep.no": "No", "rep.dk": "Don't know", "rep.photo": "Photo of the scene (optional, helps the hospital)", "rep.photoBtn": "Take a photo",
      "rep.send": "Send alert to hospital", "rep.sending": "Sending…", "rep.waitGps": "Waiting for your location…", "rep.yourcode": "Read this code to 112",
      "rep.track": "Live status", "rep.firstaid": "First aid steps", "rep.lawh": "You are protected by law",
      "rep.law": "Helping cannot get you into any case (MV Act s.134A). Police and hospitals cannot force you to give your name, and the hospital cannot ask you to pay. If you take the victim to hospital in the golden hour, you can receive ₹25,000 under the Rahveer scheme.",
      "rep.script": "\"Road crash. RakshaRide code {c}. Location {lat}, {lon}.\"", "rep.hosp": "{h} has been alerted (about {m} min away).",
      "rep.err": "Could not send ({e}). Please call 112 now and read out the location above.", "rep.sent": "Alert sent.",
      "ride.helmetQ": "Helmet on for this ride?", "ride.helmetYes": "Helmet on", "ride.helmetNo": "No helmet", "ride.helmetNote": "Sent with an SOS so the trauma team knows. Asked again on your next ride; tap again to change it.", "rep.helmet": "Is the injured rider wearing a helmet?", "rep.helmetDk": "Can't tell",
      // hospital routing: nearer hospitals passed over, re-routing, desk capability status (lib/triage.js, lib/requests.js)
      "route.skippedHead": "Nearer hospitals passed over", "route.skipRow": "{name}, about {min} min: {why}", "route.skip.level": "trauma level too low for this injury", "route.skip.level_unknown": "trauma level unknown", "route.skip.caveat": "reported not working (dated audit or news report)", "route.skip.unavailable": "its desk marked a needed service unavailable (CT, ICU or theatre)", "route.skip.higher_level": "a higher trauma level is within 5 min", "route.skip.rahat": "a PM-RAHAT free-treatment trauma centre is only a few minutes further", "route.skip.diverting": "its desk is diverting patients", "route.moved": "Moved from {from} to {to}: {from} marked {what} unavailable.", "route.movedNone": "{from} marked {what} unavailable and no other capable hospital is left to ask. Call 108 or 112.", "route.advice": "This is advice for 108 and the hospital desk; 108 dispatch decides where the ambulance goes.", "desk.notAvailable": "Not available now:", "desk.cap.ct": "CT", "desk.cap.icu": "ICU", "desk.cap.ot": "Operating theatre", "desk.notAvailableNote": "Marking a service unavailable moves any alert headed here whose patient needs it to the next capable hospital.", "desk.withdrawn": "You marked {what} unavailable; the alert moved to the next capable hospital.", "desk.caveat": "Data caveat", "desk.empanelLead": "PM-JAY / GJAY empanelment: lead, not confirmed",
      // 112 fallback on the rider's SOS result (lib/call112.js) and the bystander report page
      "f112.title": "If help has not called you yet: call 112", "f112.sms112": "Text 112 my location", "f112.smsContact": "Text my contact my location", "f112.readOut": "Read this out on the call", "f112.note": "Nothing is dialled or sent until you tap. A call is faster than an SMS. 112 lists SMS as one of its channels (112.gov.in); we have not tested an SMS to 112 in Odisha.", "f112.scrCrash": "Road crash. A two-wheeler rider is hurt.", "f112.scrWhere": "Location {lat}, {lon}.", "f112.scrWhereNone": "No GPS location. Nearest landmark, road name or km stone: …", "f112.scrHosp": "The RakshaRide app alerted {h}.", "f112.scrBlood": "Blood group {b}.", "rep.call112First": "Someone badly hurt? Call 112 first, then send this alert.",
    },
    hi: {
      // nearby helper opt-in (public/helper.html)
      "helper.title": "पास के मददगार बनें", "helper.lead": "अगर आपसे 2 किमी के अंदर कोई दुर्घटना अलर्ट आता है, तो यह पेज बताएगा कि वह कितनी दूर है। जाना है या नहीं, यह आप तय करें।", "helper.privacy": "निजता: हम सिर्फ़ आपकी अनुमानित लोकेशन (लगभग 400 मीटर तक गोल की गई), आप प्राथमिक उपचार में प्रशिक्षित हैं या नहीं, और आपका ऑप्ट-इन कब ख़त्म होगा (ज़्यादा से ज़्यादा 12 घंटे) रखते हैं। न नाम, न फ़ोन नंबर, न खाता। आपकी लोकेशन राइडर, परिवार, अस्पताल या आम लोगों को कभी नहीं दिखाई जाती।", "helper.trained": "मैं प्राथमिक उपचार में प्रशिक्षित हूँ", "helper.optIn": "12 घंटे के लिए जुड़ें", "helper.optOut": "अलर्ट अभी बंद करें", "helper.renew": "लोकेशन अपडेट करें और फिर से शुरू करें", "helper.on": "आप {time} तक पास के मददगार हैं।", "helper.off": "आप जुड़े नहीं हैं।", "helper.needLoc": "जुड़ने के लिए लोकेशन की अनुमति दें। सिर्फ़ अनुमानित लोकेशन रखी जाती है।", "helper.locating": "लोकेशन ढूँढ रहे हैं…", "helper.inbox": "आपके पास के अलर्ट", "helper.none": "अभी आपके पास कोई अलर्ट नहीं है। यह पेज खुला रखें; यह नए अलर्ट देखता रहता है।", "helper.notice": "आपसे लगभग {km} किमी दूर सड़क दुर्घटना", "helper.kind.sos": "राइडर के फ़ोन से SOS", "helper.kind.silent": "टक्कर के बाद राइडर का फ़ोन चुप हो गया", "helper.kind.bystander": "किसी राहगीर ने रिपोर्ट किया", "helper.going": "मैं जा रहा/रही हूँ", "helper.goingSent": "धन्यवाद। अस्पताल डेस्क को पता है कि एक मददगार आ रहा है (आप कौन हैं, यह नहीं)।", "helper.dir": "दुर्घटना स्थल का रास्ता", "helper.firstAid": "प्राथमिक उपचार के कदम", "helper.closed": "यह अलर्ट बंद है या एक घंटे से पुराना है।", "helper.call": "अगर आप सबसे पहले पहुँचे हैं, तो पहले 112 पर कॉल करें।", "helper.untested": "यह सुविधा अभी असली मददगारों के साथ परखी नहीं गई है। जाना आपकी मर्ज़ी है: तभी जाएँ जब आपके लिए सुरक्षित हो।", "helper.sim": "सिम्युलेटेड मददगार (जज डेमो)", "helper.cta": "प्राथमिक उपचार में प्रशिक्षित हैं? अपने पास की दुर्घटनाओं के अलर्ट पाएँ", "helper.error": "सर्वर तक नहीं पहुँच सके: {e}", "helper.withdrawn": "अलर्ट बंद हो गए। आपके ऑप्ट-इन की कोई जानकारी नहीं रखी गई।",
      "skip": "मुख्य सामग्री पर जाएँ", "lang.label": "भाषा", "call112": "112 पर कॉल करें", "call108": "108 पर कॉल करें",
      "ride.start": "राइड शुरू करें", "ride.stop": "रोकें", "ride.pocket": "पॉकेट स्क्रीन", "ride.notRiding": "राइड नहीं चल रही", "ride.riding": "राइड चल रही है",
      "ride.checking": "टक्कर की जाँच हो रही है…", "ride.sosSent": "SOS भेजा गया",
      "cd.title": "दुर्घटना का पता चला", "cd.titleSos": "SOS", "cd.titleCheckin": "क्या आप ठीक हैं?", "cd.textCheckin": "एक ज़ोरदार तिरछा झटका लगा, फिर आपकी बाइक रुक गई और तब से नहीं चली। अगर आप ठीक हैं, तो \"मैं ठीक हूँ\" दबाएँ। कोई जवाब न मिलने पर आपकी लोकेशन के साथ अलर्ट सबसे नज़दीकी ट्रॉमा अस्पताल के डेस्क पर जाएगा।", "cd.sayCheckin": "क्या आप ठीक हैं? \"मैं ठीक हूँ\" दबाएँ, नहीं तो SOS भेजा जाएगा।",
      "cd.text": "इसके बाद आपकी लोकेशन के साथ अलर्ट सबसे नज़दीकी ट्रॉमा अस्पताल के डेस्क पर जाएगा, और आपको एक टैप में 112 कॉल और आपके आपातकालीन संपर्क के लिए संदेश मिलेगा।",
      "cd.ok": "मैं ठीक हूँ — रद्द करें", "cd.now": "अभी भेजें",
      "cd.fall": "टक्कर से ठीक पहले आपका फ़ोन {s} सेकंड तक नीचे गिरा। अगर सिर्फ़ फ़ोन गिरा और आप ठीक हैं, तो \"मैं ठीक हूँ\" दबाएँ।",
      "cd.sayStart": "दुर्घटना का पता चला। रद्द करने के लिए \"मैं ठीक हूँ\" दबाएँ।", "cd.sayLeft": "{n} सेकंड में SOS भेजा जाएगा। रद्द करने के लिए \"मैं ठीक हूँ\" दबाएँ।", "cd.left": "{n} सेकंड में SOS",
      "vc.toggle": "आवाज़ से रद्द करें: काउंटडाउन के दौरान दो बार “मैं ठीक हूँ” बोलें (टैप करना भी काम करता है)", "vc.phrase": "मैं ठीक हूँ",
      "vc.listening": "सुन रहे हैं। रद्द करने के लिए दो बार “{p}” बोलें।", "vc.heardOnce": "“{p}” सुना। रद्द करने के लिए एक बार और बोलें।", "vc.cancelled": "आवाज़ से रद्द किया गया।",
      "vc.distress": "मदद की पुकार सुनी। SOS भेजा जाएगा।", "vc.unavailable": "इस ब्राउज़र में आवाज़ से रद्द करना उपलब्ध नहीं है। \"मैं ठीक हूँ\" दबाएँ।",
      "vc.stopped": "आवाज़ से रद्द करना बंद हो गया। \"मैं ठीक हूँ\" दबाएँ।",
      "pk.starting": "शुरू हो रहा है…", "pk.noSensor": "मोशन सेंसर से कोई रीडिंग नहीं: दुर्घटना की पहचान नहीं चल रही", "pk.waiting": "फ़ोन को जेब या माउंट में रखें…",
      "pk.calibrating": "स्थिर रहें: फ़ोन की स्थिति सीखी जा रही है (3 सेकंड)", "pk.checking": "एक टक्कर की जाँच हो रही है…", "pk.watching": "दुर्घटना पर नज़र रखी जा रही है",
      "pk.ready": "तैयार · 15 किमी/घंटा से ऊपर चालू होता है", "pk.keep": "यह स्क्रीन चालू रखें। अगर यह बंद हो जाए या आप दूसरा ऐप खोलें, तो फ़ोन पर दुर्घटना की पहचान रुक जाती है (ब्राउज़र की सीमा)।",
      "pk.holdSos": "SOS के लिए 2 सेकंड दबाए रखें", "pk.holdExit": "ऐप दिखाने के लिए दबाए रखें · या दो उँगलियों से दबाए रखें", "pk.dropTitle": "फ़ोन गिर गया?",
      "pk.dropText": "फ़ोन गिरा, लेकिन आप अभी भी चल रहे हैं। रुकने पर देख लें कि वह सुरक्षित है।", "pk.dropOk": "सब ठीक है",
      "ok.title": "ख़ुशी है कि आप ठीक हैं", "ok.sms": "मेरे संपर्क को मैसेज करें कि मैं ठीक हूँ", "ok.smsFamily": "परिवार को मैसेज करें कि मैं ठीक हूँ", "ok.dismiss": "बंद करें",
      "ok.note": "जब तक आप अपने मैसेजिंग ऐप में भेजें नहीं दबाते, कुछ नहीं भेजा जाता।",
      "sos.back": "‹ राइड ऐप", "sos.firstAid": "प्राथमिक उपचार गाइड ›", "sos.helpComing": "मदद आ रही है", "sos.bySms": "SMS से SOS", "sos.track": "लाइव ट्रैकिंग",
      "sos.sendSms": "SOS SMS भेजें", "sos.imOk": "मैं ठीक हूँ — अस्पताल को बताएँ", "sos.call112sub": "सभी आपात स्थितियाँ (पुलिस, फ़ायर, एम्बुलेंस)", "sos.call108sub": "एम्बुलेंस",
      "sos.callMe": "मेरे आपातकालीन संपर्क को कॉल करें", "sos.noContact": "कोई संपर्क सेव नहीं है: अपनी प्रोफ़ाइल में जोड़ें", "sos.share": "मेरी लाइव लोकेशन भेजें",
      "sos.shareSub": "आप कहाँ हैं, उसका मैप लिंक भेजता है", "sos.shareWait": "अभी लोकेशन ढूँढ रहे हैं… कुछ सेकंड में फिर कोशिश करें",
      "sos.nearest": "सबसे नज़दीकी ट्रॉमा अस्पताल", "sos.finding": "आपकी लोकेशन ढूँढ रहे हैं…", "sos.dir": "रास्ता", "sos.callHosp": "अस्पताल को कॉल करें",
      "sos.forHelper": "जो भी मदद कर रहा है, उसके लिए", "sos.where": "मैं कहाँ हूँ",
      "sos.note": "ऐप एक बार खोलने के बाद यह स्क्रीन बिना इंटरनेट के भी चलती है। कॉल और SMS फ़ोन नेटवर्क से जाते हैं, मोबाइल डेटा से नहीं। ब्राउज़र ख़ुद कॉल नहीं कर सकता, इसलिए हर कॉल के लिए आपको टैप करना होगा। अस्पताल का समय सीधी दूरी का अनुमान है; हमारी सूची के ज़्यादातर फ़ोन नंबर अभी जाँचे नहीं गए हैं, इसलिए 108 पर कॉल करें और अस्पताल का नाम बताएँ।",
      "sos.hospMeta": "{km} किमी · एम्बुलेंस से लगभग {min} मिनट (सीधी दूरी का अनुमान) · ट्रॉमा स्तर {lvl}",
      "sos.lvlAssumed": "(अस्पताल के प्रकार से अनुमानित, जाँचा नहीं गया)", "sos.lvlReported": "(एक समाचार रिपोर्ट से, आधिकारिक सूची से नहीं)",
      "sos.noPhone": "हमारी सूची में कोई जाँचा हुआ फ़ोन नंबर नहीं: 108 पर कॉल करें और इस अस्पताल का नाम बताएँ।", "sos.dirData": "रास्ते के लिए मोबाइल डेटा चाहिए।", "sos.alsoNear": "पास में और भी: {list}।",
      "sos.noList": "अस्पतालों की सूची अभी इस फ़ोन पर नहीं है", "sos.noListNote": "सूची सेव करने के लिए डेटा चालू करके राइड ऐप एक बार खोलें। 108 पर कॉल करें: उन्हें सबसे नज़दीकी ट्रॉमा सेंटर पता है।",
      "sos.noHosp": "हमारी सूची में कोई अस्पताल नहीं", "sos.locNeeded": "सबसे नज़दीकी अस्पताल ढूँढने के लिए लोकेशन चाहिए", "sos.noLoc": "लोकेशन नहीं मिली: {e}",
      "sos.noGeo": "यह ब्राउज़र लोकेशन नहीं देता।", "sos.gpsNow": "अभी का GPS", "sos.lastKnown": "आख़िरी ज्ञात", "sos.minAgo": "{n} मिनट पहले", "sos.justNow": "अभी-अभी",
      "sos.alertSent": "अलर्ट भेजा गया", "sos.alertSentWhen": "अलर्ट भेजा गया {when}", "sos.away": "लगभग {m} मिनट दूर", "sos.suggested": "सुझाया गया अस्पताल: {h}",
      "sos.smsMeta": "डेटा कनेक्शन नहीं था ({when}): SOS आपके संपर्क के लिए SMS में डाला गया। जाँचें कि वह सच में भेजा गया, और 112 पर कॉल करें",
      "sos.stAlerted": "अस्पताल को सूचना दी गई", "sos.stAccepted": "अस्पताल ने स्वीकार किया: वे आपका इंतज़ार कर रहे हैं", "sos.stArrived": "अस्पताल पहुँच गए", "sos.stClosed": "बंद",
      "sos.toldOk": "आपने उन्हें बताया कि आप ठीक हैं", "sos.okNote": "आपने अस्पताल डेस्क को बताया कि आप ठीक हैं। वे फिर भी जाँच के लिए कॉल कर सकते हैं।",
      "sos.okDone": "अस्पताल डेस्क पर अब \"राइडर ठीक है\" दिख रहा है। वे फिर भी जाँच के लिए कॉल कर सकते हैं।",
      "sos.okFail": "अस्पताल डेस्क तक नहीं पहुँच सके। अगर एम्बुलेंस आ रही है, तो 112 पर कॉल करके बताएँ कि आप ठीक हैं।",
      "rep.ctx": "घटनास्थल पर कोई भी", "rep.eyebrow": "कोई ऐप नहीं · कोई लॉगिन नहीं · कोई नाम नहीं", "rep.title": "सड़क पर कोई घायल है।",
      "rep.safe": "पहले ख़ुद सुरक्षित रहें: ट्रैफ़िक से दूर खड़े हों। आपसे नाम नहीं पूछा जाएगा।", "rep.where": "आपकी लोकेशन", "rep.locating": "लोकेशन ढूँढ रहे हैं…",
      "rep.nogps": "लोकेशन बंद है। लोकेशन चालू करें या 112 को पास की जगह बताएँ।",
      "rep.see": "आपको क्या दिख रहा है?", "rep.seeHint": "जो भी तस्वीर मेल खाती है, उस पर टैप करें।", "rep.crash": "दुर्घटना", "rep.bleeding": "बहुत ख़ून बह रहा है",
      "rep.notBreathing": "साँस नहीं ले रहा", "rep.fire": "आग", "rep.howmany": "कितने लोग घायल हैं?", "rep.conscious": "क्या घायल होश में है और बात कर रहा है?",
      "rep.yes": "हाँ", "rep.no": "नहीं", "rep.dk": "पता नहीं", "rep.photo": "घटना की फ़ोटो (ज़रूरी नहीं, अस्पताल की मदद करती है)", "rep.photoBtn": "फ़ोटो लें",
      "rep.send": "अस्पताल को अलर्ट भेजें", "rep.sending": "भेज रहे हैं…", "rep.waitGps": "आपकी लोकेशन का इंतज़ार…", "rep.yourcode": "यह कोड 112 को बताएँ",
      "rep.track": "लाइव स्थिति", "rep.firstaid": "प्राथमिक उपचार", "rep.lawh": "क़ानून आपकी रक्षा करता है",
      "rep.law": "मदद करने पर आप पर कोई केस नहीं होगा (MV Act धारा 134A)। पुलिस या अस्पताल आपका नाम देने के लिए मजबूर नहीं कर सकते, और अस्पताल पैसे नहीं माँग सकता। गोल्डन ऑवर में घायल को अस्पताल पहुँचाने पर राहवीर योजना में ₹25,000 मिल सकते हैं।",
      "rep.script": "\"सड़क दुर्घटना। रक्षाराइड कोड {c}। लोकेशन {lat}, {lon}।\"", "rep.hosp": "{h} को सूचना दे दी गई है (लगभग {m} मिनट दूर)।",
      "rep.err": "भेजा नहीं जा सका ({e})। कृपया अभी 112 पर कॉल करें और ऊपर दी गई लोकेशन पढ़कर बताएँ।", "rep.sent": "अलर्ट भेज दिया गया।",
      "ride.helmetQ": "इस सफ़र में हेलमेट पहना है?", "ride.helmetYes": "हेलमेट पहना है", "ride.helmetNo": "हेलमेट नहीं", "ride.helmetNote": "SOS के साथ भेजा जाता है ताकि ट्रॉमा टीम को पता रहे। अगली सवारी पर फिर पूछा जाएगा; बदलने के लिए फिर टैप करें।", "rep.helmet": "क्या घायल सवार ने हेलमेट पहना है?", "rep.helmetDk": "पता नहीं चल रहा",
      // hospital routing: nearer hospitals passed over, re-routing, desk capability status (lib/triage.js, lib/requests.js)
      "route.skippedHead": "पास के जो अस्पताल छोड़े गए", "route.skipRow": "{name}, लगभग {min} मिनट: {why}", "route.skip.level": "इस चोट के लिए ट्रॉमा स्तर कम है", "route.skip.level_unknown": "ट्रॉमा स्तर अज्ञात", "route.skip.caveat": "काम न करने की सूचना (तारीख वाली ऑडिट या समाचार रिपोर्ट)", "route.skip.unavailable": "डेस्क ने ज़रूरी सेवा उपलब्ध नहीं बताई (CT, ICU या ऑपरेशन थिएटर)", "route.skip.higher_level": "5 मिनट के भीतर ऊँचे ट्रॉमा स्तर का अस्पताल है", "route.skip.rahat": "PM-RAHAT मुफ़्त इलाज वाला ट्रॉमा सेंटर बस कुछ मिनट और दूर है", "route.skip.diverting": "डेस्क मरीज़ों को दूसरी जगह भेज रहा है", "route.moved": "{from} से {to} भेजा गया: {from} ने {what} उपलब्ध नहीं बताया।", "route.movedNone": "{from} ने {what} उपलब्ध नहीं बताया और पूछने के लिए कोई और सक्षम अस्पताल नहीं बचा। 108 या 112 पर कॉल करें।", "route.advice": "यह 108 और अस्पताल डेस्क के लिए सलाह है; एम्बुलेंस कहाँ जाएगी, यह 108 डिस्पैच तय करता है।", "desk.notAvailable": "अभी उपलब्ध नहीं:", "desk.cap.ct": "CT", "desk.cap.icu": "ICU", "desk.cap.ot": "ऑपरेशन थिएटर", "desk.notAvailableNote": "कोई सेवा उपलब्ध नहीं बताने पर, जिस मरीज़ को उसकी ज़रूरत है उसका अलर्ट अगले सक्षम अस्पताल को चला जाता है।", "desk.withdrawn": "आपने {what} उपलब्ध नहीं बताया; अलर्ट अगले सक्षम अस्पताल को भेजा गया।", "desk.caveat": "डेटा चेतावनी", "desk.empanelLead": "PM-JAY / GJAY सूचीबद्धता: संकेत, पुष्टि नहीं",
      // 112 fallback on the rider's SOS result (lib/call112.js) and the bystander report page
      "f112.title": "मदद ने अभी तक कॉल नहीं किया? 112 पर कॉल करें", "f112.sms112": "112 को मेरी लोकेशन SMS करें", "f112.smsContact": "मेरे संपर्क को मेरी लोकेशन SMS करें", "f112.readOut": "कॉल पर यह पढ़कर सुनाएँ", "f112.note": "आपके टैप किए बिना न कॉल लगेगी, न SMS जाएगा। SMS से कॉल तेज़ है। 112 SMS को भी अपने माध्यमों में गिनाता है (112.gov.in); हमने ओडिशा में 112 पर SMS आज़माकर नहीं देखा है।", "f112.scrCrash": "सड़क दुर्घटना। एक दोपहिया सवार घायल है।", "f112.scrWhere": "लोकेशन {lat}, {lon}।", "f112.scrWhereNone": "GPS लोकेशन नहीं है। पास का निशान, सड़क का नाम या किलोमीटर पत्थर: …", "f112.scrHosp": "रक्षाराइड ऐप ने {h} को सूचना दी है।", "f112.scrBlood": "ब्लड ग्रुप {b}।", "rep.call112First": "कोई गंभीर रूप से घायल है? पहले 112 पर कॉल करें, फिर यह अलर्ट भेजें।",
    },
    or: {
      // nearby helper opt-in (public/helper.html)
      "helper.title": "ପାଖରେ ଥିବା ସାହାଯ୍ୟକାରୀ ହୁଅନ୍ତୁ", "helper.lead": "ଯଦି ଆପଣଙ୍କଠାରୁ 2 କିମି ଭିତରେ କୌଣସି ଦୁର୍ଘଟଣା ଆଲର୍ଟ ଆସେ, ଏହି ପୃଷ୍ଠା ଜଣାଇବ ତାହା କେତେ ଦୂର। ଯିବେ କି ନାହିଁ, ଆପଣ ସ୍ଥିର କରନ୍ତୁ।", "helper.privacy": "ଗୋପନୀୟତା: ଆମେ କେବଳ ଆପଣଙ୍କ ଆନୁମାନିକ ସ୍ଥାନ (ପ୍ରାୟ 400 ମିଟରକୁ ଗୋଲ କରାଯାଇଥିବା), ଆପଣ ପ୍ରାଥମିକ ଚିକିତ୍ସାରେ ତାଲିମପ୍ରାପ୍ତ କି ନାହିଁ, ଏବଂ ଆପଣଙ୍କ ଅପ୍ଟ-ଇନ କେବେ ଶେଷ ହେବ (ଅଧିକରୁ ଅଧିକ 12 ଘଣ୍ଟା) ରଖୁ। ନାମ ନାହିଁ, ଫୋନ ନମ୍ବର ନାହିଁ, ଆକାଉଣ୍ଟ ନାହିଁ। ଆପଣଙ୍କ ସ୍ଥାନ ଆରୋହୀ, ପରିବାର, ହସପିଟାଲ କିମ୍ବା ସାଧାରଣଙ୍କୁ କେବେ ଦେଖାଯାଏ ନାହିଁ।", "helper.trained": "ମୁଁ ପ୍ରାଥମିକ ଚିକିତ୍ସାରେ ତାଲିମପ୍ରାପ୍ତ", "helper.optIn": "12 ଘଣ୍ଟା ପାଇଁ ଯୋଗ ଦିଅନ୍ତୁ", "helper.optOut": "ବର୍ତ୍ତମାନ ଆଲର୍ଟ ବନ୍ଦ କରନ୍ତୁ", "helper.renew": "ମୋ ସ୍ଥାନ ଅପଡେଟ କରି ପୁଣି ଆରମ୍ଭ କରନ୍ତୁ", "helper.on": "ଆପଣ {time} ପର୍ଯ୍ୟନ୍ତ ପାଖରେ ଥିବା ସାହାଯ୍ୟକାରୀ।", "helper.off": "ଆପଣ ଯୋଗ ଦେଇନାହାନ୍ତି।", "helper.needLoc": "ଯୋଗ ଦେବା ପାଇଁ ସ୍ଥାନର ଅନୁମତି ଦିଅନ୍ତୁ। କେବଳ ଆନୁମାନିକ ସ୍ଥାନ ରଖାଯାଏ।", "helper.locating": "ଆପଣଙ୍କ ସ୍ଥାନ ଖୋଜୁଛି…", "helper.inbox": "ଆପଣଙ୍କ ପାଖରେ ଆଲର୍ଟ", "helper.none": "ଏପର୍ଯ୍ୟନ୍ତ ଆପଣଙ୍କ ପାଖରେ କୌଣସି ଆଲର୍ଟ ନାହିଁ। ଏହି ପୃଷ୍ଠା ଖୋଲା ରଖନ୍ତୁ; ଏହା ନୂଆ ଆଲର୍ଟ ଯାଞ୍ଚ କରେ।", "helper.notice": "ଆପଣଙ୍କଠାରୁ ପ୍ରାୟ {km} କିମି ଦୂରରେ ସଡ଼କ ଦୁର୍ଘଟଣା", "helper.kind.sos": "ଆରୋହୀଙ୍କ ଫୋନରୁ SOS", "helper.kind.silent": "ଧକ୍କା ପରେ ଆରୋହୀଙ୍କ ଫୋନ ନୀରବ ହୋଇଗଲା", "helper.kind.bystander": "ଜଣେ ପଥଚାରୀ ରିପୋର୍ଟ କଲେ", "helper.going": "ମୁଁ ଯାଉଛି", "helper.goingSent": "ଧନ୍ୟବାଦ। ହସପିଟାଲ ଡେସ୍କ ଜାଣେ ଜଣେ ସାହାଯ୍ୟକାରୀ ଆସୁଛନ୍ତି (ଆପଣ କିଏ ତାହା ନୁହେଁ)।", "helper.dir": "ଦୁର୍ଘଟଣା ସ୍ଥାନକୁ ରାସ୍ତା", "helper.firstAid": "ପ୍ରାଥମିକ ଚିକିତ୍ସାର ପଦକ୍ଷେପ", "helper.closed": "ଏହି ଆଲର୍ଟ ବନ୍ଦ ହୋଇଛି କିମ୍ବା ଏକ ଘଣ୍ଟାରୁ ପୁରୁଣା।", "helper.call": "ଯଦି ଆପଣ ପ୍ରଥମେ ପହଞ୍ଚିଛନ୍ତି, ପ୍ରଥମେ 112 କୁ କଲ କରନ୍ତୁ।", "helper.untested": "ଏହି ସୁବିଧା ଏପର୍ଯ୍ୟନ୍ତ ପ୍ରକୃତ ସାହାଯ୍ୟକାରୀଙ୍କ ସହ ପରୀକ୍ଷା କରାଯାଇନାହିଁ। ଯିବା ଆପଣଙ୍କ ଇଚ୍ଛା: କେବଳ ସୁରକ୍ଷିତ ହେଲେ ଯାଆନ୍ତୁ।", "helper.sim": "ସିମୁଲେଟେଡ ସାହାଯ୍ୟକାରୀ (ଜଜ ଡେମୋ)", "helper.cta": "ପ୍ରାଥମିକ ଚିକିତ୍ସାରେ ତାଲିମପ୍ରାପ୍ତ? ଆପଣଙ୍କ ପାଖରେ ଦୁର୍ଘଟଣାର ଆଲର୍ଟ ପାଆନ୍ତୁ", "helper.error": "ସର୍ଭର ସହ ଯୋଗାଯୋଗ ହେଲା ନାହିଁ: {e}", "helper.withdrawn": "ଆଲର୍ଟ ବନ୍ଦ ହେଲା। ଆପଣଙ୍କ ଅପ୍ଟ-ଇନର କୌଣସି ତଥ୍ୟ ରଖାଯାଇନାହିଁ।",
      "skip": "ମୁଖ୍ୟ ବିଷୟବସ୍ତୁକୁ ଯାଆନ୍ତୁ", "lang.label": "ଭାଷା", "call112": "112କୁ କଲ୍ କରନ୍ତୁ", "call108": "108କୁ କଲ୍ କରନ୍ତୁ",
      "ride.start": "ଯାତ୍ରା ଆରମ୍ଭ କରନ୍ତୁ", "ride.stop": "ବନ୍ଦ କରନ୍ତୁ", "ride.pocket": "ପକେଟ୍ ସ୍କ୍ରିନ୍", "ride.notRiding": "ଯାତ୍ରା ଚାଲୁନାହିଁ", "ride.riding": "ଯାତ୍ରା ଚାଲିଛି",
      "ride.checking": "ଧକ୍କା ଯାଞ୍ଚ ହେଉଛି…", "ride.sosSent": "SOS ପଠାଯାଇଛି",
      "cd.title": "ଦୁର୍ଘଟଣା ଚିହ୍ନଟ ହେଲା", "cd.titleSos": "SOS", "cd.titleCheckin": "ଆପଣ ଠିକ୍ ଅଛନ୍ତି କି?", "cd.textCheckin": "ଏକ ଜୋରଦାର ପାର୍ଶ୍ୱ ଧକ୍କା ଲାଗିଲା, ତା’ପରେ ଆପଣଙ୍କ ବାଇକ୍ ଅଟକିଗଲା ଓ ଆଉ ଚାଲିନାହିଁ। ଯଦି ଆପଣ ଠିକ୍ ଅଛନ୍ତି, ତେବେ \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ। କେହି ଉତ୍ତର ନଦେଲେ, ଆପଣଙ୍କ ଲୋକେସନ୍ ସହ ଆଲର୍ଟ ନିକଟତମ ଟ୍ରମା ହସପିଟାଲ୍ ଡେସ୍କକୁ ଯିବ।", "cd.sayCheckin": "ଆପଣ ଠିକ୍ ଅଛନ୍ତି କି? \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ, ନଚେତ୍ SOS ପଠାଯିବ।",
      "cd.text": "ତା’ପରେ ଆପଣଙ୍କ ଲୋକେସନ୍ ସହ ଆଲର୍ଟ ନିକଟତମ ଟ୍ରମା ହସପିଟାଲ୍ ଡେସ୍କକୁ ଯିବ, ଏବଂ ଆପଣ ଗୋଟିଏ ଟ୍ୟାପରେ 112 କଲ୍ ଓ ଆପଣଙ୍କ ଜରୁରୀ ସମ୍ପର୍କକୁ ମେସେଜ୍ ପାଇବେ।",
      "cd.ok": "ମୁଁ ଠିକ୍ ଅଛି — ବାତିଲ୍ କରନ୍ତୁ", "cd.now": "ବର୍ତ୍ତମାନ ପଠାନ୍ତୁ",
      "cd.fall": "ଧକ୍କା ପୂର୍ବରୁ ଆପଣଙ୍କ ଫୋନ୍ {s} ସେକେଣ୍ଡ ଧରି ତଳକୁ ଖସିଲା। ଯଦି କେବଳ ଫୋନ୍ ଖସିଛି ଓ ଆପଣ ଠିକ୍ ଅଛନ୍ତି, ତେବେ \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ।",
      "cd.sayStart": "ଦୁର୍ଘଟଣା ଚିହ୍ନଟ ହେଲା। ବାତିଲ୍ କରିବାକୁ \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ।", "cd.sayLeft": "{n} ସେକେଣ୍ଡରେ SOS ପଠାଯିବ। ବାତିଲ୍ କରିବାକୁ \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ।", "cd.left": "{n} ସେକେଣ୍ଡରେ SOS",
      "vc.toggle": "ସ୍ୱରରେ ବାତିଲ୍: କାଉଣ୍ଟଡାଉନ୍ ସମୟରେ ଦୁଇଥର “ମୁଁ ଠିକ୍ ଅଛି” କୁହନ୍ତୁ (ଟ୍ୟାପ୍ ମଧ୍ୟ କାମ କରେ)", "vc.phrase": "ମୁଁ ଠିକ୍ ଅଛି",
      "vc.listening": "ଶୁଣୁଛି। ବାତିଲ୍ କରିବାକୁ ଦୁଇଥର “{p}” କୁହନ୍ତୁ।", "vc.heardOnce": "“{p}” ଶୁଣିଲି। ବାତିଲ୍ କରିବାକୁ ଆଉ ଥରେ କୁହନ୍ତୁ।", "vc.cancelled": "ସ୍ୱରରେ ବାତିଲ୍ ହେଲା।",
      "vc.distress": "ସାହାଯ୍ୟ ପାଇଁ ଡାକ ଶୁଣିଲି। SOS ପଠାଯିବ।", "vc.unavailable": "ଏହି ବ୍ରାଉଜରରେ ସ୍ୱରରେ ବାତିଲ୍ ଉପଲବ୍ଧ ନାହିଁ। \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ।",
      "vc.stopped": "ସ୍ୱରରେ ବାତିଲ୍ ବନ୍ଦ ହୋଇଗଲା। \"ମୁଁ ଠିକ୍ ଅଛି\" ଦବାନ୍ତୁ।",
      "pk.starting": "ଆରମ୍ଭ ହେଉଛି…", "pk.noSensor": "ମୋସନ୍ ସେନ୍ସରରୁ କୌଣସି ରିଡିଂ ନାହିଁ: ଦୁର୍ଘଟଣା ଚିହ୍ନଟ ଚାଲୁନାହିଁ", "pk.waiting": "ଫୋନ୍‌କୁ ପକେଟ୍ ବା ମାଉଣ୍ଟରେ ରଖନ୍ତୁ…",
      "pk.calibrating": "ସ୍ଥିର ରୁହନ୍ତୁ: ଫୋନ୍ କିପରି ରହିଛି ଶିଖୁଛି (3 ସେକେଣ୍ଡ)", "pk.checking": "ଏକ ଧକ୍କା ଯାଞ୍ଚ ହେଉଛି…", "pk.watching": "ଦୁର୍ଘଟଣା ପାଇଁ ନଜର ରଖାଯାଉଛି",
      "pk.ready": "ପ୍ରସ୍ତୁତ · 15 କିମି/ଘଣ୍ଟା ଉପରେ ଚାଲୁ ହୁଏ", "pk.keep": "ଏହି ସ୍କ୍ରିନ୍ ଚାଲୁ ରଖନ୍ତୁ। ଏହା ବନ୍ଦ ହେଲେ ବା ଆପଣ ଅନ୍ୟ ଆପ୍ ଖୋଲିଲେ, ଫୋନ୍‌ରେ ଦୁର୍ଘଟଣା ଚିହ୍ନଟ ବନ୍ଦ ହୋଇଯାଏ (ବ୍ରାଉଜର ସୀମା)।",
      "pk.holdSos": "SOS ପାଇଁ 2 ସେକେଣ୍ଡ ଦବାଇ ରଖନ୍ତୁ", "pk.holdExit": "ଆପ୍ ଦେଖିବାକୁ ଦବାଇ ରଖନ୍ତୁ · କିମ୍ବା ଦୁଇ ଆଙ୍ଗୁଠିରେ ଦବାଇ ରଖନ୍ତୁ", "pk.dropTitle": "ଫୋନ୍ ଖସିଗଲା କି?",
      "pk.dropText": "ଫୋନ୍ ଖସିଲା, କିନ୍ତୁ ଆପଣ ଏବେ ବି ଚାଲୁଛନ୍ତି। ଅଟକିଲେ ଦେଖନ୍ତୁ ଏହା ସୁରକ୍ଷିତ ଅଛି କି।", "pk.dropOk": "ସବୁ ଠିକ୍ ଅଛି",
      "ok.title": "ଆପଣ ଠିକ୍ ଅଛନ୍ତି ଜାଣି ଖୁସି", "ok.sms": "ମୋ ସମ୍ପର୍କକୁ ମେସେଜ୍ କରନ୍ତୁ ଯେ ମୁଁ ଠିକ୍ ଅଛି", "ok.smsFamily": "ପରିବାରକୁ ମେସେଜ୍ କରନ୍ତୁ ଯେ ମୁଁ ଠିକ୍ ଅଛି", "ok.dismiss": "ବନ୍ଦ କରନ୍ତୁ",
      "ok.note": "ଆପଣ ନିଜ ମେସେଜିଂ ଆପ୍‌ରେ ପଠାନ୍ତୁ ନ ଦବାଇବା ପର୍ଯ୍ୟନ୍ତ କିଛି ପଠାଯାଏ ନାହିଁ।",
      "sos.back": "‹ ରାଇଡ୍ ଆପ୍", "sos.firstAid": "ପ୍ରାଥମିକ ଚିକିତ୍ସା ଗାଇଡ୍ ›", "sos.helpComing": "ସାହାଯ୍ୟ ଆସୁଛି", "sos.bySms": "SMS ଦ୍ୱାରା SOS", "sos.track": "ଲାଇଭ୍ ଟ୍ରାକିଂ",
      "sos.sendSms": "SOS SMS ପଠାନ୍ତୁ", "sos.imOk": "ମୁଁ ଠିକ୍ ଅଛି — ହସପିଟାଲକୁ ଜଣାନ୍ତୁ", "sos.call112sub": "ସମସ୍ତ ଜରୁରୀ ସ୍ଥିତି (ପୋଲିସ୍, ଅଗ୍ନିଶମ, ଆମ୍ବୁଲାନ୍ସ)", "sos.call108sub": "ଆମ୍ବୁଲାନ୍ସ",
      "sos.callMe": "ମୋ ଜରୁରୀ ସମ୍ପର୍କକୁ କଲ୍ କରନ୍ତୁ", "sos.noContact": "କୌଣସି ସମ୍ପର୍କ ସେଭ୍ ହୋଇନାହିଁ: ଆପଣଙ୍କ ପ୍ରୋଫାଇଲରେ ଯୋଡନ୍ତୁ", "sos.share": "ମୋ ଲାଇଭ୍ ଲୋକେସନ୍ ସେୟାର୍ କରନ୍ତୁ",
      "sos.shareSub": "ଆପଣ କେଉଁଠି ଅଛନ୍ତି ତାହାର ମ୍ୟାପ୍ ଲିଙ୍କ ପଠାଏ", "sos.shareWait": "ଏବେ ବି ଲୋକେସନ୍ ଖୋଜୁଛି… କିଛି ସେକେଣ୍ଡ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ",
      "sos.nearest": "ନିକଟତମ ଟ୍ରମା ହସପିଟାଲ୍", "sos.finding": "ଆପଣଙ୍କ ଲୋକେସନ୍ ଖୋଜୁଛି…", "sos.dir": "ରାସ୍ତା", "sos.callHosp": "ହସପିଟାଲକୁ କଲ୍ କରନ୍ତୁ",
      "sos.forHelper": "ଯିଏ ସାହାଯ୍ୟ କରୁଛନ୍ତି ତାଙ୍କ ପାଇଁ", "sos.where": "ମୁଁ କେଉଁଠି ଅଛି",
      "sos.note": "ଆପ୍ ଥରେ ଖୋଲିବା ପରେ ଏହି ସ୍କ୍ରିନ୍ ଇଣ୍ଟରନେଟ୍ ବିନା ମଧ୍ୟ କାମ କରେ। କଲ୍ ଓ SMS ଫୋନ୍ ନେଟୱାର୍କ ଦ୍ୱାରା ଯାଏ, ମୋବାଇଲ୍ ଡାଟା ଦ୍ୱାରା ନୁହେଁ। ବ୍ରାଉଜର ନିଜେ କଲ୍ କରିପାରେ ନାହିଁ, ତେଣୁ ପ୍ରତ୍ୟେକ କଲ୍ ପାଇଁ ଆପଣଙ୍କୁ ଟ୍ୟାପ୍ କରିବାକୁ ପଡ଼ିବ। ହସପିଟାଲ ସମୟ ସିଧା ଦୂରତାର ଆକଳନ; ଆମ ତାଲିକାର ଅଧିକାଂଶ ଫୋନ୍ ନମ୍ବର ଏପର୍ଯ୍ୟନ୍ତ ଯାଞ୍ଚ ହୋଇନାହିଁ, ତେଣୁ 108କୁ କଲ୍ କରି ହସପିଟାଲର ନାମ କୁହନ୍ତୁ।",
      "sos.hospMeta": "{km} କିମି · ଆମ୍ବୁଲାନ୍ସରେ ପ୍ରାୟ {min} ମିନିଟ୍ (ସିଧା ଦୂରତାର ଆକଳନ) · ଟ୍ରମା ସ୍ତର {lvl}",
      "sos.lvlAssumed": "(ହସପିଟାଲର ପ୍ରକାରରୁ ଅନୁମାନିତ, ଯାଞ୍ଚ ହୋଇନାହିଁ)", "sos.lvlReported": "(ଏକ ସମ୍ବାଦ ରିପୋର୍ଟରୁ, ସରକାରୀ ତାଲିକାରୁ ନୁହେଁ)",
      "sos.noPhone": "ଆମ ତାଲିକାରେ ଯାଞ୍ଚ ହୋଇଥିବା ଫୋନ୍ ନମ୍ବର ନାହିଁ: 108କୁ କଲ୍ କରି ଏହି ହସପିଟାଲର ନାମ କୁହନ୍ତୁ।", "sos.dirData": "ରାସ୍ତା ପାଇଁ ମୋବାଇଲ୍ ଡାଟା ଦରକାର।", "sos.alsoNear": "ପାଖରେ ଆହୁରି: {list}।",
      "sos.noList": "ହସପିଟାଲ ତାଲିକା ଏପର୍ଯ୍ୟନ୍ତ ଏହି ଫୋନ୍‌ରେ ନାହିଁ", "sos.noListNote": "ତାଲିକା ସେଭ୍ କରିବାକୁ ଡାଟା ସହ ରାଇଡ୍ ଆପ୍ ଥରେ ଖୋଲନ୍ତୁ। 108କୁ କଲ୍ କରନ୍ତୁ: ସେମାନେ ନିକଟତମ ଟ୍ରମା ସେଣ୍ଟର ଜାଣନ୍ତି।",
      "sos.noHosp": "ଆମ ତାଲିକାରେ କୌଣସି ହସପିଟାଲ ନାହିଁ", "sos.locNeeded": "ନିକଟତମ ହସପିଟାଲ ଖୋଜିବାକୁ ଲୋକେସନ୍ ଦରକାର", "sos.noLoc": "ଲୋକେସନ୍ ନାହିଁ: {e}",
      "sos.noGeo": "ଏହି ବ୍ରାଉଜର ଲୋକେସନ୍ ଦିଏ ନାହିଁ।", "sos.gpsNow": "ବର୍ତ୍ତମାନର GPS", "sos.lastKnown": "ଶେଷ ଜଣା", "sos.minAgo": "{n} ମିନିଟ୍ ପୂର୍ବରୁ", "sos.justNow": "ଏଇମାତ୍ର",
      "sos.alertSent": "ଆଲର୍ଟ ପଠାଯାଇଛି", "sos.alertSentWhen": "ଆଲର୍ଟ ପଠାଯାଇଛି {when}", "sos.away": "ପ୍ରାୟ {m} ମିନିଟ୍ ଦୂର", "sos.suggested": "ପରାମର୍ଶିତ ହସପିଟାଲ: {h}",
      "sos.smsMeta": "ଡାଟା ସଂଯୋଗ ନଥିଲା ({when}): SOS ଆପଣଙ୍କ ସମ୍ପର୍କ ପାଇଁ ଏକ SMSରେ ଗଲା। ଏହା ପ୍ରକୃତରେ ପଠାଯାଇଛି କି ଯାଞ୍ଚ କରନ୍ତୁ, ଏବଂ 112କୁ କଲ୍ କରନ୍ତୁ",
      "sos.stAlerted": "ହସପିଟାଲକୁ ଜଣାଯାଇଛି", "sos.stAccepted": "ହସପିଟାଲ ଗ୍ରହଣ କଲା: ସେମାନେ ଆପଣଙ୍କୁ ଅପେକ୍ଷା କରୁଛନ୍ତି", "sos.stArrived": "ହସପିଟାଲରେ ପହଞ୍ଚିଛନ୍ତି", "sos.stClosed": "ବନ୍ଦ",
      "sos.toldOk": "ଆପଣ ସେମାନଙ୍କୁ କହିଛନ୍ତି ଯେ ଆପଣ ଠିକ୍ ଅଛନ୍ତି", "sos.okNote": "ଆପଣ ହସପିଟାଲ ଡେସ୍କକୁ କହିଛନ୍ତି ଯେ ଆପଣ ଠିକ୍ ଅଛନ୍ତି। ସେମାନେ ତଥାପି ଯାଞ୍ଚ ପାଇଁ କଲ୍ କରିପାରନ୍ତି।",
      "sos.okDone": "ହସପିଟାଲ ଡେସ୍କରେ ଏବେ \"ଆରୋହୀ ଠିକ୍ ଅଛନ୍ତି\" ଦେଖାଉଛି। ସେମାନେ ତଥାପି ଯାଞ୍ଚ ପାଇଁ କଲ୍ କରିପାରନ୍ତି।",
      "sos.okFail": "ହସପିଟାଲ ଡେସ୍କ ସହ ଯୋଗାଯୋଗ ହୋଇପାରିଲା ନାହିଁ। ଯଦି ଆମ୍ବୁଲାନ୍ସ ଆସୁଛି, 112କୁ କଲ୍ କରି କୁହନ୍ତୁ ଯେ ଆପଣ ଠିକ୍ ଅଛନ୍ତି।",
      "rep.ctx": "ଘଟଣାସ୍ଥଳରେ ଯେ କେହି", "rep.eyebrow": "ଆପ୍ ନାହିଁ · ଲଗଇନ୍ ନାହିଁ · ନାମ ନାହିଁ", "rep.title": "ରାସ୍ତାରେ କେହି ଆହତ ହୋଇଛନ୍ତି।",
      "rep.safe": "ପ୍ରଥମେ ନିଜେ ସୁରକ୍ଷିତ ରୁହନ୍ତୁ: ଟ୍ରାଫିକରୁ ଦୂରରେ ଠିଆ ହୁଅନ୍ତୁ। ଆପଣଙ୍କ ନାମ ପଚରାଯିବ ନାହିଁ।", "rep.where": "ଆପଣଙ୍କ ଲୋକେସନ୍", "rep.locating": "ଆପଣଙ୍କ ଲୋକେସନ୍ ଖୋଜୁଛି…",
      "rep.nogps": "ଲୋକେସନ୍ ବନ୍ଦ ଅଛି। ଲୋକେସନ୍ ଅନୁମତି ଦିଅନ୍ତୁ, କିମ୍ବା 112କୁ ନିକଟସ୍ଥ ଚିହ୍ନ କୁହନ୍ତୁ।",
      "rep.see": "ଆପଣ କ’ଣ ଦେଖୁଛନ୍ତି?", "rep.seeHint": "ଯେଉଁ ଛବି ମେଳ ଖାଉଛି ସେଥିରେ ଟ୍ୟାପ୍ କରନ୍ତୁ।", "rep.crash": "ଦୁର୍ଘଟଣା", "rep.bleeding": "ଅଧିକ ରକ୍ତସ୍ରାବ",
      "rep.notBreathing": "ନିଶ୍ୱାସ ନେଉନାହାନ୍ତି", "rep.fire": "ନିଆଁ", "rep.howmany": "କେତେ ଜଣ ଆହତ?", "rep.conscious": "ଆହତ ବ୍ୟକ୍ତି ଜାଗ୍ରତ ଅଛନ୍ତି ଓ କଥା ହେଉଛନ୍ତି କି?",
      "rep.yes": "ହଁ", "rep.no": "ନା", "rep.dk": "ଜାଣିନାହିଁ", "rep.photo": "ଘଟଣାସ୍ଥଳର ଫଟୋ (ବାଧ୍ୟତାମୂଳକ ନୁହେଁ, ହସପିଟାଲକୁ ସାହାଯ୍ୟ କରେ)", "rep.photoBtn": "ଫଟୋ ନିଅନ୍ତୁ",
      "rep.send": "ହସପିଟାଲକୁ ଆଲର୍ଟ ପଠାନ୍ତୁ", "rep.sending": "ପଠାଉଛି…", "rep.waitGps": "ଆପଣଙ୍କ ଲୋକେସନ୍ ପାଇଁ ଅପେକ୍ଷା…", "rep.yourcode": "ଏହି କୋଡ୍ 112କୁ ପଢ଼ି ଶୁଣାନ୍ତୁ",
      "rep.track": "ଲାଇଭ୍ ସ୍ଥିତି", "rep.firstaid": "ପ୍ରାଥମିକ ଚିକିତ୍ସା ପଦକ୍ଷେପ", "rep.lawh": "ଆଇନ ଆପଣଙ୍କୁ ସୁରକ୍ଷା ଦିଏ",
      "rep.law": "ସାହାଯ୍ୟ କରିବା ପାଇଁ ଆପଣଙ୍କ ବିରୁଦ୍ଧରେ କୌଣସି ମାମଲା ହେବ ନାହିଁ (MV Act ଧାରା 134A)। ପୋଲିସ୍ ବା ହସପିଟାଲ ଆପଣଙ୍କୁ ନାମ ଦେବାକୁ ବାଧ୍ୟ କରିପାରିବେ ନାହିଁ, ଏବଂ ହସପିଟାଲ ଆପଣଙ୍କଠାରୁ ଟଙ୍କା ମାଗିପାରିବ ନାହିଁ। ଗୋଲ୍ଡେନ୍ ଆୱାରରେ ଆହତଙ୍କୁ ହସପିଟାଲ ନେଲେ ରାହବୀର ଯୋଜନାରେ ₹25,000 ପାଇପାରିବେ।",
      "rep.script": "\"ସଡ଼କ ଦୁର୍ଘଟଣା। ରକ୍ଷାରାଇଡ୍ କୋଡ୍ {c}। ଲୋକେସନ୍ {lat}, {lon}।\"", "rep.hosp": "{h}କୁ ଜଣାଯାଇଛି (ପ୍ରାୟ {m} ମିନିଟ୍ ଦୂର)।",
      "rep.err": "ପଠାଯାଇପାରିଲା ନାହିଁ ({e})। ଦୟାକରି ଏବେ 112କୁ କଲ୍ କରି ଉପରେ ଥିବା ଲୋକେସନ୍ ପଢ଼ି ଶୁଣାନ୍ତୁ।", "rep.sent": "ଆଲର୍ଟ ପଠାଯାଇଛି।",
      "ride.helmetQ": "ଏହି ଯାତ୍ରାରେ ହେଲମେଟ ପିନ୍ଧିଛନ୍ତି କି?", "ride.helmetYes": "ହେଲମେଟ ପିନ୍ଧିଛି", "ride.helmetNo": "ହେଲମେଟ ନାହିଁ", "ride.helmetNote": "SOS ସହିତ ପଠାଯାଏ ଯାହାଦ୍ୱାରା ଟ୍ରମା ଟିମ୍ ଜାଣିବେ। ପରବର୍ତ୍ତୀ ଯାତ୍ରାରେ ପୁଣି ପଚରାଯିବ; ବଦଳାଇବାକୁ ପୁଣି ଟ୍ୟାପ୍ କରନ୍ତୁ।", "rep.helmet": "ଆହତ ଚାଳକ ହେଲମେଟ ପିନ୍ଧିଛନ୍ତି କି?", "rep.helmetDk": "କହିହେଉନାହିଁ",
      // hospital routing: nearer hospitals passed over, re-routing, desk capability status (lib/triage.js, lib/requests.js)
      "route.skippedHead": "ପାଖର ଯେଉଁ ହସ୍ପିଟାଲ ଛଡ଼ାଗଲା", "route.skipRow": "{name}, ପ୍ରାୟ {min} ମିନିଟ: {why}", "route.skip.level": "ଏହି ଆଘାତ ପାଇଁ ଟ୍ରମା ସ୍ତର କମ୍", "route.skip.level_unknown": "ଟ୍ରମା ସ୍ତର ଜଣା ନାହିଁ", "route.skip.caveat": "କାମ କରୁନଥିବା ସୂଚନା (ତାରିଖ ସହ ଅଡିଟ୍ ବା ଖବର ରିପୋର୍ଟ)", "route.skip.unavailable": "ଡେସ୍କ ଦରକାରୀ ସେବା ଉପଲବ୍ଧ ନାହିଁ ବୋଲି ଜଣାଇଛି (CT, ICU ବା ଅପରେସନ ଥିଏଟର)", "route.skip.higher_level": "5 ମିନିଟ ଭିତରେ ଉଚ୍ଚ ଟ୍ରମା ସ୍ତରର ହସ୍ପିଟାଲ ଅଛି", "route.skip.rahat": "PM-RAHAT ମାଗଣା ଚିକିତ୍ସା ଟ୍ରମା ସେଣ୍ଟର କିଛି ମିନିଟ ଅଧିକ ଦୂରରେ", "route.skip.diverting": "ଡେସ୍କ ରୋଗୀଙ୍କୁ ଅନ୍ୟତ୍ର ପଠାଉଛି", "route.moved": "{from}ରୁ {to}କୁ ପଠାଗଲା: {from} {what} ଉପଲବ୍ଧ ନାହିଁ ବୋଲି ଜଣାଇଲା।", "route.movedNone": "{from} {what} ଉପଲବ୍ଧ ନାହିଁ ବୋଲି ଜଣାଇଲା ଏବଂ ପଚାରିବାକୁ ଆଉ କୌଣସି ସକ୍ଷମ ହସ୍ପିଟାଲ ନାହିଁ। 108 ବା 112କୁ କଲ୍ କରନ୍ତୁ।", "route.advice": "ଏହା 108 ଓ ହସ୍ପିଟାଲ ଡେସ୍କ ପାଇଁ ପରାମର୍ଶ; ଆମ୍ବୁଲାନ୍ସ କେଉଁଠି ଯିବ ତାହା 108 ଡିସପ୍ୟାଚ୍ ସ୍ଥିର କରେ।", "desk.notAvailable": "ବର୍ତ୍ତମାନ ଉପଲବ୍ଧ ନାହିଁ:", "desk.cap.ct": "CT", "desk.cap.icu": "ICU", "desk.cap.ot": "ଅପରେସନ ଥିଏଟର", "desk.notAvailableNote": "କୌଣସି ସେବା ଉପଲବ୍ଧ ନାହିଁ ବୋଲି ଚିହ୍ନଟ କଲେ, ଯେଉଁ ରୋଗୀଙ୍କୁ ତାହା ଦରକାର ତାଙ୍କ ଆଲର୍ଟ ପରବର୍ତ୍ତୀ ସକ୍ଷମ ହସ୍ପିଟାଲକୁ ଯାଏ।", "desk.withdrawn": "ଆପଣ {what} ଉପଲବ୍ଧ ନାହିଁ ବୋଲି ଜଣାଇଲେ; ଆଲର୍ଟ ପରବର୍ତ୍ତୀ ସକ୍ଷମ ହସ୍ପିଟାଲକୁ ଗଲା।", "desk.caveat": "ତଥ୍ୟ ସତର୍କତା", "desk.empanelLead": "PM-JAY / GJAY ତାଲିକାଭୁକ୍ତି: ସୂଚନା, ନିଶ୍ଚିତ ନୁହେଁ",
      // 112 fallback on the rider's SOS result (lib/call112.js) and the bystander report page
      "f112.title": "ସାହାଯ୍ୟ ଏପର୍ଯ୍ୟନ୍ତ କଲ୍ କରିନି? 112 କୁ କଲ୍ କରନ୍ତୁ", "f112.sms112": "112 କୁ ମୋ ଲୋକେସନ SMS କରନ୍ତୁ", "f112.smsContact": "ମୋ ସମ୍ପର୍କକୁ ମୋ ଲୋକେସନ SMS କରନ୍ତୁ", "f112.readOut": "କଲ୍‌ରେ ଏହା ପଢ଼ି ଶୁଣାନ୍ତୁ", "f112.note": "ଆପଣ ଟ୍ୟାପ୍ ନ କରିବା ପର୍ଯ୍ୟନ୍ତ କଲ୍ କିମ୍ବା SMS ଯିବ ନାହିଁ। SMS ଠାରୁ କଲ୍ ଶୀଘ୍ର। 112 SMS କୁ ଏକ ମାଧ୍ୟମ ଭାବେ ଦର୍ଶାଏ (112.gov.in); ଆମେ ଓଡ଼ିଶାରେ 112 କୁ SMS ପରୀକ୍ଷା କରିନାହୁଁ।", "f112.scrCrash": "ସଡ଼କ ଦୁର୍ଘଟଣା। ଜଣେ ଦୁଇଚକିଆ ଚାଳକ ଆହତ।", "f112.scrWhere": "ଲୋକେସନ {lat}, {lon}।", "f112.scrWhereNone": "GPS ଲୋକେସନ ନାହିଁ। ପାଖ ଚିହ୍ନ, ରାସ୍ତା ନାମ କିମ୍ବା କିଲୋମିଟର ପଥର: …", "f112.scrHosp": "ରକ୍ଷାରାଇଡ୍ ଆପ୍ {h} କୁ ସୂଚନା ଦେଇଛି।", "f112.scrBlood": "ରକ୍ତ ଗ୍ରୁପ୍ {b}।", "rep.call112First": "କେହି ଗୁରୁତର ଆହତ? ପ୍ରଥମେ 112 କୁ କଲ୍ କରନ୍ତୁ, ତା'ପରେ ଏହି ଆଲର୍ଟ ପଠାନ୍ତୁ।",
    },
    ta: {
      // nearby helper opt-in (public/helper.html)
      "helper.title": "அருகிலுள்ள உதவியாளராக இருங்கள்", "helper.lead": "உங்களிடமிருந்து 2 கி.மீ.க்குள் விபத்து எச்சரிக்கை வந்தால், அது எவ்வளவு தூரம் என்று இந்தப் பக்கம் சொல்லும். போவதா வேண்டாமா என்பதை நீங்களே முடிவு செய்யுங்கள்.", "helper.privacy": "தனியுரிமை: உங்கள் தோராயமான இடம் (சுமார் 400 மீட்டருக்குச் சுருக்கப்பட்டது), நீங்கள் முதலுதவி பயிற்சி பெற்றவரா, உங்கள் பதிவு எப்போது முடியும் (அதிகபட்சம் 12 மணி நேரம்) என்பதை மட்டுமே வைத்திருக்கிறோம். பெயர் இல்லை, தொலைபேசி எண் இல்லை, கணக்கு இல்லை. உங்கள் இடம் ஓட்டுநர்கள், குடும்பத்தினர், மருத்துவமனைகள் அல்லது பொதுமக்களுக்கு ஒருபோதும் காட்டப்படாது.", "helper.trained": "நான் முதலுதவி பயிற்சி பெற்றவர்", "helper.optIn": "12 மணி நேரத்துக்குச் சேருங்கள்", "helper.optOut": "எச்சரிக்கைகளை இப்போது நிறுத்து", "helper.renew": "என் இடத்தைப் புதுப்பித்து மீண்டும் தொடங்கு", "helper.on": "நீங்கள் {time} வரை அருகிலுள்ள உதவியாளர்.", "helper.off": "நீங்கள் சேரவில்லை.", "helper.needLoc": "சேர இருப்பிட அனுமதியைக் கொடுங்கள். தோராயமான இடம் மட்டுமே வைக்கப்படும்.", "helper.locating": "உங்கள் இடத்தைக் கண்டுபிடிக்கிறது…", "helper.inbox": "உங்கள் அருகிலுள்ள எச்சரிக்கைகள்", "helper.none": "இதுவரை உங்கள் அருகில் எச்சரிக்கை இல்லை. இந்தப் பக்கத்தைத் திறந்தே வையுங்கள்; புதிய எச்சரிக்கைகளைச் சரிபார்க்கும்.", "helper.notice": "உங்களிடமிருந்து சுமார் {km} கி.மீ. தொலைவில் சாலை விபத்து", "helper.kind.sos": "ஓட்டுநரின் தொலைபேசியிலிருந்து SOS", "helper.kind.silent": "மோதலுக்குப் பிறகு ஓட்டுநரின் தொலைபேசி அமைதியானது", "helper.kind.bystander": "அருகில் இருந்தவர் தெரிவித்தார்", "helper.going": "நான் போகிறேன்", "helper.goingSent": "நன்றி. ஒரு உதவியாளர் வருகிறார் என்று மருத்துவமனை மேசைக்குத் தெரியும் (நீங்கள் யார் என்பது அல்ல).", "helper.dir": "விபத்து இடத்துக்கு வழி", "helper.firstAid": "முதலுதவிப் படிகள்", "helper.closed": "இந்த எச்சரிக்கை முடிந்தது அல்லது ஒரு மணி நேரத்துக்கு மேல் பழையது.", "helper.call": "நீங்கள்தான் முதலில் சென்றவர் என்றால், முதலில் 112-ஐ அழையுங்கள்.", "helper.untested": "இந்த வசதி இன்னும் உண்மையான உதவியாளர்களுடன் சோதிக்கப்படவில்லை. போவது உங்கள் விருப்பம்: உங்களுக்குப் பாதுகாப்பாக இருந்தால் மட்டுமே போங்கள்.", "helper.sim": "உருவகப்படுத்தப்பட்ட உதவியாளர் (நடுவர் டெமோ)", "helper.cta": "முதலுதவி பயிற்சி பெற்றவரா? உங்கள் அருகிலுள்ள விபத்துகளுக்கு எச்சரிக்கை பெறுங்கள்", "helper.error": "சர்வரை அடைய முடியவில்லை: {e}", "helper.withdrawn": "எச்சரிக்கைகள் நிறுத்தப்பட்டன. உங்கள் பதிவு பற்றி எதுவும் வைக்கப்படவில்லை.",
      "skip": "முதன்மை உள்ளடக்கத்துக்குச் செல்லவும்", "lang.label": "மொழி", "call112": "112-ஐ அழைக்கவும்", "call108": "108-ஐ அழைக்கவும்",
      "ride.start": "பயணத்தைத் தொடங்கு", "ride.stop": "நிறுத்து", "ride.pocket": "பாக்கெட் திரை", "ride.notRiding": "பயணம் இல்லை", "ride.riding": "பயணத்தில்",
      "ride.checking": "மோதலைச் சரிபார்க்கிறது…", "ride.sosSent": "SOS அனுப்பப்பட்டது",
      "cd.title": "விபத்து கண்டறியப்பட்டது", "cd.titleSos": "SOS", "cd.titleCheckin": "நீங்கள் நலமா?", "cd.textCheckin": "பக்கவாட்டில் பலமான மோதல் ஏற்பட்டது, பிறகு உங்கள் வண்டி நின்று அசையவில்லை. நீங்கள் நலமாக இருந்தால், \"நான் நலம்\" என்பதைத் தட்டவும். யாரும் பதிலளிக்காவிட்டால், உங்கள் இருப்பிடத்துடன் எச்சரிக்கை அருகிலுள்ள டிராமா மருத்துவமனை மேசைக்குச் செல்லும்.", "cd.sayCheckin": "நீங்கள் நலமா? \"நான் நலம்\" என்பதைத் தட்டவும், இல்லையெனில் SOS அனுப்பப்படும்.",
      "cd.text": "பிறகு உங்கள் இருப்பிடத்துடன் எச்சரிக்கை அருகிலுள்ள டிராமா மருத்துவமனை மேசைக்குச் செல்லும்; 112-ஐ ஒரே தட்டலில் அழைக்கவும், உங்கள் அவசரத் தொடர்புக்குச் செய்தி அனுப்பவும் வசதி கிடைக்கும்.",
      "cd.ok": "நான் நலம் — ரத்து செய்", "cd.now": "இப்போதே அனுப்பு",
      "cd.fall": "மோதலுக்குச் சற்று முன் உங்கள் போன் {s} விநாடிகள் கீழே விழுந்தது. போன் மட்டும் விழுந்து நீங்கள் நலமாக இருந்தால், \"நான் நலம்\" என்பதைத் தட்டவும்.",
      "cd.sayStart": "விபத்து கண்டறியப்பட்டது. ரத்து செய்ய \"நான் நலம்\" என்பதைத் தட்டவும்.", "cd.sayLeft": "{n} விநாடிகளில் SOS அனுப்பப்படும். ரத்து செய்ய \"நான் நலம்\" என்பதைத் தட்டவும்.", "cd.left": "{n} விநாடிகளில் SOS",
      "vc.toggle": "குரல் மூலம் ரத்து: கவுண்ட்டவுனின்போது “நான் நல்லா இருக்கேன்” என்று இருமுறை சொல்லுங்கள் (தட்டுவதும் வேலை செய்யும்)", "vc.phrase": "நான் நல்லா இருக்கேன்",
      "vc.listening": "கேட்கிறது. ரத்து செய்ய “{p}” என்று இருமுறை சொல்லுங்கள்.", "vc.heardOnce": "“{p}” கேட்டது. ரத்து செய்ய மீண்டும் ஒருமுறை சொல்லுங்கள்.", "vc.cancelled": "குரல் மூலம் ரத்து செய்யப்பட்டது.",
      "vc.distress": "உதவிக்கான அழைப்பு கேட்டது. SOS அனுப்பப்படும்.", "vc.unavailable": "இந்த உலாவியில் குரல் மூலம் ரத்து செய்ய இயலாது. \"நான் நலம்\" என்பதைத் தட்டவும்.",
      "vc.stopped": "குரல் மூலம் ரத்து நின்றுவிட்டது. \"நான் நலம்\" என்பதைத் தட்டவும்.",
      "pk.starting": "தொடங்குகிறது…", "pk.noSensor": "இயக்க சென்சாரிலிருந்து அளவீடுகள் இல்லை: விபத்து கண்டறிதல் இயங்கவில்லை", "pk.waiting": "போனை பாக்கெட்டில் அல்லது மவுண்டில் வையுங்கள்…",
      "pk.calibrating": "அசையாமல் இருங்கள்: போன் எப்படி இருக்கிறது என்று கற்றுக்கொள்கிறது (3 விநாடி)", "pk.checking": "ஒரு மோதலைச் சரிபார்க்கிறது…", "pk.watching": "விபத்துகளைக் கண்காணிக்கிறது",
      "pk.ready": "தயார் · மணிக்கு 15 கி.மீ.க்கு மேல் இயங்கும்", "pk.keep": "இந்தத் திரையை இயக்கத்தில் வைத்திருங்கள். அது அணைந்தாலோ வேறு ஆப்புக்கு மாறினாலோ, போனில் விபத்து கண்டறிதல் நின்றுவிடும் (உலாவியின் வரம்பு).",
      "pk.holdSos": "SOS-க்கு 2 விநாடி அழுத்திப் பிடிக்கவும்", "pk.holdExit": "ஆப்பைக் காட்ட அழுத்திப் பிடிக்கவும் · அல்லது இரு விரல்களால் பிடிக்கவும்", "pk.dropTitle": "போன் விழுந்ததா?",
      "pk.dropText": "போன் விழுந்தது, ஆனால் நீங்கள் இன்னும் நகர்கிறீர்கள். நின்றதும் அது பாதுகாப்பாக உள்ளதா என்று பாருங்கள்.", "pk.dropOk": "பரவாயில்லை",
      "ok.title": "நீங்கள் நலமாக இருப்பதில் மகிழ்ச்சி", "ok.sms": "நான் நலம் என்று என் தொடர்புக்குச் செய்தி அனுப்பு", "ok.smsFamily": "நான் நலம் என்று குடும்பத்துக்குச் செய்தி அனுப்பு", "ok.dismiss": "மூடு",
      "ok.note": "உங்கள் மெசேஜிங் ஆப்பில் அனுப்பு என்பதை அழுத்தும் வரை எதுவும் அனுப்பப்படாது.",
      "sos.back": "‹ ரைடு ஆப்", "sos.firstAid": "முதலுதவி வழிகாட்டி ›", "sos.helpComing": "உதவி வருகிறது", "sos.bySms": "SMS மூலம் SOS", "sos.track": "நேரடி கண்காணிப்பு",
      "sos.sendSms": "SOS SMS அனுப்பு", "sos.imOk": "நான் நலம் — மருத்துவமனைக்குச் சொல்", "sos.call112sub": "அனைத்து அவசரங்களும் (காவல், தீயணைப்பு, ஆம்புலன்ஸ்)", "sos.call108sub": "ஆம்புலன்ஸ்",
      "sos.callMe": "என் அவசரத் தொடர்பை அழை", "sos.noContact": "தொடர்பு எதுவும் சேமிக்கப்படவில்லை: உங்கள் சுயவிவரத்தில் சேர்க்கவும்", "sos.share": "என் நேரடி இருப்பிடத்தைப் பகிர்",
      "sos.shareSub": "நீங்கள் இருக்கும் இடத்தின் வரைபட இணைப்பை அனுப்பும்", "sos.shareWait": "இன்னும் இருப்பிடத்தைத் தேடுகிறது… சில விநாடிகளில் மீண்டும் முயலவும்",
      "sos.nearest": "அருகிலுள்ள டிராமா மருத்துவமனை", "sos.finding": "உங்கள் இருப்பிடத்தைத் தேடுகிறது…", "sos.dir": "வழி", "sos.callHosp": "மருத்துவமனையை அழை",
      "sos.forHelper": "உதவி செய்பவருக்கு", "sos.where": "நான் இருக்கும் இடம்",
      "sos.note": "ஆப்பை ஒருமுறை திறந்த பிறகு இந்தத் திரை இணையம் இல்லாமலும் வேலை செய்யும். அழைப்புகளும் SMS-ம் மொபைல் டேட்டா அல்ல, போன் நெட்வொர்க் மூலம் செல்லும். உலாவியால் தானாக அழைக்க முடியாது, எனவே ஒவ்வொரு அழைப்புக்கும் நீங்கள் தட்ட வேண்டும். மருத்துவமனை நேரங்கள் நேர்கோட்டு மதிப்பீடுகள்; எங்கள் பட்டியலில் உள்ள பெரும்பாலான தொலைபேசி எண்கள் இன்னும் சரிபார்க்கப்படவில்லை, எனவே 108-ஐ அழைத்து மருத்துவமனையின் பெயரைச் சொல்லுங்கள்.",
      "sos.hospMeta": "{km} கி.மீ. · ஆம்புலன்ஸில் சுமார் {min} நிமிடம் (நேர்கோட்டு மதிப்பீடு) · டிராமா நிலை {lvl}",
      "sos.lvlAssumed": "(மருத்துவமனை வகையிலிருந்து ஊகிக்கப்பட்டது, சரிபார்க்கப்படவில்லை)", "sos.lvlReported": "(ஒரு செய்தி அறிக்கையிலிருந்து, அதிகாரப்பூர்வ பட்டியலிலிருந்து அல்ல)",
      "sos.noPhone": "எங்கள் பட்டியலில் சரிபார்க்கப்பட்ட தொலைபேசி எண் இல்லை: 108-ஐ அழைத்து இந்த மருத்துவமனையின் பெயரைச் சொல்லுங்கள்.", "sos.dirData": "வழிக்கு மொபைல் டேட்டா தேவை.", "sos.alsoNear": "அருகில் மேலும்: {list}.",
      "sos.noList": "மருத்துவமனைப் பட்டியல் இன்னும் இந்த போனில் இல்லை", "sos.noListNote": "அதைச் சேமிக்க டேட்டாவுடன் ரைடு ஆப்பை ஒருமுறை திறக்கவும். 108-ஐ அழைக்கவும்: அருகிலுள்ள டிராமா மையம் அவர்களுக்குத் தெரியும்.",
      "sos.noHosp": "எங்கள் பட்டியலில் மருத்துவமனை இல்லை", "sos.locNeeded": "அருகிலுள்ள மருத்துவமனையைக் கண்டறிய இருப்பிடம் தேவை", "sos.noLoc": "இருப்பிடம் இல்லை: {e}",
      "sos.noGeo": "இந்த உலாவி இருப்பிடம் தருவதில்லை.", "sos.gpsNow": "தற்போதைய GPS", "sos.lastKnown": "கடைசியாகத் தெரிந்தது", "sos.minAgo": "{n} நிமிடம் முன்பு", "sos.justNow": "இப்போதுதான்",
      "sos.alertSent": "எச்சரிக்கை அனுப்பப்பட்டது", "sos.alertSentWhen": "எச்சரிக்கை அனுப்பப்பட்டது {when}", "sos.away": "சுமார் {m} நிமிட தூரம்", "sos.suggested": "பரிந்துரைக்கப்பட்ட மருத்துவமனை: {h}",
      "sos.smsMeta": "டேட்டா இணைப்பு இல்லை ({when}): SOS உங்கள் தொடர்புக்கான SMS-ல் சென்றது. அது உண்மையில் அனுப்பப்பட்டதா என்று சரிபார்த்து, 112-ஐ அழையுங்கள்",
      "sos.stAlerted": "மருத்துவமனைக்குத் தெரிவிக்கப்பட்டது", "sos.stAccepted": "மருத்துவமனை ஏற்றுக்கொண்டது: அவர்கள் உங்களை எதிர்பார்க்கிறார்கள்", "sos.stArrived": "மருத்துவமனையில்", "sos.stClosed": "முடிந்தது",
      "sos.toldOk": "நீங்கள் நலம் என்று அவர்களிடம் சொன்னீர்கள்", "sos.okNote": "நீங்கள் நலம் என்று மருத்துவமனை மேசைக்குச் சொன்னீர்கள். அவர்கள் சரிபார்க்க இன்னும் அழைக்கலாம்.",
      "sos.okDone": "மருத்துவமனை மேசையில் இப்போது \"ஓட்டுநர் நலம்\" என்று காட்டுகிறது. அவர்கள் சரிபார்க்க இன்னும் அழைக்கலாம்.",
      "sos.okFail": "மருத்துவமனை மேசையை அடைய முடியவில்லை. ஆம்புலன்ஸ் வந்துகொண்டிருந்தால், 112-ஐ அழைத்து நீங்கள் நலம் என்று சொல்லுங்கள்.",
      "rep.ctx": "சம்பவ இடத்தில் உள்ள எவரும்", "rep.eyebrow": "ஆப் இல்லை · உள்நுழைவு இல்லை · பெயர் இல்லை", "rep.title": "சாலையில் ஒருவர் காயமடைந்துள்ளார்.",
      "rep.safe": "முதலில் நீங்கள் பாதுகாப்பாக இருங்கள்: போக்குவரத்திலிருந்து விலகி நில்லுங்கள். உங்கள் பெயர் கேட்கப்படாது.", "rep.where": "உங்கள் இருப்பிடம்", "rep.locating": "உங்கள் இருப்பிடத்தைத் தேடுகிறது…",
      "rep.nogps": "இருப்பிடம் தடுக்கப்பட்டுள்ளது. இருப்பிட அனுமதி தாருங்கள், அல்லது அருகிலுள்ள அடையாளத்தை 112-க்குச் சொல்லுங்கள்.",
      "rep.see": "நீங்கள் என்ன பார்க்கிறீர்கள்?", "rep.seeHint": "பொருந்தும் ஒவ்வொரு படத்தையும் தட்டவும்.", "rep.crash": "விபத்து", "rep.bleeding": "அதிக இரத்தப்போக்கு",
      "rep.notBreathing": "மூச்சு விடவில்லை", "rep.fire": "தீ", "rep.howmany": "எத்தனை பேர் காயமடைந்துள்ளனர்?", "rep.conscious": "காயமடைந்தவர் விழிப்புடன் பேசுகிறாரா?",
      "rep.yes": "ஆம்", "rep.no": "இல்லை", "rep.dk": "தெரியாது", "rep.photo": "சம்பவ இடத்தின் புகைப்படம் (விருப்பம், மருத்துவமனைக்கு உதவும்)", "rep.photoBtn": "புகைப்படம் எடு",
      "rep.send": "மருத்துவமனைக்கு எச்சரிக்கை அனுப்பு", "rep.sending": "அனுப்புகிறது…", "rep.waitGps": "உங்கள் இருப்பிடத்துக்காகக் காத்திருக்கிறது…", "rep.yourcode": "இந்தக் குறியீட்டை 112-க்கு வாசித்துச் சொல்லுங்கள்",
      "rep.track": "நேரடி நிலை", "rep.firstaid": "முதலுதவி படிகள்", "rep.lawh": "சட்டம் உங்களைப் பாதுகாக்கிறது",
      "rep.law": "உதவி செய்வதால் உங்கள் மீது எந்த வழக்கும் வராது (MV Act பிரிவு 134A). காவல்துறையோ மருத்துவமனையோ உங்கள் பெயரைச் சொல்லும்படி கட்டாயப்படுத்த முடியாது, மருத்துவமனை உங்களிடம் பணம் கேட்க முடியாது. கோல்டன் ஹவரில் காயமடைந்தவரை மருத்துவமனைக்குக் கொண்டு சென்றால், ராஹ்வீர் திட்டத்தின் கீழ் ₹25,000 பெறலாம்.",
      "rep.script": "\"சாலை விபத்து. ரக்ஷாரைடு குறியீடு {c}. இருப்பிடம் {lat}, {lon}.\"", "rep.hosp": "{h}-க்குத் தெரிவிக்கப்பட்டது (சுமார் {m} நிமிட தூரம்).",
      "rep.err": "அனுப்ப முடியவில்லை ({e}). தயவுசெய்து இப்போதே 112-ஐ அழைத்து மேலே உள்ள இருப்பிடத்தை வாசியுங்கள்.", "rep.sent": "எச்சரிக்கை அனுப்பப்பட்டது.",
      "ride.helmetQ": "இந்தப் பயணத்தில் ஹெல்மெட் அணிந்திருக்கிறீர்களா?", "ride.helmetYes": "ஹெல்மெட் அணிந்துள்ளேன்", "ride.helmetNo": "ஹெல்மெட் இல்லை", "ride.helmetNote": "SOS உடன் அனுப்பப்படும், அதனால் அவசர சிகிச்சைக் குழுவுக்குத் தெரியும். அடுத்த பயணத்தில் மீண்டும் கேட்கப்படும்; மாற்ற மீண்டும் தட்டவும்.", "rep.helmet": "காயமடைந்த ஓட்டுநர் ஹெல்மெட் அணிந்திருக்கிறாரா?", "rep.helmetDk": "சொல்ல முடியவில்லை",
      // hospital routing: nearer hospitals passed over, re-routing, desk capability status (lib/triage.js, lib/requests.js)
      "route.skippedHead": "தவிர்க்கப்பட்ட அருகிலுள்ள மருத்துவமனைகள்", "route.skipRow": "{name}, சுமார் {min} நிமிடம்: {why}", "route.skip.level": "இந்தக் காயத்துக்கு டிராமா நிலை போதாது", "route.skip.level_unknown": "டிராமா நிலை தெரியவில்லை", "route.skip.caveat": "செயல்படவில்லை என்று தகவல் (தேதியுடன் தணிக்கை அல்லது செய்தி அறிக்கை)", "route.skip.unavailable": "தேவையான சேவை இப்போது இல்லை என்று மேசை குறித்தது (CT, ICU அல்லது அறுவை அரங்கு)", "route.skip.higher_level": "5 நிமிடத்துக்குள் உயர் டிராமா நிலை மருத்துவமனை உள்ளது", "route.skip.rahat": "PM-RAHAT இலவச சிகிச்சை டிராமா மையம் சில நிமிடங்கள் மட்டுமே கூடுதல் தொலைவில்", "route.skip.diverting": "மேசை நோயாளிகளை வேறு இடத்துக்கு அனுப்புகிறது", "route.moved": "{from} இலிருந்து {to} க்கு மாற்றப்பட்டது: {from} {what} இல்லை என்று குறித்தது.", "route.movedNone": "{from} {what} இல்லை என்று குறித்தது; கேட்க வேறு தகுந்த மருத்துவமனை இல்லை. 108 அல்லது 112 அழைக்கவும்.", "route.advice": "இது 108 மற்றும் மருத்துவமனை மேசைக்கான ஆலோசனை; ஆம்புலன்ஸ் எங்கு செல்லும் என்பதை 108 அனுப்புதல் முடிவு செய்கிறது.", "desk.notAvailable": "இப்போது இல்லை:", "desk.cap.ct": "CT", "desk.cap.icu": "ICU", "desk.cap.ot": "அறுவை அரங்கு", "desk.notAvailableNote": "ஒரு சேவையை இல்லை எனக் குறித்தால், அது தேவைப்படும் நோயாளியின் எச்சரிக்கை அடுத்த தகுந்த மருத்துவமனைக்குச் செல்லும்.", "desk.withdrawn": "நீங்கள் {what} இல்லை என்று குறித்தீர்கள்; எச்சரிக்கை அடுத்த தகுந்த மருத்துவமனைக்குச் சென்றது.", "desk.caveat": "தரவு எச்சரிக்கை", "desk.empanelLead": "PM-JAY / GJAY பட்டியல்: தடயம், உறுதி இல்லை",
      // 112 fallback on the rider's SOS result (lib/call112.js) and the bystander report page
      "f112.title": "உதவி இன்னும் அழைக்கவில்லையா? 112-ஐ அழையுங்கள்", "f112.sms112": "என் இருப்பிடத்தை 112-க்கு SMS அனுப்பு", "f112.smsContact": "என் இருப்பிடத்தை என் தொடர்புக்கு SMS அனுப்பு", "f112.readOut": "அழைப்பில் இதைப் படித்துச் சொல்லுங்கள்", "f112.note": "நீங்கள் தட்டும் வரை அழைப்போ SMS-ஓ செல்லாது. SMS-ஐ விட அழைப்பு வேகமானது. 112 SMS-ஐயும் ஒரு வழியாகக் குறிப்பிடுகிறது (112.gov.in); ஒடிசாவில் 112-க்கு SMS அனுப்பி நாங்கள் சோதிக்கவில்லை.", "f112.scrCrash": "சாலை விபத்து. இருசக்கர வாகன ஓட்டி காயமடைந்துள்ளார்.", "f112.scrWhere": "இருப்பிடம் {lat}, {lon}.", "f112.scrWhereNone": "GPS இருப்பிடம் இல்லை. அருகிலுள்ள அடையாளம், சாலைப் பெயர் அல்லது கிலோமீட்டர் கல்: …", "f112.scrHosp": "ரக்‌ஷாரைடு செயலி {h}-க்குத் தெரிவித்துள்ளது.", "f112.scrBlood": "இரத்த வகை {b}.", "rep.call112First": "யாராவது கடுமையாகக் காயமடைந்துள்ளாரா? முதலில் 112-ஐ அழையுங்கள், பிறகு இந்த எச்சரிக்கையை அனுப்புங்கள்.",
    },
    te: {
      // nearby helper opt-in (public/helper.html)
      "helper.title": "దగ్గరలోని సహాయకులుగా ఉండండి", "helper.lead": "మీకు 2 కి.మీ. లోపల ప్రమాద హెచ్చరిక వస్తే, అది ఎంత దూరంలో ఉందో ఈ పేజీ చెబుతుంది. వెళ్లాలో లేదో మీరే నిర్ణయించుకోండి.", "helper.privacy": "గోప్యత: మీ సుమారు స్థానం (సుమారు 400 మీటర్లకు గుండ్రంగా చేసినది), మీరు ప్రథమ చికిత్సలో శిక్షణ పొందారా, మీ నమోదు ఎప్పుడు ముగుస్తుంది (గరిష్టంగా 12 గంటలు) అనేవి మాత్రమే ఉంచుతాం. పేరు లేదు, ఫోన్ నంబర్ లేదు, ఖాతా లేదు. మీ స్థానం రైడర్లకు, కుటుంబాలకు, ఆసుపత్రులకు లేదా ప్రజలకు ఎప్పుడూ చూపబడదు.", "helper.trained": "నేను ప్రథమ చికిత్సలో శిక్షణ పొందాను", "helper.optIn": "12 గంటల పాటు చేరండి", "helper.optOut": "హెచ్చరికలను ఇప్పుడే ఆపండి", "helper.renew": "నా స్థానాన్ని నవీకరించి మళ్లీ ప్రారంభించండి", "helper.on": "మీరు {time} వరకు దగ్గరలోని సహాయకులు.", "helper.off": "మీరు చేరలేదు.", "helper.needLoc": "చేరడానికి స్థాన అనుమతి ఇవ్వండి. సుమారు స్థానం మాత్రమే ఉంచబడుతుంది.", "helper.locating": "మీ స్థానాన్ని కనుగొంటోంది…", "helper.inbox": "మీ దగ్గరి హెచ్చరికలు", "helper.none": "ఇప్పటివరకు మీ దగ్గర హెచ్చరికలు లేవు. ఈ పేజీని తెరిచే ఉంచండి; ఇది కొత్త హెచ్చరికల కోసం చూస్తుంది.", "helper.notice": "మీకు సుమారు {km} కి.మీ. దూరంలో రోడ్డు ప్రమాదం", "helper.kind.sos": "రైడర్ ఫోన్ నుండి SOS", "helper.kind.silent": "ఢీకొన్న తర్వాత రైడర్ ఫోన్ నిశ్శబ్దమైంది", "helper.kind.bystander": "అక్కడ ఉన్న వ్యక్తి నివేదించారు", "helper.going": "నేను వెళ్తున్నాను", "helper.goingSent": "ధన్యవాదాలు. ఒక సహాయకులు వస్తున్నారని ఆసుపత్రి డెస్క్‌కు తెలుసు (మీరు ఎవరో కాదు).", "helper.dir": "ప్రమాద స్థలానికి దారి", "helper.firstAid": "ప్రథమ చికిత్స దశలు", "helper.closed": "ఈ హెచ్చరిక ముగిసింది లేదా ఒక గంట కంటే పాతది.", "helper.call": "మీరే ముందుగా అక్కడికి చేరితే, ముందు 112కు కాల్ చేయండి.", "helper.untested": "ఈ సదుపాయాన్ని ఇంకా నిజమైన సహాయకులతో పరీక్షించలేదు. వెళ్లడం మీ ఇష్టం: మీకు సురక్షితమైతేనే వెళ్లండి.", "helper.sim": "అనుకరణ సహాయకులు (జడ్జి డెమో)", "helper.cta": "ప్రథమ చికిత్సలో శిక్షణ ఉందా? మీ దగ్గరి ప్రమాదాలకు హెచ్చరికలు పొందండి", "helper.error": "సర్వర్‌ను చేరలేకపోయాం: {e}", "helper.withdrawn": "హెచ్చరికలు ఆగిపోయాయి. మీ నమోదు గురించి ఏదీ ఉంచబడలేదు.",
      "skip": "ప్రధాన కంటెంట్‌కు వెళ్లండి", "lang.label": "భాష", "call112": "112కు కాల్ చేయండి", "call108": "108కు కాల్ చేయండి",
      "ride.start": "రైడ్ ప్రారంభించండి", "ride.stop": "ఆపండి", "ride.pocket": "పాకెట్ స్క్రీన్", "ride.notRiding": "రైడ్ చేయడం లేదు", "ride.riding": "రైడ్ చేస్తున్నారు",
      "ride.checking": "ఢీకొనడాన్ని తనిఖీ చేస్తోంది…", "ride.sosSent": "SOS పంపబడింది",
      "cd.title": "ప్రమాదం గుర్తించబడింది", "cd.titleSos": "SOS", "cd.titleCheckin": "మీరు బాగున్నారా?", "cd.textCheckin": "పక్కనుంచి బలమైన దెబ్బ తగిలింది, తర్వాత మీ బండి ఆగిపోయి కదలలేదు. మీరు బాగుంటే, \"నేను బాగున్నాను\" నొక్కండి. ఎవరూ స్పందించకపోతే, మీ లొకేషన్‌తో అలర్ట్ దగ్గరలోని ట్రామా ఆసుపత్రి డెస్క్‌కు వెళ్తుంది.", "cd.sayCheckin": "మీరు బాగున్నారా? \"నేను బాగున్నాను\" నొక్కండి, లేకపోతే SOS పంపబడుతుంది.",
      "cd.text": "తర్వాత మీ లొకేషన్‌తో అలర్ట్ దగ్గరలోని ట్రామా ఆసుపత్రి డెస్క్‌కు వెళ్తుంది, ఒక్క ట్యాప్‌తో 112 కాల్ మరియు మీ అత్యవసర కాంటాక్ట్‌కు సందేశం పంపే అవకాశం మీకు లభిస్తుంది.",
      "cd.ok": "నేను బాగున్నాను — రద్దు చేయండి", "cd.now": "ఇప్పుడే పంపండి",
      "cd.fall": "ఢీకొనడానికి ముందు మీ ఫోన్ {s} సెకన్ల పాటు కింద పడింది. ఫోన్ మాత్రమే పడి మీరు బాగుంటే, \"నేను బాగున్నాను\" నొక్కండి.",
      "cd.sayStart": "ప్రమాదం గుర్తించబడింది. రద్దు చేయడానికి \"నేను బాగున్నాను\" నొక్కండి.", "cd.sayLeft": "{n} సెకన్లలో SOS పంపబడుతుంది. రద్దు చేయడానికి \"నేను బాగున్నాను\" నొక్కండి.", "cd.left": "{n} సెకన్లలో SOS",
      "vc.toggle": "వాయిస్‌తో రద్దు: కౌంట్‌డౌన్ సమయంలో “నేను బాగున్నాను” అని రెండుసార్లు చెప్పండి (ట్యాప్ కూడా పనిచేస్తుంది)", "vc.phrase": "నేను బాగున్నాను",
      "vc.listening": "వింటోంది. రద్దు చేయడానికి “{p}” అని రెండుసార్లు చెప్పండి.", "vc.heardOnce": "“{p}” విన్నాను. రద్దు చేయడానికి ఇంకొకసారి చెప్పండి.", "vc.cancelled": "వాయిస్‌తో రద్దు చేయబడింది.",
      "vc.distress": "సహాయం కోసం పిలుపు వినిపించింది. SOS పంపబడుతుంది.", "vc.unavailable": "ఈ బ్రౌజర్‌లో వాయిస్‌తో రద్దు అందుబాటులో లేదు. \"నేను బాగున్నాను\" నొక్కండి.",
      "vc.stopped": "వాయిస్‌తో రద్దు ఆగిపోయింది. \"నేను బాగున్నాను\" నొక్కండి.",
      "pk.starting": "ప్రారంభమవుతోంది…", "pk.noSensor": "మోషన్ సెన్సార్ నుండి రీడింగ్‌లు లేవు: ప్రమాద గుర్తింపు పనిచేయడం లేదు", "pk.waiting": "ఫోన్‌ను జేబులో లేదా మౌంట్‌లో పెట్టండి…",
      "pk.calibrating": "కదలకుండా ఉండండి: ఫోన్ ఎలా ఉందో నేర్చుకుంటోంది (3 సెకన్లు)", "pk.checking": "ఒక ఢీని తనిఖీ చేస్తోంది…", "pk.watching": "ప్రమాదాల కోసం గమనిస్తోంది",
      "pk.ready": "సిద్ధం · గంటకు 15 కి.మీ. పైన పనిచేస్తుంది", "pk.keep": "ఈ స్క్రీన్‌ను ఆన్‌లో ఉంచండి. ఇది ఆఫ్ అయినా లేదా మీరు వేరే యాప్‌కు మారినా, ఫోన్‌లో ప్రమాద గుర్తింపు ఆగిపోతుంది (బ్రౌజర్ పరిమితి).",
      "pk.holdSos": "SOS కోసం 2 సెకన్లు నొక్కి పట్టుకోండి", "pk.holdExit": "యాప్ చూపడానికి నొక్కి పట్టుకోండి · లేదా రెండు వేళ్లతో పట్టుకోండి", "pk.dropTitle": "ఫోన్ పడిపోయిందా?",
      "pk.dropText": "ఫోన్ పడింది, కానీ మీరు ఇంకా కదులుతున్నారు. ఆగినప్పుడు అది సురక్షితంగా ఉందో చూడండి.", "pk.dropOk": "పర్వాలేదు",
      "ok.title": "మీరు బాగున్నందుకు సంతోషం", "ok.sms": "నేను బాగున్నానని నా కాంటాక్ట్‌కు మెసేజ్ పంపండి", "ok.smsFamily": "నేను బాగున్నానని కుటుంబానికి మెసేజ్ పంపండి", "ok.dismiss": "మూసివేయండి",
      "ok.note": "మీరు మీ మెసేజింగ్ యాప్‌లో పంపు నొక్కే వరకు ఏదీ పంపబడదు.",
      "sos.back": "‹ రైడ్ యాప్", "sos.firstAid": "ప్రథమ చికిత్స గైడ్ ›", "sos.helpComing": "సహాయం వస్తోంది", "sos.bySms": "SMS ద్వారా SOS", "sos.track": "లైవ్ ట్రాకింగ్",
      "sos.sendSms": "SOS SMS పంపండి", "sos.imOk": "నేను బాగున్నాను — ఆసుపత్రికి చెప్పండి", "sos.call112sub": "అన్ని అత్యవసరాలు (పోలీసు, అగ్నిమాపక, అంబులెన్స్)", "sos.call108sub": "అంబులెన్స్",
      "sos.callMe": "నా అత్యవసర కాంటాక్ట్‌కు కాల్ చేయండి", "sos.noContact": "ఏ కాంటాక్ట్ సేవ్ కాలేదు: మీ ప్రొఫైల్‌లో జోడించండి", "sos.share": "నా లైవ్ లొకేషన్ షేర్ చేయండి",
      "sos.shareSub": "మీరు ఎక్కడ ఉన్నారో మ్యాప్ లింక్ పంపుతుంది", "sos.shareWait": "ఇంకా లొకేషన్ వెతుకుతోంది… కొన్ని సెకన్లలో మళ్లీ ప్రయత్నించండి",
      "sos.nearest": "దగ్గరలోని ట్రామా ఆసుపత్రి", "sos.finding": "మీ లొకేషన్ వెతుకుతోంది…", "sos.dir": "దారి", "sos.callHosp": "ఆసుపత్రికి కాల్ చేయండి",
      "sos.forHelper": "సహాయం చేస్తున్నవారి కోసం", "sos.where": "నేను ఎక్కడ ఉన్నాను",
      "sos.note": "యాప్‌ను ఒకసారి తెరిచిన తర్వాత ఈ స్క్రీన్ ఇంటర్నెట్ లేకుండా కూడా పనిచేస్తుంది. కాల్స్ మరియు SMS మొబైల్ డేటా ద్వారా కాకుండా ఫోన్ నెట్‌వర్క్ ద్వారా వెళ్తాయి. బ్రౌజర్ స్వయంగా కాల్ చేయలేదు, కాబట్టి ప్రతి కాల్‌కు మీరు ట్యాప్ చేయాలి. ఆసుపత్రి సమయాలు సరళరేఖ అంచనాలు; మా జాబితాలోని చాలా ఫోన్ నంబర్లు ఇంకా ధృవీకరించబడలేదు, కాబట్టి 108కు కాల్ చేసి ఆసుపత్రి పేరు చెప్పండి.",
      "sos.hospMeta": "{km} కి.మీ. · అంబులెన్స్‌లో సుమారు {min} నిమిషాలు (సరళరేఖ అంచనా) · ట్రామా స్థాయి {lvl}",
      "sos.lvlAssumed": "(ఆసుపత్రి రకం నుండి ఊహించబడింది, ధృవీకరించబడలేదు)", "sos.lvlReported": "(ఒక వార్తా నివేదిక నుండి, అధికారిక జాబితా నుండి కాదు)",
      "sos.noPhone": "మా జాబితాలో ధృవీకరించిన ఫోన్ నంబర్ లేదు: 108కు కాల్ చేసి ఈ ఆసుపత్రి పేరు చెప్పండి.", "sos.dirData": "దారి కోసం మొబైల్ డేటా అవసరం.", "sos.alsoNear": "దగ్గరలో ఇంకా: {list}.",
      "sos.noList": "ఆసుపత్రుల జాబితా ఇంకా ఈ ఫోన్‌లో లేదు", "sos.noListNote": "దాన్ని సేవ్ చేయడానికి డేటాతో రైడ్ యాప్‌ను ఒకసారి తెరవండి. 108కు కాల్ చేయండి: దగ్గరలోని ట్రామా సెంటర్ వారికి తెలుసు.",
      "sos.noHosp": "మా జాబితాలో ఆసుపత్రి లేదు", "sos.locNeeded": "దగ్గరలోని ఆసుపత్రిని కనుగొనడానికి లొకేషన్ అవసరం", "sos.noLoc": "లొకేషన్ లేదు: {e}",
      "sos.noGeo": "ఈ బ్రౌజర్ లొకేషన్ ఇవ్వదు.", "sos.gpsNow": "ప్రస్తుత GPS", "sos.lastKnown": "చివరిగా తెలిసినది", "sos.minAgo": "{n} నిమిషాల క్రితం", "sos.justNow": "ఇప్పుడే",
      "sos.alertSent": "అలర్ట్ పంపబడింది", "sos.alertSentWhen": "అలర్ట్ పంపబడింది {when}", "sos.away": "సుమారు {m} నిమిషాల దూరం", "sos.suggested": "సూచించిన ఆసుపత్రి: {h}",
      "sos.smsMeta": "డేటా కనెక్షన్ లేదు ({when}): SOS మీ కాంటాక్ట్ కోసం SMSలో వెళ్లింది. అది నిజంగా పంపబడిందో తనిఖీ చేసి, 112కు కాల్ చేయండి",
      "sos.stAlerted": "ఆసుపత్రికి తెలియజేయబడింది", "sos.stAccepted": "ఆసుపత్రి అంగీకరించింది: వారు మీ కోసం ఎదురుచూస్తున్నారు", "sos.stArrived": "ఆసుపత్రిలో ఉన్నారు", "sos.stClosed": "ముగిసింది",
      "sos.toldOk": "మీరు బాగున్నారని వారికి చెప్పారు", "sos.okNote": "మీరు బాగున్నారని ఆసుపత్రి డెస్క్‌కు చెప్పారు. వారు తనిఖీ కోసం ఇంకా కాల్ చేయవచ్చు.",
      "sos.okDone": "ఆసుపత్రి డెస్క్‌లో ఇప్పుడు \"రైడర్ బాగున్నారు\" అని చూపిస్తోంది. వారు తనిఖీ కోసం ఇంకా కాల్ చేయవచ్చు.",
      "sos.okFail": "ఆసుపత్రి డెస్క్‌ను చేరుకోలేకపోయాం. అంబులెన్స్ వస్తుంటే, 112కు కాల్ చేసి మీరు బాగున్నారని చెప్పండి.",
      "rep.ctx": "సంఘటన స్థలంలో ఎవరైనా", "rep.eyebrow": "యాప్ అవసరం లేదు · లాగిన్ లేదు · పేరు లేదు", "rep.title": "రోడ్డుపై ఎవరో గాయపడ్డారు.",
      "rep.safe": "ముందు మీరు సురక్షితంగా ఉండండి: ట్రాఫిక్‌కు దూరంగా నిలబడండి. మీ పేరు అడగరు.", "rep.where": "మీ లొకేషన్", "rep.locating": "మీ లొకేషన్ వెతుకుతోంది…",
      "rep.nogps": "లొకేషన్ నిరోధించబడింది. లొకేషన్‌ను అనుమతించండి, లేదా దగ్గరలోని గుర్తును 112కు చెప్పండి.",
      "rep.see": "మీకు ఏమి కనిపిస్తోంది?", "rep.seeHint": "సరిపోయే ప్రతి చిత్రాన్ని ట్యాప్ చేయండి.", "rep.crash": "ప్రమాదం", "rep.bleeding": "ఎక్కువ రక్తస్రావం",
      "rep.notBreathing": "శ్వాస తీసుకోవడం లేదు", "rep.fire": "మంటలు", "rep.howmany": "ఎంతమంది గాయపడ్డారు?", "rep.conscious": "గాయపడిన వ్యక్తి మెలకువగా ఉండి మాట్లాడుతున్నారా?",
      "rep.yes": "అవును", "rep.no": "కాదు", "rep.dk": "తెలియదు", "rep.photo": "సంఘటన స్థలం ఫోటో (ఐచ్ఛికం, ఆసుపత్రికి సహాయపడుతుంది)", "rep.photoBtn": "ఫోటో తీయండి",
      "rep.send": "ఆసుపత్రికి అలర్ట్ పంపండి", "rep.sending": "పంపుతోంది…", "rep.waitGps": "మీ లొకేషన్ కోసం వేచి ఉంది…", "rep.yourcode": "ఈ కోడ్‌ను 112కు చదివి వినిపించండి",
      "rep.track": "లైవ్ స్థితి", "rep.firstaid": "ప్రథమ చికిత్స దశలు", "rep.lawh": "చట్టం మిమ్మల్ని రక్షిస్తుంది",
      "rep.law": "సహాయం చేసినందుకు మీపై ఏ కేసూ పెట్టలేరు (MV Act సెక్షన్ 134A). పోలీసులు లేదా ఆసుపత్రి మీ పేరు చెప్పమని బలవంతం చేయలేరు, ఆసుపత్రి మిమ్మల్ని డబ్బు అడగలేదు. గోల్డెన్ అవర్‌లో గాయపడినవారిని ఆసుపత్రికి తీసుకెళ్తే, రాహ్‌వీర్ పథకం కింద ₹25,000 పొందవచ్చు.",
      "rep.script": "\"రోడ్డు ప్రమాదం. రక్షారైడ్ కోడ్ {c}. లొకేషన్ {lat}, {lon}.\"", "rep.hosp": "{h}కు తెలియజేయబడింది (సుమారు {m} నిమిషాల దూరం).",
      "rep.err": "పంపలేకపోయాం ({e}). దయచేసి ఇప్పుడే 112కు కాల్ చేసి పైన ఉన్న లొకేషన్ చదవండి.", "rep.sent": "అలర్ట్ పంపబడింది.",
      "ride.helmetQ": "ఈ ప్రయాణంలో హెల్మెట్ పెట్టుకున్నారా?", "ride.helmetYes": "హెల్మెట్ ఉంది", "ride.helmetNo": "హెల్మెట్ లేదు", "ride.helmetNote": "SOS తో పాటు పంపబడుతుంది, కాబట్టి ట్రామా బృందానికి తెలుస్తుంది. తదుపరి ప్రయాణంలో మళ్ళీ అడుగుతాం; మార్చడానికి మళ్ళీ నొక్కండి.", "rep.helmet": "గాయపడిన రైడర్ హెల్మెట్ పెట్టుకున్నారా?", "rep.helmetDk": "చెప్పలేను",
      // hospital routing: nearer hospitals passed over, re-routing, desk capability status (lib/triage.js, lib/requests.js)
      "route.skippedHead": "దాటవేసిన దగ్గరి ఆసుపత్రులు", "route.skipRow": "{name}, సుమారు {min} నిమిషాలు: {why}", "route.skip.level": "ఈ గాయానికి ట్రామా స్థాయి సరిపోదు", "route.skip.level_unknown": "ట్రామా స్థాయి తెలియదు", "route.skip.caveat": "పనిచేయడం లేదని సమాచారం (తేదీతో ఆడిట్ లేదా వార్తా నివేదిక)", "route.skip.unavailable": "అవసరమైన సేవ ఇప్పుడు లేదని డెస్క్ గుర్తించింది (CT, ICU లేదా ఆపరేషన్ థియేటర్)", "route.skip.higher_level": "5 నిమిషాల్లో ఎక్కువ ట్రామా స్థాయి ఆసుపత్రి ఉంది", "route.skip.rahat": "PM-RAHAT ఉచిత చికిత్స ట్రామా కేంద్రం కొన్ని నిమిషాలే ఎక్కువ దూరం", "route.skip.diverting": "డెస్క్ రోగులను వేరే చోటికి పంపుతోంది", "route.moved": "{from} నుండి {to} కు మార్చబడింది: {from} {what} లేదని గుర్తించింది.", "route.movedNone": "{from} {what} లేదని గుర్తించింది; అడగడానికి వేరే సమర్థ ఆసుపత్రి లేదు. 108 లేదా 112కు కాల్ చేయండి.", "route.advice": "ఇది 108 మరియు ఆసుపత్రి డెస్క్ కోసం సలహా; అంబులెన్స్ ఎక్కడికి వెళ్లాలో 108 డిస్పాచ్ నిర్ణయిస్తుంది.", "desk.notAvailable": "ఇప్పుడు అందుబాటులో లేదు:", "desk.cap.ct": "CT", "desk.cap.icu": "ICU", "desk.cap.ot": "ఆపరేషన్ థియేటర్", "desk.notAvailableNote": "ఒక సేవను లేదని గుర్తిస్తే, దాని అవసరం ఉన్న రోగి అలర్ట్ తదుపరి సమర్థ ఆసుపత్రికి వెళ్తుంది.", "desk.withdrawn": "మీరు {what} లేదని గుర్తించారు; అలర్ట్ తదుపరి సమర్థ ఆసుపత్రికి వెళ్ళింది.", "desk.caveat": "డేటా హెచ్చరిక", "desk.empanelLead": "PM-JAY / GJAY జాబితా: సూచన, నిర్ధారణ కాదు",
      // 112 fallback on the rider's SOS result (lib/call112.js) and the bystander report page
      "f112.title": "సహాయం ఇంకా ఫోన్ చేయలేదా? 112కి కాల్ చేయండి", "f112.sms112": "నా లొకేషన్‌ను 112కి SMS చేయండి", "f112.smsContact": "నా లొకేషన్‌ను నా కాంటాక్ట్‌కి SMS చేయండి", "f112.readOut": "కాల్‌లో దీన్ని చదివి వినిపించండి", "f112.note": "మీరు ట్యాప్ చేసే వరకు కాల్ గానీ SMS గానీ వెళ్ళదు. SMS కంటే కాల్ వేగంగా ఉంటుంది. 112 SMS‌ను కూడా ఒక మార్గంగా చూపుతుంది (112.gov.in); ఒడిశాలో 112కి SMS పంపి మేము పరీక్షించలేదు.", "f112.scrCrash": "రోడ్డు ప్రమాదం. ఒక ద్విచక్ర వాహనదారుడు గాయపడ్డారు.", "f112.scrWhere": "లొకేషన్ {lat}, {lon}.", "f112.scrWhereNone": "GPS లొకేషన్ లేదు. దగ్గరలోని గుర్తు, రోడ్డు పేరు లేదా కిలోమీటర్ రాయి: …", "f112.scrHosp": "రక్షారైడ్ యాప్ {h}కి తెలియజేసింది.", "f112.scrBlood": "రక్త గ్రూపు {b}.", "rep.call112First": "ఎవరైనా తీవ్రంగా గాయపడ్డారా? ముందు 112కి కాల్ చేసి, తర్వాత ఈ అలర్ట్ పంపండి.",
    },
    bn: {
      // nearby helper opt-in (public/helper.html)
      "helper.title": "কাছের সাহায্যকারী হন", "helper.lead": "আপনার 2 কিমির মধ্যে কোনো দুর্ঘটনার সতর্কবার্তা এলে এই পাতা জানাবে সেটি কত দূরে। যাবেন কি না, আপনিই ঠিক করুন।", "helper.privacy": "গোপনীয়তা: আমরা শুধু আপনার আনুমানিক অবস্থান (প্রায় 400 মিটারে গোল করা), আপনি প্রাথমিক চিকিৎসায় প্রশিক্ষিত কি না, এবং আপনার যোগদান কখন শেষ হবে (সর্বোচ্চ 12 ঘণ্টা) রাখি। নাম নেই, ফোন নম্বর নেই, অ্যাকাউন্ট নেই। আপনার অবস্থান আরোহী, পরিবার, হাসপাতাল বা জনসাধারণকে কখনো দেখানো হয় না।", "helper.trained": "আমি প্রাথমিক চিকিৎসায় প্রশিক্ষিত", "helper.optIn": "12 ঘণ্টার জন্য যোগ দিন", "helper.optOut": "এখনই সতর্কবার্তা বন্ধ করুন", "helper.renew": "আমার অবস্থান হালনাগাদ করে আবার শুরু করুন", "helper.on": "আপনি {time} পর্যন্ত কাছের সাহায্যকারী।", "helper.off": "আপনি যোগ দেননি।", "helper.needLoc": "যোগ দিতে অবস্থানের অনুমতি দিন। শুধু আনুমানিক অবস্থান রাখা হয়।", "helper.locating": "আপনার অবস্থান খোঁজা হচ্ছে…", "helper.inbox": "আপনার কাছের সতর্কবার্তা", "helper.none": "এখনো আপনার কাছে কোনো সতর্কবার্তা নেই। এই পাতা খোলা রাখুন; এটি নতুন সতর্কবার্তা দেখতে থাকে।", "helper.notice": "আপনার থেকে প্রায় {km} কিমি দূরে সড়ক দুর্ঘটনা", "helper.kind.sos": "আরোহীর ফোন থেকে SOS", "helper.kind.silent": "ধাক্কার পরে আরোহীর ফোন নীরব হয়ে গেছে", "helper.kind.bystander": "একজন পথচারী জানিয়েছেন", "helper.going": "আমি যাচ্ছি", "helper.goingSent": "ধন্যবাদ। হাসপাতাল ডেস্ক জানে একজন সাহায্যকারী আসছেন (আপনি কে, তা নয়)।", "helper.dir": "দুর্ঘটনাস্থলের পথ", "helper.firstAid": "প্রাথমিক চিকিৎসার ধাপ", "helper.closed": "এই সতর্কবার্তা বন্ধ হয়েছে বা এক ঘণ্টার বেশি পুরোনো।", "helper.call": "আপনি প্রথম পৌঁছালে আগে 112-এ ফোন করুন।", "helper.untested": "এই সুবিধা এখনো আসল সাহায্যকারীদের সঙ্গে পরীক্ষা করা হয়নি। যাওয়া আপনার ইচ্ছা: নিরাপদ হলে তবেই যান।", "helper.sim": "সিমুলেটেড সাহায্যকারী (বিচারক ডেমো)", "helper.cta": "প্রাথমিক চিকিৎসায় প্রশিক্ষিত? আপনার কাছের দুর্ঘটনার সতর্কবার্তা পান", "helper.error": "সার্ভারে পৌঁছানো গেল না: {e}", "helper.withdrawn": "সতর্কবার্তা বন্ধ হয়েছে। আপনার যোগদানের কোনো তথ্য রাখা হয়নি।",
      "skip": "মূল বিষয়বস্তুতে যান", "lang.label": "ভাষা", "call112": "112-এ কল করুন", "call108": "108-এ কল করুন",
      "ride.start": "রাইড শুরু করুন", "ride.stop": "থামান", "ride.pocket": "পকেট স্ক্রিন", "ride.notRiding": "রাইড চলছে না", "ride.riding": "রাইড চলছে",
      "ride.checking": "ধাক্কা যাচাই করা হচ্ছে…", "ride.sosSent": "SOS পাঠানো হয়েছে",
      "cd.title": "দুর্ঘটনা শনাক্ত হয়েছে", "cd.titleSos": "SOS", "cd.titleCheckin": "আপনি ঠিক আছেন?", "cd.textCheckin": "পাশ থেকে জোরে ধাক্কা লেগেছে, তারপর আপনার বাইক থেমে গেছে এবং আর চলেনি। আপনি ঠিক থাকলে \"আমি ঠিক আছি\" চাপুন। কেউ সাড়া না দিলে আপনার লোকেশন সহ সতর্কবার্তা নিকটতম ট্রমা হাসপাতালের ডেস্কে যাবে।", "cd.sayCheckin": "আপনি ঠিক আছেন? \"আমি ঠিক আছি\" চাপুন, নইলে SOS পাঠানো হবে।",
      "cd.text": "তারপর আপনার লোকেশন সহ সতর্কবার্তা নিকটতম ট্রমা হাসপাতালের ডেস্কে যাবে, এবং আপনি এক ট্যাপে 112-এ কল ও আপনার জরুরি যোগাযোগকে মেসেজ পাঠানোর সুযোগ পাবেন।",
      "cd.ok": "আমি ঠিক আছি — বাতিল করুন", "cd.now": "এখনই পাঠান",
      "cd.fall": "ধাক্কার ঠিক আগে আপনার ফোন {s} সেকেন্ড ধরে নিচে পড়েছে। যদি শুধু ফোন পড়ে থাকে আর আপনি ঠিক থাকেন, তাহলে \"আমি ঠিক আছি\" চাপুন।",
      "cd.sayStart": "দুর্ঘটনা শনাক্ত হয়েছে। বাতিল করতে \"আমি ঠিক আছি\" চাপুন।", "cd.sayLeft": "{n} সেকেন্ডে SOS পাঠানো হবে। বাতিল করতে \"আমি ঠিক আছি\" চাপুন।", "cd.left": "{n} সেকেন্ডে SOS",
      "vc.toggle": "কণ্ঠস্বরে বাতিল: কাউন্টডাউনের সময় দুবার “আমি ঠিক আছি” বলুন (ট্যাপ করাও কাজ করে)", "vc.phrase": "আমি ঠিক আছি",
      "vc.listening": "শুনছি। বাতিল করতে দুবার “{p}” বলুন।", "vc.heardOnce": "“{p}” শুনেছি। বাতিল করতে আরেকবার বলুন।", "vc.cancelled": "কণ্ঠস্বরে বাতিল করা হয়েছে।",
      "vc.distress": "সাহায্যের ডাক শোনা গেছে। SOS পাঠানো হবে।", "vc.unavailable": "এই ব্রাউজারে কণ্ঠস্বরে বাতিল করা যায় না। \"আমি ঠিক আছি\" চাপুন।",
      "vc.stopped": "কণ্ঠস্বরে বাতিল বন্ধ হয়ে গেছে। \"আমি ঠিক আছি\" চাপুন।",
      "pk.starting": "শুরু হচ্ছে…", "pk.noSensor": "মোশন সেন্সর থেকে কোনো রিডিং নেই: দুর্ঘটনা শনাক্তকরণ চলছে না", "pk.waiting": "ফোনটি পকেটে বা মাউন্টে রাখুন…",
      "pk.calibrating": "স্থির থাকুন: ফোনটি কীভাবে আছে তা শেখা হচ্ছে (3 সেকেন্ড)", "pk.checking": "একটি ধাক্কা যাচাই করা হচ্ছে…", "pk.watching": "দুর্ঘটনার দিকে নজর রাখা হচ্ছে",
      "pk.ready": "প্রস্তুত · ঘণ্টায় 15 কিমির বেশি গতিতে চালু হয়", "pk.keep": "এই স্ক্রিন চালু রাখুন। এটি বন্ধ হলে বা আপনি অন্য অ্যাপে গেলে, ফোনে দুর্ঘটনা শনাক্তকরণ থেমে যায় (ব্রাউজারের সীমাবদ্ধতা)।",
      "pk.holdSos": "SOS-এর জন্য 2 সেকেন্ড চেপে ধরুন", "pk.holdExit": "অ্যাপ দেখাতে চেপে ধরুন · অথবা দুই আঙুলে চেপে ধরুন", "pk.dropTitle": "ফোন পড়ে গেছে?",
      "pk.dropText": "ফোনটি পড়েছে, কিন্তু আপনি এখনও চলছেন। থামলে দেখে নিন এটি নিরাপদে আছে কি না।", "pk.dropOk": "সব ঠিক আছে",
      "ok.title": "আপনি ঠিক আছেন জেনে ভালো লাগল", "ok.sms": "আমার যোগাযোগকে মেসেজ করুন যে আমি ঠিক আছি", "ok.smsFamily": "পরিবারকে মেসেজ করুন যে আমি ঠিক আছি", "ok.dismiss": "বন্ধ করুন",
      "ok.note": "আপনি নিজের মেসেজিং অ্যাপে পাঠান না চাপা পর্যন্ত কিছুই পাঠানো হয় না।",
      "sos.back": "‹ রাইড অ্যাপ", "sos.firstAid": "প্রাথমিক চিকিৎসা গাইড ›", "sos.helpComing": "সাহায্য আসছে", "sos.bySms": "SMS-এ SOS", "sos.track": "লাইভ ট্র্যাকিং",
      "sos.sendSms": "SOS SMS পাঠান", "sos.imOk": "আমি ঠিক আছি — হাসপাতালকে জানান", "sos.call112sub": "সব জরুরি অবস্থা (পুলিশ, দমকল, অ্যাম্বুলেন্স)", "sos.call108sub": "অ্যাম্বুলেন্স",
      "sos.callMe": "আমার জরুরি যোগাযোগকে কল করুন", "sos.noContact": "কোনো যোগাযোগ সেভ করা নেই: আপনার প্রোফাইলে যোগ করুন", "sos.share": "আমার লাইভ লোকেশন শেয়ার করুন",
      "sos.shareSub": "আপনি কোথায় আছেন তার ম্যাপ লিঙ্ক পাঠায়", "sos.shareWait": "এখনও লোকেশন খোঁজা হচ্ছে… কয়েক সেকেন্ড পরে আবার চেষ্টা করুন",
      "sos.nearest": "নিকটতম ট্রমা হাসপাতাল", "sos.finding": "আপনার লোকেশন খোঁজা হচ্ছে…", "sos.dir": "পথনির্দেশ", "sos.callHosp": "হাসপাতালে কল করুন",
      "sos.forHelper": "যিনি সাহায্য করছেন তাঁর জন্য", "sos.where": "আমি কোথায় আছি",
      "sos.note": "অ্যাপটি একবার খোলার পর এই স্ক্রিন ইন্টারনেট ছাড়াও কাজ করে। কল ও SMS মোবাইল ডেটা নয়, ফোন নেটওয়ার্ক দিয়ে যায়। ব্রাউজার নিজে কল করতে পারে না, তাই প্রতিটি কলের জন্য আপনাকে ট্যাপ করতে হবে। হাসপাতালের সময় সরলরেখার আনুমানিক হিসাব; আমাদের তালিকার বেশিরভাগ ফোন নম্বর এখনও যাচাই করা হয়নি, তাই 108-এ কল করে হাসপাতালের নাম বলুন।",
      "sos.hospMeta": "{km} কিমি · অ্যাম্বুলেন্সে প্রায় {min} মিনিট (সরলরেখার আনুমানিক হিসাব) · ট্রমা স্তর {lvl}",
      "sos.lvlAssumed": "(হাসপাতালের ধরন থেকে অনুমান, যাচাই করা হয়নি)", "sos.lvlReported": "(একটি সংবাদ প্রতিবেদন থেকে, সরকারি তালিকা থেকে নয়)",
      "sos.noPhone": "আমাদের তালিকায় যাচাই করা ফোন নম্বর নেই: 108-এ কল করে এই হাসপাতালের নাম বলুন।", "sos.dirData": "পথনির্দেশের জন্য মোবাইল ডেটা লাগবে।", "sos.alsoNear": "কাছাকাছি আরও: {list}।",
      "sos.noList": "হাসপাতালের তালিকা এখনও এই ফোনে নেই", "sos.noListNote": "তালিকা সেভ করতে ডেটা চালু রেখে রাইড অ্যাপ একবার খুলুন। 108-এ কল করুন: তাঁরা নিকটতম ট্রমা সেন্টার জানেন।",
      "sos.noHosp": "আমাদের তালিকায় কোনো হাসপাতাল নেই", "sos.locNeeded": "নিকটতম হাসপাতাল খুঁজতে লোকেশন দরকার", "sos.noLoc": "লোকেশন নেই: {e}",
      "sos.noGeo": "এই ব্রাউজার লোকেশন দেয় না।", "sos.gpsNow": "এখনকার GPS", "sos.lastKnown": "শেষ জানা", "sos.minAgo": "{n} মিনিট আগে", "sos.justNow": "এইমাত্র",
      "sos.alertSent": "সতর্কবার্তা পাঠানো হয়েছে", "sos.alertSentWhen": "সতর্কবার্তা পাঠানো হয়েছে {when}", "sos.away": "প্রায় {m} মিনিট দূরে", "sos.suggested": "প্রস্তাবিত হাসপাতাল: {h}",
      "sos.smsMeta": "ডেটা সংযোগ ছিল না ({when}): SOS আপনার যোগাযোগের জন্য একটি SMS-এ গেছে। সেটি সত্যিই পাঠানো হয়েছে কি না দেখুন, এবং 112-এ কল করুন",
      "sos.stAlerted": "হাসপাতালকে জানানো হয়েছে", "sos.stAccepted": "হাসপাতাল গ্রহণ করেছে: তাঁরা আপনার অপেক্ষায় আছেন", "sos.stArrived": "হাসপাতালে পৌঁছেছেন", "sos.stClosed": "বন্ধ",
      "sos.toldOk": "আপনি তাঁদের জানিয়েছেন যে আপনি ঠিক আছেন", "sos.okNote": "আপনি হাসপাতাল ডেস্ককে জানিয়েছেন যে আপনি ঠিক আছেন। তাঁরা তবুও যাচাই করতে কল করতে পারেন।",
      "sos.okDone": "হাসপাতাল ডেস্কে এখন \"রাইডার ঠিক আছেন\" দেখাচ্ছে। তাঁরা তবুও যাচাই করতে কল করতে পারেন।",
      "sos.okFail": "হাসপাতাল ডেস্কে পৌঁছানো যায়নি। অ্যাম্বুলেন্স আসতে থাকলে, 112-এ কল করে জানান যে আপনি ঠিক আছেন।",
      "rep.ctx": "ঘটনাস্থলে যে কেউ", "rep.eyebrow": "অ্যাপ নেই · লগইন নেই · নাম নেই", "rep.title": "রাস্তায় কেউ আহত হয়েছেন।",
      "rep.safe": "আগে নিজে নিরাপদ থাকুন: যানবাহন থেকে দূরে দাঁড়ান। আপনার নাম জিজ্ঞেস করা হবে না।", "rep.where": "আপনার লোকেশন", "rep.locating": "আপনার লোকেশন খোঁজা হচ্ছে…",
      "rep.nogps": "লোকেশন বন্ধ। লোকেশনের অনুমতি দিন, অথবা 112-কে কাছাকাছি কোনো চিহ্নের কথা বলুন।",
      "rep.see": "আপনি কী দেখছেন?", "rep.seeHint": "যে ছবিগুলো মেলে সেগুলোতে ট্যাপ করুন।", "rep.crash": "দুর্ঘটনা", "rep.bleeding": "প্রচুর রক্তপাত",
      "rep.notBreathing": "শ্বাস নিচ্ছেন না", "rep.fire": "আগুন", "rep.howmany": "কতজন আহত?", "rep.conscious": "আহত ব্যক্তি কি জেগে আছেন ও কথা বলছেন?",
      "rep.yes": "হ্যাঁ", "rep.no": "না", "rep.dk": "জানি না", "rep.photo": "ঘটনাস্থলের ছবি (ঐচ্ছিক, হাসপাতালের কাজে লাগে)", "rep.photoBtn": "ছবি তুলুন",
      "rep.send": "হাসপাতালে সতর্কবার্তা পাঠান", "rep.sending": "পাঠানো হচ্ছে…", "rep.waitGps": "আপনার লোকেশনের অপেক্ষা…", "rep.yourcode": "এই কোডটি 112-কে পড়ে শোনান",
      "rep.track": "লাইভ অবস্থা", "rep.firstaid": "প্রাথমিক চিকিৎসার ধাপ", "rep.lawh": "আইন আপনাকে রক্ষা করে",
      "rep.law": "সাহায্য করার জন্য আপনার বিরুদ্ধে কোনো মামলা হবে না (MV Act ধারা 134A)। পুলিশ বা হাসপাতাল আপনাকে নাম দিতে বাধ্য করতে পারে না, এবং হাসপাতাল আপনার কাছে টাকা চাইতে পারে না। গোল্ডেন আওয়ারে আহতকে হাসপাতালে নিয়ে গেলে রাহবীর প্রকল্পে ₹25,000 পেতে পারেন।",
      "rep.script": "\"সড়ক দুর্ঘটনা। রক্ষারাইড কোড {c}। লোকেশন {lat}, {lon}।\"", "rep.hosp": "{h}-কে জানানো হয়েছে (প্রায় {m} মিনিট দূরে)।",
      "rep.err": "পাঠানো যায়নি ({e})। দয়া করে এখনই 112-এ কল করে উপরের লোকেশন পড়ে শোনান।", "rep.sent": "সতর্কবার্তা পাঠানো হয়েছে।",
      "ride.helmetQ": "এই যাত্রায় হেলমেট পরেছেন?", "ride.helmetYes": "হেলমেট পরা", "ride.helmetNo": "হেলমেট নেই", "ride.helmetNote": "SOS-এর সঙ্গে পাঠানো হয়, যাতে ট্রমা দল জানতে পারে। পরের যাত্রায় আবার জিজ্ঞেস করা হবে; বদলাতে আবার ট্যাপ করুন।", "rep.helmet": "আহত চালক কি হেলমেট পরে আছেন?", "rep.helmetDk": "বলা যাচ্ছে না",
      // hospital routing: nearer hospitals passed over, re-routing, desk capability status (lib/triage.js, lib/requests.js)
      "route.skippedHead": "কাছের যে হাসপাতালগুলো বাদ গেছে", "route.skipRow": "{name}, প্রায় {min} মিনিট: {why}", "route.skip.level": "এই আঘাতের জন্য ট্রমা স্তর কম", "route.skip.level_unknown": "ট্রমা স্তর অজানা", "route.skip.caveat": "কাজ না করার খবর (তারিখসহ অডিট বা সংবাদ প্রতিবেদন)", "route.skip.unavailable": "ডেস্ক জানিয়েছে প্রয়োজনীয় পরিষেবা এখন নেই (CT, ICU বা অপারেশন থিয়েটার)", "route.skip.higher_level": "৫ মিনিটের মধ্যে উচ্চতর ট্রমা স্তরের হাসপাতাল আছে", "route.skip.rahat": "PM-RAHAT বিনামূল্যে চিকিৎসার ট্রমা সেন্টার মাত্র কয়েক মিনিট বেশি দূরে", "route.skip.diverting": "ডেস্ক রোগীদের অন্যত্র পাঠাচ্ছে", "route.moved": "{from} থেকে {to}-তে সরানো হয়েছে: {from} জানিয়েছে {what} এখন নেই।", "route.movedNone": "{from} জানিয়েছে {what} এখন নেই এবং জিজ্ঞাসা করার মতো আর কোনো সক্ষম হাসপাতাল নেই। 108 বা 112-এ কল করুন।", "route.advice": "এটি 108 ও হাসপাতাল ডেস্কের জন্য পরামর্শ; অ্যাম্বুলেন্স কোথায় যাবে তা 108 ডিসপ্যাচ ঠিক করে।", "desk.notAvailable": "এখন পাওয়া যাচ্ছে না:", "desk.cap.ct": "CT", "desk.cap.icu": "ICU", "desk.cap.ot": "অপারেশন থিয়েটার", "desk.notAvailableNote": "কোনো পরিষেবা নেই বলে চিহ্নিত করলে, যে রোগীর সেটি দরকার তার সতর্কতা পরের সক্ষম হাসপাতালে চলে যায়।", "desk.withdrawn": "আপনি {what} নেই বলে চিহ্নিত করেছেন; সতর্কতা পরের সক্ষম হাসপাতালে গেছে।", "desk.caveat": "তথ্য সতর্কতা", "desk.empanelLead": "PM-JAY / GJAY তালিকাভুক্তি: সূত্র, নিশ্চিত নয়",
      // 112 fallback on the rider's SOS result (lib/call112.js) and the bystander report page
      "f112.title": "সাহায্য এখনও ফোন করেনি? 112-এ কল করুন", "f112.sms112": "112-এ আমার লোকেশন SMS করুন", "f112.smsContact": "আমার পরিচিতকে আমার লোকেশন SMS করুন", "f112.readOut": "কলে এটি পড়ে শোনান", "f112.note": "আপনি ট্যাপ না করা পর্যন্ত কোনো কল বা SMS যাবে না। SMS-এর চেয়ে কল দ্রুত। 112 SMS-কেও একটি মাধ্যম হিসেবে দেখায় (112.gov.in); আমরা ওড়িশায় 112-এ SMS পাঠিয়ে পরীক্ষা করিনি।", "f112.scrCrash": "সড়ক দুর্ঘটনা। একজন দুই-চাকার চালক আহত।", "f112.scrWhere": "লোকেশন {lat}, {lon}।", "f112.scrWhereNone": "GPS লোকেশন নেই। কাছের চিহ্ন, রাস্তার নাম বা কিলোমিটার পাথর: …", "f112.scrHosp": "রক্ষারাইড অ্যাপ {h}-কে জানিয়েছে।", "f112.scrBlood": "রক্তের গ্রুপ {b}।", "rep.call112First": "কেউ গুরুতর আহত? আগে 112-এ কল করুন, তারপর এই সতর্কতা পাঠান।",
    },
  };

  const code = l => (l && Object.prototype.hasOwnProperty.call(LANGS, l) ? l : "en");
  const fmt = (s, v = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));
  const placeholders = s => (String(s).match(/\{\w+\}/g) || []).sort();
  const has = key => Object.prototype.hasOwnProperty.call(STRINGS.en, key);
  /** The text for `key` in `lang`, falling back to English, then to the key itself (never undefined). */
  function t(lang, key, vars) {
    const own = STRINGS[code(lang)][key];
    const s = typeof own === "string" && own.trim() ? own : STRINGS.en[key];
    return fmt(s == null ? key : s, vars);
  }
  /** Keys of English missing, empty, or with different {placeholders} in `lang`; also keys English does not have. */
  function missingKeys(lang) {
    const out = [], L = STRINGS[lang] || {};
    for (const k of Object.keys(STRINGS.en)) {
      const v = L[k];
      if (typeof v !== "string" || !v.trim()) out.push(k);
      else if (placeholders(v).join() !== placeholders(STRINGS.en[k]).join()) out.push(k + " (placeholders)");
    }
    for (const k of Object.keys(L)) if (!has(k)) out.push(k + " (not in English)");
    return out;
  }
  /** The person's own saved choice wins, then the first of the browser's languages we have, then English. */
  function pickLang({ saved, navLangs } = {}) {
    if (saved && LANGS[saved]) return saved;
    for (const l of navLangs || []) { const c = String(l || "").toLowerCase().split(/[-_]/)[0]; if (LANGS[c]) return c; }
    return "en";
  }
  function load(storage) { try { const v = storage && storage.getItem(STORAGE_KEY); return v && LANGS[v] ? v : null; } catch { return null; } }
  function save(storage, lang) { try { if (storage && LANGS[lang]) storage.setItem(STORAGE_KEY, lang); } catch {} }

  // ---------- DOM helpers (only touch the document passed in) ----------
  /** Fill [data-i18n] text, [data-i18n-aria] aria-label, [data-i18n-title] title, and set <html lang>. */
  function applyTo(doc, lang) {
    lang = code(lang);
    if (doc.documentElement) doc.documentElement.lang = lang;
    const each = (sel, fn) => doc.querySelectorAll(sel).forEach(fn);
    each("[data-i18n]", el => { el.textContent = t(lang, el.getAttribute("data-i18n")); });
    each("[data-i18n-aria]", el => { el.setAttribute("aria-label", t(lang, el.getAttribute("data-i18n-aria"))); });
    each("[data-i18n-title]", el => { el.setAttribute("title", t(lang, el.getAttribute("data-i18n-title"))); });
    return lang;
  }
  /** Put the six languages in a <select> (each named in its own script, with its lang attribute) and select one. */
  function fillPicker(select, lang) {
    const doc = select.ownerDocument;
    select.textContent = "";
    for (const [k, v] of Object.entries(LANGS)) { const o = doc.createElement("option"); o.value = k; o.textContent = v.name; o.setAttribute("lang", k); select.appendChild(o); }
    select.value = code(lang);
  }
  /** One call per page: pick the language, paint the page, wire the picker. onChange(lang) runs after each switch. */
  function init(doc, { select, storage, navLangs, onChange } = {}) {
    let lang = pickLang({ saved: load(storage), navLangs });
    applyTo(doc, lang);
    if (select) {
      fillPicker(select, lang);
      select.addEventListener("change", () => { lang = code(select.value); save(storage, lang); applyTo(doc, lang); if (onChange) onChange(lang); });
    }
    return { get lang() { return lang; }, t: (key, vars) => t(lang, key, vars) };
  }

  return { LANGS, NEEDS_REVIEW, STORAGE_KEY, STRINGS, code, fmt, placeholders, has, t, missingKeys, pickLang, load, save, applyTo, fillPicker, init };
});
