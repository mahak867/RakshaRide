/* Bystander first aid for the helmet QR page (public/help.html): the guided steps, all text in six languages,
 * the Good Samaritan rights with their citations, the CPR metronome timing, the offline SMS builder, the compact
 * helmet-QR fragment and the "I'm helping" retry queue. Pure functions and data, no DOM, so it can be unit-tested
 * in Node and loaded in the page with a plain <script> tag (window.RRFirstAid).
 *
 * Medical content follows (see SOURCES at the end of this file): AHA 2025 Adult BLS; AHA/American Red Cross 2024
 * First Aid; Resuscitation Council UK 2025 First Aid and Adult BLS (aligned with ERC 2025); MoHFW 2021 MPW
 * emergency-care manual (helmet: do not remove, open the visor); Transport for NSW motorcycle first aid (a
 * full-face helmet comes off only if the airway is not clear and the rider cannot breathe, by two people).
 * Every language other than English is an unreviewed draft (NEEDS_REVIEW). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRFirstAid = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const LANGS = {
    en: { name: "English", voice: "en-IN" },
    hi: { name: "हिन्दी", voice: "hi-IN" },
    or: { name: "ଓଡ଼ିଆ", voice: "or-IN" },
    ta: { name: "தமிழ்", voice: "ta-IN" },
    te: { name: "తెలుగు", voice: "te-IN" },
    bn: { name: "বাংলা", voice: "bn-IN" },
  };
  // All five Indian-language versions were drafted without a native-speaker or clinical review.
  const NEEDS_REVIEW = ["hi", "or", "ta", "te", "bn"];

  // ---------- the guided flow ----------
  // kind: ask (yes/no), info (Next), call (Next + call buttons), cpr (coach), end.
  // `alt` buttons jump elsewhere (e.g. breathing came back during CPR).
  const START = "safe";
  const FLOW = {
    safe: { kind: "ask", yes: "resp", no: "unsafe" },
    unsafe: { kind: "info", next: "safe" },
    resp: { kind: "ask", yes: "awake", no: "call", record: "responsive" },
    call: { kind: "call", next: "breath" },
    awake: { kind: "info", next: "callAwake" },
    callAwake: { kind: "call", text: "call", next: "bleed" },
    breath: { kind: "ask", yes: "recovery", no: "helmet", record: "breathing" },
    helmet: { kind: "info", next: "cpr" },
    cpr: { kind: "cpr", alt: [{ label: "breathingBack", to: "recovery" }, { label: "helpArrived", to: "handover" }] },
    recovery: { kind: "info", next: "bleed", alt: [{ label: "stoppedBreathing", to: "helmet" }] },
    bleed: { kind: "ask", yes: "pressure", no: "warm", record: "bleeding" },
    pressure: { kind: "info", next: "warm" },
    warm: { kind: "info", next: "handover" },
    handover: { kind: "end" },
  };

  // ---------- CPR metronome ----------
  // AHA 2025 and RC UK 2025: compress at 100–120 per minute. 110 sits in the middle of the band.
  const CPR_RATE = { min: 100, max: 120 };
  const CPR_BPM = 110;
  const SWAP_EVERY_MS = 120000;   // AHA 2025: reasonable to switch compressors about every 2 minutes
  const beatIntervalMs = (bpm = CPR_BPM) => 60000 / bpm;
  /** Beats (in seconds, AudioContext time) to schedule between `now` and `horizon`, starting at `next`.
   *  If the tab was asleep and `next` fell far behind, restart just ahead of now instead of firing a burst. */
  function scheduleBeats(now, horizon, next, bpm = CPR_BPM) {
    const step = 60 / bpm, beats = [];
    if (next < now - 0.2) next = now + 0.05;
    while (next < horizon) { beats.push(next); next += step; }
    return { beats, next };
  }

  // ---------- text ----------
  const fmt = (s, v = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));

  const STRINGS = {
    en: {
      ui: {
        title: "Help this rider", ctx: "Bystander help", langLabel: "Language",
        call112: "Call 112", call112sub: "Emergency: police, fire, ambulance", call108: "108 Ambulance",
        next: "Next", back: "Back", yes: "Yes", no: "No", restart: "Start again", stepOf: "Step {n}",
        voiceOn: "Voice on", voiceOff: "Voice off", noVoice: "No voice for this language on this phone",
        offline: "No internet. This page still works. If a call does not connect, send an SMS to 112.",
        smsHead: "Send an SMS with your location", sms112: "SMS 112", smsContact: "SMS rider's emergency contact",
        smsNote: "112 takes SMS as well as calls (Ministry of Home Affairs, ERSS). A call is faster; send the SMS if the call does not connect.",
        locating: "Finding your location…", locOk: "Location found (±{m} m)", locNone: "Location not available. Tell 112 the nearest landmark, road name or km stone.",
        patient: "Rider's medical details", blood: "Blood group", cond: "Conditions / allergies", fromQr: "From the helmet QR (saved on the sticker by the rider)",
        helping: "I'm helping: tell the hospital (no name needed)",
        helpLinked: "Thank you. {h} knows help is on scene (ambulance about {m} min).",
        helpNotLinked: "Thank you. No alert from this rider is active yet. Please call 112.",
        helpQueued: "No connection. Saved: it will be sent when the phone is back online. Please call 112 now.",
        helpSentLater: "Your earlier \"I'm helping\" message has now been sent.",
        helpNoId: "This page was not opened from a helmet QR, so there is no rider to link. Please call 112.",
        scriptHead: "What to tell 112",
        scrCrash: "Road crash. A two-wheeler rider is injured.",
        scrWhere: "Location: {loc}.", scrWhereNone: "Location: [say the nearest landmark, road, village or km stone].",
        scrAwake: "The rider is awake.", scrUnresp: "The rider is not responding.", scrBreathing: "They are breathing.",
        scrNotBreathing: "They are not breathing normally. CPR has started.", scrBleeding: "There is heavy bleeding.",
        scrBlood: "Blood group {b}.", scrStay: "Then stay on the line and do what the operator says.",
        cprStart: "Start the beat", cprStop: "Pause", cprCount: "Pushes", cprTime: "Time", cprRate: "{n} per minute",
        cprSwap: "2 minutes: if someone else can, swap now",
        cprSay: "Push hard and fast in the centre of the chest. Push with the beat.",
        breathingBack: "They are breathing normally now", helpArrived: "The ambulance team has taken over", stoppedBreathing: "Breathing stopped",
        lawHead: "You are protected by law",
        rights: [
          "You cannot be held liable in any civil or criminal case for helping in good faith.",
          "You do not have to give your name, phone number or address to the police, the hospital or anyone. It is your choice.",
          "The hospital cannot detain you, and cannot ask you to pay or deposit money for the victim's treatment.",
          "Once the victim is admitted to hospital you are free to leave. You can ask the hospital for an acknowledgement.",
          "Being a witness is your choice. If you agree, you are examined only once, at a time and place convenient to you; video conferencing can be used.",
          "You must be treated with respect, without discrimination on grounds of religion, nationality, caste or sex. Officials who force a Good Samaritan face disciplinary action.",
        ],
        rahveer: "Rah-Veer award: ₹25,000 and a certificate for saving the life of a road crash victim by taking them to hospital within the golden hour (the first hour), up to 5 times a year. A district committee decides.",
        cashless: "The victim's treatment: cashless, up to ₹1.5 lakh per victim for up to 7 days from the crash, at designated hospitals. Do not delay care over money.",
        srcHead: "Sources",
        medNote: "These are first aid steps for people with no training. They do not replace a first aid course.",
        reviewNote: "",
      },
      steps: {
        safe: { t: "Is it safe to go near?", b: ["Stop traffic only if you can do it safely: hazard lights on, warn other vehicles, stand off the road.", "Watch for fire, leaking fuel and moving traffic. Do not become a second casualty."], q: "Is the place safe now?" },
        unsafe: { t: "Stay back and call 112", b: ["Do not go near until it is safe.", "Call 112 now and tell them it is not safe.", "Warn traffic from a safe place."] },
        resp: { t: "Does the rider respond?", b: ["Kneel by their side. Tap the shoulder and shout: \"Can you hear me?\"", "Do not shake them, and do not move the head or neck."], q: "Do they open their eyes, speak or move?" },
        call: { t: "Call 112 now", b: ["Put the phone on speaker so your hands stay free.", "112 is India's single emergency number. 108 is the National Ambulance Service number.", "If the call does not connect, send the SMS below."] },
        awake: { t: "They are awake", b: ["Tell them help is coming. Ask them to keep still.", "Leave the helmet on, unless they take it off themselves. You can lift the visor.", "Do not move them unless there is fire or traffic danger."] },
        breath: { t: "Is the rider breathing normally?", b: ["Lift the visor; do not take the helmet off yet.", "Look at the chest and listen for breathing.", "Gasping, or only an occasional breath, is NOT normal breathing."], q: "Breathing normally?" },
        helmet: { t: "Not breathing: CPR is needed", b: ["CPR needs the person flat on their back on a firm surface.", "A full-face helmet has to come off for CPR. Use two people: one holds the head and neck still from below; the other spreads the sides of the helmet and slides it off straight, without tilting the head.", "If you are alone, do not wait: start pushing on the chest."] },
        cpr: { t: "Hands-only CPR", b: ["Heel of one hand on the centre of the chest, the other hand on top. Keep your arms straight.", "Push down hard, at least 5 cm (not more than 6 cm), then let the chest come fully back up.", "Push with the beat: 100 to 120 times a minute. Do not stop.", "If someone else is here, ask them to press on any heavy bleeding and to bring an AED if there is one. Switch the AED on and follow its voice.", "If you can, swap with another helper about every 2 minutes."] },
        recovery: { t: "Breathing but not responding", b: ["Leave the helmet on. Lift the visor so you can watch the breathing.", "Kneel behind the head and hold the head and neck still, in line with the body.", "Do not roll an injured person into the recovery position. Keep them as you found them.", "If they vomit or gurgle and the airway gets blocked, the airway comes first: with helpers, roll them onto their side as one unit, keeping head, neck and body in line.", "Keep checking the breathing. If it stops, start CPR."] },
        bleed: { t: "Heavy bleeding?", b: ["Look for blood pooling, spurting or soaking through clothes."], q: "Is there heavy bleeding?" },
        pressure: { t: "Press on the wound", b: ["Press firmly on the wound with a clean cloth, scarf or your hand.", "Keep pressing hard for at least 10 minutes. Do not lift it to check."] },
        warm: { t: "Keep them warm, talk, wait", b: ["Cover them with a jacket or dry cloth to keep them warm.", "Talk calmly. Tell them help is coming.", "Do not move them unless they are in danger (fire, traffic).", "Keep watching the breathing until the ambulance arrives."] },
        handover: { t: "When the ambulance arrives", b: ["Tell the crew what happened, what you saw and what you did (CPR, pressure).", "Show them this page: the rider's blood group and conditions are on it.", "You do not have to give your name. Your legal rights are below."] },
      },
    },

    hi: {
      ui: {
        title: "इस सवार की मदद करें", ctx: "राहगीर सहायता", langLabel: "भाषा",
        call112: "112 पर कॉल करें", call112sub: "आपातकाल: पुलिस, फ़ायर, एम्बुलेंस", call108: "108 एम्बुलेंस",
        next: "आगे", back: "पीछे", yes: "हाँ", no: "नहीं", restart: "फिर से शुरू करें", stepOf: "चरण {n}",
        voiceOn: "आवाज़ चालू", voiceOff: "आवाज़ बंद", noVoice: "इस फ़ोन में इस भाषा की आवाज़ नहीं है",
        offline: "इंटरनेट नहीं है। यह पेज फिर भी काम करता है। कॉल न लगे तो 112 पर SMS भेजें।",
        smsHead: "अपनी लोकेशन के साथ SMS भेजें", sms112: "112 को SMS", smsContact: "सवार के आपातकालीन संपर्क को SMS",
        smsNote: "112 कॉल के साथ SMS भी लेता है (गृह मंत्रालय, ERSS)। कॉल करना तेज़ है; कॉल न लगे तो SMS भेजें।",
        locating: "आपकी लोकेशन ढूँढ रहे हैं…", locOk: "लोकेशन मिल गई (±{m} मी)", locNone: "लोकेशन नहीं मिली। 112 को पास का कोई निशान, सड़क का नाम या किलोमीटर पत्थर बताएँ।",
        patient: "सवार की चिकित्सा जानकारी", blood: "ब्लड ग्रुप", cond: "बीमारियाँ / एलर्जी", fromQr: "हेलमेट QR से (सवार ने स्टिकर में सहेजा)",
        helping: "मैं मदद कर रहा/रही हूँ: अस्पताल को बताएँ (नाम ज़रूरी नहीं)",
        helpLinked: "धन्यवाद। {h} को पता है कि मौके पर मदद है (एम्बुलेंस लगभग {m} मिनट)।",
        helpNotLinked: "धन्यवाद। इस सवार का कोई अलर्ट अभी सक्रिय नहीं है। कृपया 112 पर कॉल करें।",
        helpQueued: "कनेक्शन नहीं है। संदेश सहेज लिया है, इंटरनेट आते ही भेज दिया जाएगा। अभी 112 पर कॉल करें।",
        helpSentLater: "आपका पिछला \"मैं मदद कर रहा/रही हूँ\" संदेश अब भेज दिया गया है।",
        helpNoId: "यह पेज हेलमेट QR से नहीं खुला, इसलिए किसी सवार से नहीं जुड़ सकता। कृपया 112 पर कॉल करें।",
        scriptHead: "112 को क्या बताएँ",
        scrCrash: "सड़क दुर्घटना। एक दोपहिया सवार घायल है।",
        scrWhere: "लोकेशन: {loc}।", scrWhereNone: "लोकेशन: [पास का निशान, सड़क, गाँव या किलोमीटर पत्थर बताएँ]।",
        scrAwake: "सवार होश में है।", scrUnresp: "सवार कोई जवाब नहीं दे रहा।", scrBreathing: "साँस चल रही है।",
        scrNotBreathing: "साँस ठीक से नहीं चल रही। CPR शुरू किया है।", scrBleeding: "बहुत ख़ून बह रहा है।",
        scrBlood: "ब्लड ग्रुप {b}।", scrStay: "फिर लाइन पर रहें और ऑपरेटर जो कहे वही करें।",
        cprStart: "बीट शुरू करें", cprStop: "रोकें", cprCount: "दबाव", cprTime: "समय", cprRate: "{n} प्रति मिनट",
        cprSwap: "2 मिनट हो गए: कोई और हो तो अब बदल लें",
        cprSay: "छाती के बीच में ज़ोर से और तेज़ दबाएँ। बीट के साथ दबाएँ।",
        breathingBack: "अब ठीक से साँस ले रहा है", helpArrived: "एम्बुलेंस टीम ने संभाल लिया", stoppedBreathing: "साँस रुक गई",
        lawHead: "क़ानून आपकी रक्षा करता है",
        rights: [
          "अच्छी नीयत से मदद करने पर आप पर कोई दीवानी या आपराधिक मामला नहीं बन सकता।",
          "पुलिस, अस्पताल या किसी को भी अपना नाम, फ़ोन नंबर या पता देना ज़रूरी नहीं है। यह आपकी मर्ज़ी है।",
          "अस्पताल आपको रोक नहीं सकता, और घायल के इलाज के लिए आपसे पैसे या जमा राशि नहीं माँग सकता।",
          "घायल के अस्पताल में भर्ती होने के बाद आप जा सकते हैं। आप अस्पताल से पावती माँग सकते हैं।",
          "गवाह बनना आपकी मर्ज़ी है। अगर आप मानें, तो आपसे सिर्फ़ एक बार, आपकी सुविधा के समय और जगह पर पूछताछ होगी; वीडियो कॉन्फ़्रेंसिंग से भी हो सकती है।",
          "आपसे सम्मान से पेश आना होगा; धर्म, राष्ट्रीयता, जाति या लिंग के आधार पर कोई भेदभाव नहीं। नेक व्यक्ति पर दबाव डालने वाले अधिकारियों पर अनुशासनात्मक कार्रवाई होती है।",
        ],
        rahveer: "राह-वीर पुरस्कार: गोल्डन ऑवर (पहले एक घंटे) में घायल को अस्पताल पहुँचाकर जान बचाने पर ₹25,000 और प्रमाणपत्र, साल में 5 बार तक। फ़ैसला ज़िला समिति करती है।",
        cashless: "घायल का इलाज: नामित अस्पतालों में दुर्घटना से 7 दिन तक, प्रति घायल ₹1.5 लाख तक कैशलेस। पैसे के कारण इलाज में देर न करें।",
        srcHead: "स्रोत",
        medNote: "ये बिना प्रशिक्षण वाले लोगों के लिए प्राथमिक उपचार के चरण हैं। ये प्राथमिक उपचार कोर्स की जगह नहीं लेते।",
        reviewNote: "यह अनुवाद बिना जाँच का मसौदा है। असली उपयोग से पहले इसे किसी हिंदी भाषी व्यक्ति और डॉक्टर से जँचवाना ज़रूरी है। कुछ भी साफ़ न हो तो English चुनें।",
      },
      steps: {
        safe: { t: "क्या पास जाना सुरक्षित है?", b: ["ट्रैफ़िक तभी रोकें जब ऐसा करना सुरक्षित हो: हैज़र्ड लाइट जलाएँ, दूसरे वाहनों को सावधान करें, सड़क से हटकर खड़े हों।", "आग, लीक होते पेट्रोल और चलते ट्रैफ़िक पर नज़र रखें। ख़ुद दूसरे घायल न बनें।"], q: "क्या अब जगह सुरक्षित है?" },
        unsafe: { t: "दूर रहें और 112 पर कॉल करें", b: ["सुरक्षित होने तक पास न जाएँ।", "अभी 112 पर कॉल करें और बताएँ कि जगह सुरक्षित नहीं है।", "सुरक्षित जगह से ट्रैफ़िक को सावधान करें।"] },
        resp: { t: "क्या सवार जवाब देता है?", b: ["उनके पास घुटनों के बल बैठें। कंधा थपथपाएँ और ज़ोर से पूछें: \"क्या आप मुझे सुन सकते हैं?\"", "उन्हें झकझोरें नहीं, और सिर या गर्दन न हिलाएँ।"], q: "क्या वे आँखें खोलते, बोलते या हिलते हैं?" },
        call: { t: "अभी 112 पर कॉल करें", b: ["फ़ोन स्पीकर पर रखें ताकि आपके हाथ ख़ाली रहें।", "112 भारत का एक ही आपातकालीन नंबर है। 108 राष्ट्रीय एम्बुलेंस सेवा का नंबर है।", "कॉल न लगे तो नीचे से SMS भेजें।"] },
        awake: { t: "वे होश में हैं", b: ["बताएँ कि मदद आ रही है। उनसे स्थिर रहने को कहें।", "हेलमेट न उतारें, जब तक वे ख़ुद न उतारें। आप वाइज़र (शीशा) ऊपर कर सकते हैं।", "आग या ट्रैफ़िक का ख़तरा न हो तो उन्हें न हिलाएँ।"] },
        breath: { t: "क्या सवार ठीक से साँस ले रहा है?", b: ["वाइज़र ऊपर करें; अभी हेलमेट न उतारें।", "छाती को देखें और साँस की आवाज़ सुनें।", "हाँफना या कभी-कभार एक साँस लेना सामान्य साँस नहीं है।"], q: "क्या साँस सामान्य है?" },
        helmet: { t: "साँस नहीं: CPR ज़रूरी है", b: ["CPR के लिए व्यक्ति को सख़्त ज़मीन पर पीठ के बल सीधा लिटाना होता है।", "पूरे चेहरे वाला हेलमेट CPR के लिए उतारना पड़ता है। दो लोग करें: एक नीचे से सिर और गर्दन को स्थिर पकड़े; दूसरा हेलमेट के किनारे फैलाकर, सिर झुकाए बिना, सीधा खींचकर उतारे।", "अगर आप अकेले हैं तो इंतज़ार न करें: छाती दबाना शुरू करें।"] },
        cpr: { t: "सिर्फ़ हाथों से CPR", b: ["एक हथेली की एड़ी छाती के बीच में रखें, दूसरा हाथ उसके ऊपर। बाँहें सीधी रखें।", "कम से कम 5 सेमी (6 सेमी से ज़्यादा नहीं) ज़ोर से दबाएँ, फिर छाती को पूरा ऊपर आने दें।", "बीट के साथ दबाएँ: एक मिनट में 100 से 120 बार। रुकें नहीं।", "कोई और हो तो उनसे बहुत ख़ून बहने वाली जगह पर दबाने को कहें, और AED हो तो मँगवाएँ। AED चालू करें और उसकी आवाज़ के निर्देश मानें।", "हो सके तो लगभग हर 2 मिनट पर किसी दूसरे मददगार से बदल लें।"] },
        recovery: { t: "साँस चल रही है पर जवाब नहीं", b: ["हेलमेट न उतारें। वाइज़र ऊपर करें ताकि साँस दिखती रहे।", "सिर के पीछे घुटनों पर बैठें और सिर व गर्दन को शरीर की सीध में स्थिर पकड़ें।", "घायल व्यक्ति को करवट (रिकवरी पोज़िशन) में न लिटाएँ। जैसे मिले वैसे ही रहने दें।", "अगर उल्टी हो या गले में गड़गड़ाहट हो और साँस का रास्ता रुके, तो पहले साँस का रास्ता: दूसरों की मदद से उन्हें एक साथ करवट पर घुमाएँ, सिर, गर्दन और शरीर एक सीध में रखें।", "साँस पर नज़र रखें। साँस रुके तो CPR शुरू करें।"] },
        bleed: { t: "बहुत ख़ून बह रहा है?", b: ["ख़ून का जमा होना, तेज़ धार से निकलना या कपड़ों से रिसना देखें।"], q: "क्या बहुत ख़ून बह रहा है?" },
        pressure: { t: "घाव पर दबाएँ", b: ["साफ़ कपड़े, दुपट्टे या अपने हाथ से घाव पर ज़ोर से दबाएँ।", "कम से कम 10 मिनट तक ज़ोर से दबाए रखें। देखने के लिए हाथ न हटाएँ।"] },
        warm: { t: "गर्म रखें, बात करें, इंतज़ार करें", b: ["उन्हें जैकेट या सूखे कपड़े से ढककर गर्म रखें।", "शांति से बात करें। बताएँ कि मदद आ रही है।", "ख़तरा (आग, ट्रैफ़िक) न हो तो उन्हें न हिलाएँ।", "एम्बुलेंस आने तक साँस पर नज़र रखें।"] },
        handover: { t: "जब एम्बुलेंस आए", b: ["टीम को बताएँ कि क्या हुआ, आपने क्या देखा और क्या किया (CPR, दबाव)।", "उन्हें यह पेज दिखाएँ: इसमें सवार का ब्लड ग्रुप और बीमारियाँ हैं।", "आपको अपना नाम देना ज़रूरी नहीं है। आपके क़ानूनी अधिकार नीचे हैं।"] },
      },
    },

    or: {
      ui: {
        title: "ଏହି ଆରୋହୀଙ୍କୁ ସାହାଯ୍ୟ କରନ୍ତୁ", ctx: "ପଥଚାରୀ ସାହାଯ୍ୟ", langLabel: "ଭାଷା",
        call112: "112 କୁ ଫୋନ କରନ୍ତୁ", call112sub: "ଜରୁରୀକାଳୀନ: ପୋଲିସ, ଅଗ୍ନିଶମ, ଆମ୍ବୁଲାନ୍ସ", call108: "108 ଆମ୍ବୁଲାନ୍ସ",
        next: "ଆଗକୁ", back: "ପଛକୁ", yes: "ହଁ", no: "ନା", restart: "ପୁଣି ଆରମ୍ଭ କରନ୍ତୁ", stepOf: "ପର୍ଯ୍ୟାୟ {n}",
        voiceOn: "ସ୍ୱର ଚାଲୁ", voiceOff: "ସ୍ୱର ବନ୍ଦ", noVoice: "ଏହି ଫୋନରେ ଏହି ଭାଷାର ସ୍ୱର ନାହିଁ",
        offline: "ଇଣ୍ଟରନେଟ ନାହିଁ। ଏହି ପୃଷ୍ଠା ତଥାପି କାମ କରେ। ଫୋନ ନ ଲାଗିଲେ 112 କୁ SMS ପଠାନ୍ତୁ।",
        smsHead: "ଆପଣଙ୍କ ଅବସ୍ଥାନ ସହ SMS ପଠାନ୍ତୁ", sms112: "112 କୁ SMS", smsContact: "ଆରୋହୀଙ୍କ ଜରୁରୀ ସମ୍ପର୍କକୁ SMS",
        smsNote: "112 ଫୋନ ସହିତ SMS ମଧ୍ୟ ଗ୍ରହଣ କରେ (ଗୃହ ମନ୍ତ୍ରଣାଳୟ, ERSS)। ଫୋନ କରିବା ଶୀଘ୍ର; ଫୋନ ନ ଲାଗିଲେ SMS ପଠାନ୍ତୁ।",
        locating: "ଆପଣଙ୍କ ଅବସ୍ଥାନ ଖୋଜୁଛି…", locOk: "ଅବସ୍ଥାନ ମିଳିଲା (±{m} ମି)", locNone: "ଅବସ୍ଥାନ ମିଳିଲା ନାହିଁ। 112 କୁ ପାଖରେ ଥିବା କୌଣସି ଚିହ୍ନ, ରାସ୍ତାର ନାମ କିମ୍ବା କିଲୋମିଟର ପଥର କୁହନ୍ତୁ।",
        patient: "ଆରୋହୀଙ୍କ ଚିକିତ୍ସା ବିବରଣୀ", blood: "ରକ୍ତ ଗ୍ରୁପ", cond: "ରୋଗ / ଆଲର୍ଜି", fromQr: "ହେଲମେଟ QR ରୁ (ଆରୋହୀ ଷ୍ଟିକରରେ ରଖିଛନ୍ତି)",
        helping: "ମୁଁ ସାହାଯ୍ୟ କରୁଛି: ହସ୍ପିଟାଲକୁ ଜଣାନ୍ତୁ (ନାମ ଦରକାର ନାହିଁ)",
        helpLinked: "ଧନ୍ୟବାଦ। {h} ଜାଣେ ଯେ ଘଟଣାସ୍ଥଳରେ ସାହାଯ୍ୟ ଅଛି (ଆମ୍ବୁଲାନ୍ସ ପ୍ରାୟ {m} ମିନିଟ)।",
        helpNotLinked: "ଧନ୍ୟବାଦ। ଏହି ଆରୋହୀଙ୍କ କୌଣସି ସତର୍କ ସୂଚନା ଏବେ ସକ୍ରିୟ ନାହିଁ। ଦୟାକରି 112 କୁ ଫୋନ କରନ୍ତୁ।",
        helpQueued: "ସଂଯୋଗ ନାହିଁ। ସନ୍ଦେଶ ସଞ୍ଚିତ ହେଲା, ଇଣ୍ଟରନେଟ ଆସିଲେ ପଠାଯିବ। ଏବେ 112 କୁ ଫୋନ କରନ୍ତୁ।",
        helpSentLater: "ଆପଣଙ୍କ ପୂର୍ବ \"ମୁଁ ସାହାଯ୍ୟ କରୁଛି\" ସନ୍ଦେଶ ଏବେ ପଠାଗଲା।",
        helpNoId: "ଏହି ପୃଷ୍ଠା ହେଲମେଟ QR ରୁ ଖୋଲାଯାଇନାହିଁ, ତେଣୁ କୌଣସି ଆରୋହୀଙ୍କ ସହ ଯୋଡ଼ିହେବ ନାହିଁ। ଦୟାକରି 112 କୁ ଫୋନ କରନ୍ତୁ।",
        scriptHead: "112 କୁ କ'ଣ କହିବେ",
        scrCrash: "ସଡ଼କ ଦୁର୍ଘଟଣା। ଜଣେ ଦୁଇଚକିଆ ଆରୋହୀ ଆହତ।",
        scrWhere: "ଅବସ୍ଥାନ: {loc}।", scrWhereNone: "ଅବସ୍ଥାନ: [ପାଖ ଚିହ୍ନ, ରାସ୍ତା, ଗାଁ କିମ୍ବା କିଲୋମିଟର ପଥର କୁହନ୍ତୁ]।",
        scrAwake: "ଆରୋହୀ ସଚେତ ଅଛନ୍ତି।", scrUnresp: "ଆରୋହୀ କୌଣସି ଉତ୍ତର ଦେଉନାହାନ୍ତି।", scrBreathing: "ନିଶ୍ୱାସ ଚାଲିଛି।",
        scrNotBreathing: "ନିଶ୍ୱାସ ଠିକ୍ ଭାବେ ଚାଲୁନାହିଁ। CPR ଆରମ୍ଭ ହୋଇଛି।", scrBleeding: "ଅଧିକ ରକ୍ତସ୍ରାବ ହେଉଛି।",
        scrBlood: "ରକ୍ତ ଗ୍ରୁପ {b}।", scrStay: "ତା'ପରେ ଲାଇନରେ ରୁହନ୍ତୁ ଏବଂ ଅପରେଟର ଯାହା କହିବେ ତାହା କରନ୍ତୁ।",
        cprStart: "ବିଟ ଆରମ୍ଭ କରନ୍ତୁ", cprStop: "ରୋକନ୍ତୁ", cprCount: "ଚାପ", cprTime: "ସମୟ", cprRate: "ମିନିଟକୁ {n}",
        cprSwap: "2 ମିନିଟ ହେଲା: ଆଉ କେହି ଥିଲେ ଏବେ ବଦଳାନ୍ତୁ",
        cprSay: "ଛାତିର ମଝିରେ ଜୋରରେ ଓ ଶୀଘ୍ର ଚାପନ୍ତୁ। ବିଟ ସହ ଚାପନ୍ତୁ।",
        breathingBack: "ଏବେ ଠିକ୍ ଭାବେ ନିଶ୍ୱାସ ନେଉଛନ୍ତି", helpArrived: "ଆମ୍ବୁଲାନ୍ସ ଦଳ ଦାୟିତ୍ୱ ନେଲେ", stoppedBreathing: "ନିଶ୍ୱାସ ବନ୍ଦ ହେଲା",
        lawHead: "ଆଇନ ଆପଣଙ୍କୁ ସୁରକ୍ଷା ଦିଏ",
        rights: [
          "ସଦିଚ୍ଛାରେ ସାହାଯ୍ୟ କରିଥିବାରୁ ଆପଣଙ୍କ ବିରୁଦ୍ଧରେ କୌଣସି ଦେୱାନୀ କିମ୍ବା ଅପରାଧିକ ମାମଲା ହୋଇପାରିବ ନାହିଁ।",
          "ପୋଲିସ, ହସ୍ପିଟାଲ କିମ୍ବା କାହାକୁ ନିଜ ନାମ, ଫୋନ ନମ୍ବର କିମ୍ବା ଠିକଣା ଦେବା ବାଧ୍ୟତାମୂଳକ ନୁହେଁ। ଏହା ଆପଣଙ୍କ ଇଚ୍ଛା।",
          "ହସ୍ପିଟାଲ ଆପଣଙ୍କୁ ଅଟକାଇ ରଖିପାରିବ ନାହିଁ, କିମ୍ବା ଆହତଙ୍କ ଚିକିତ୍ସା ପାଇଁ ଆପଣଙ୍କଠାରୁ ଟଙ୍କା ବା ଜମା ମାଗିପାରିବ ନାହିଁ।",
          "ଆହତ ହସ୍ପିଟାଲରେ ଭର୍ତ୍ତି ହେବା ପରେ ଆପଣ ଚାଲିଯାଇପାରିବେ। ହସ୍ପିଟାଲରୁ ଏକ ସ୍ୱୀକୃତି ପତ୍ର ମାଗିପାରିବେ।",
          "ସାକ୍ଷୀ ହେବା ଆପଣଙ୍କ ଇଚ୍ଛା। ରାଜି ହେଲେ, ଆପଣଙ୍କୁ କେବଳ ଥରେ, ଆପଣଙ୍କ ସୁବିଧା ସମୟ ଓ ସ୍ଥାନରେ ପଚରାଯିବ; ଭିଡିଓ କନଫରେନ୍ସିଂରେ ମଧ୍ୟ ହୋଇପାରେ।",
          "ଆପଣଙ୍କ ସହ ସମ୍ମାନର ସହ ବ୍ୟବହାର କରାଯିବ; ଧର୍ମ, ଜାତୀୟତା, ଜାତି କିମ୍ବା ଲିଙ୍ଗ ଆଧାରରେ କୌଣସି ଭେଦଭାବ ନାହିଁ। ସାହାଯ୍ୟକାରୀଙ୍କ ଉପରେ ଚାପ ପକାଉଥିବା ଅଧିକାରୀଙ୍କ ବିରୁଦ୍ଧରେ ଶୃଙ୍ଖଳାଗତ କାର୍ଯ୍ୟାନୁଷ୍ଠାନ ହୁଏ।",
        ],
        rahveer: "ରାହ-ବୀର ପୁରସ୍କାର: ଗୋଲ୍ଡେନ ଆୱାର (ପ୍ରଥମ ଘଣ୍ଟା) ମଧ୍ୟରେ ଆହତଙ୍କୁ ହସ୍ପିଟାଲ ନେଇ ଜୀବନ ବଞ୍ଚାଇଲେ ₹25,000 ଓ ପ୍ରଶଂସାପତ୍ର, ବର୍ଷକୁ 5 ଥର ପର୍ଯ୍ୟନ୍ତ। ଜିଲ୍ଲା କମିଟି ନିଷ୍ପତ୍ତି ନିଏ।",
        cashless: "ଆହତଙ୍କ ଚିକିତ୍ସା: ନିର୍ଦ୍ଦିଷ୍ଟ ହସ୍ପିଟାଲରେ ଦୁର୍ଘଟଣାଠାରୁ 7 ଦିନ ପର୍ଯ୍ୟନ୍ତ, ପ୍ରତି ଆହତ ₹1.5 ଲକ୍ଷ ପର୍ଯ୍ୟନ୍ତ ନଗଦହୀନ। ଟଙ୍କା ପାଇଁ ଚିକିତ୍ସାରେ ବିଳମ୍ବ କରନ୍ତୁ ନାହିଁ।",
        srcHead: "ଉତ୍ସ",
        medNote: "ଏଗୁଡ଼ିକ ତାଲିମ ନଥିବା ଲୋକଙ୍କ ପାଇଁ ପ୍ରାଥମିକ ଚିକିତ୍ସାର ପର୍ଯ୍ୟାୟ। ଏହା ପ୍ରାଥମିକ ଚିକିତ୍ସା ପାଠ୍ୟକ୍ରମର ବିକଳ୍ପ ନୁହେଁ।",
        reviewNote: "ଏହି ଅନୁବାଦ ଯାଞ୍ଚ ହୋଇନଥିବା ଏକ ଖସଡ଼ା। ପ୍ରକୃତ ବ୍ୟବହାର ପୂର୍ବରୁ ଜଣେ ଓଡ଼ିଆଭାଷୀ ଓ ଜଣେ ଡାକ୍ତରଙ୍କ ଦ୍ୱାରା ଯାଞ୍ଚ ଆବଶ୍ୟକ। କିଛି ସ୍ପଷ୍ଟ ନହେଲେ English ବାଛନ୍ତୁ।",
      },
      steps: {
        safe: { t: "ପାଖକୁ ଯିବା ସୁରକ୍ଷିତ କି?", b: ["ସୁରକ୍ଷିତ ହେଲେ ହିଁ ଗାଡ଼ି ରୋକନ୍ତୁ: ହାଜାର୍ଡ ଲାଇଟ ଜଳାନ୍ତୁ, ଅନ୍ୟ ଗାଡ଼ିକୁ ସତର୍କ କରନ୍ତୁ, ରାସ୍ତାରୁ ଦୂରରେ ଠିଆ ହୁଅନ୍ତୁ।", "ନିଆଁ, ଲିକ୍ ହେଉଥିବା ପେଟ୍ରୋଲ ଓ ଚାଲୁଥିବା ଗାଡ଼ି ଉପରେ ନଜର ରଖନ୍ତୁ। ନିଜେ ଦ୍ୱିତୀୟ ଆହତ ହୁଅନ୍ତୁ ନାହିଁ।"], q: "ସ୍ଥାନଟି ଏବେ ସୁରକ୍ଷିତ କି?" },
        unsafe: { t: "ଦୂରରେ ରୁହନ୍ତୁ ଓ 112 କୁ ଫୋନ କରନ୍ତୁ", b: ["ସୁରକ୍ଷିତ ନହେବା ପର୍ଯ୍ୟନ୍ତ ପାଖକୁ ଯାଆନ୍ତୁ ନାହିଁ।", "ଏବେ 112 କୁ ଫୋନ କରି କୁହନ୍ତୁ ଯେ ସ୍ଥାନଟି ସୁରକ୍ଷିତ ନୁହେଁ।", "ସୁରକ୍ଷିତ ସ୍ଥାନରୁ ଗାଡ଼ିମାନଙ୍କୁ ସତର୍କ କରନ୍ତୁ।"] },
        resp: { t: "ଆରୋହୀ ଉତ୍ତର ଦେଉଛନ୍ତି କି?", b: ["ତାଙ୍କ ପାଖରେ ଆଣ୍ଠୁମାଡ଼ି ବସନ୍ତୁ। କାନ୍ଧରେ ଥାପୁଡ଼ାଇ ଜୋରରେ ପଚାରନ୍ତୁ: \"ଆପଣ ମୋତେ ଶୁଣିପାରୁଛନ୍ତି କି?\"", "ତାଙ୍କୁ ହଲାନ୍ତୁ ନାହିଁ, ମୁଣ୍ଡ ବା ବେକ ଘୁଞ୍ଚାନ୍ତୁ ନାହିଁ।"], q: "ସେ ଆଖି ଖୋଲୁଛନ୍ତି, କଥା କହୁଛନ୍ତି କିମ୍ବା ହଲୁଛନ୍ତି କି?" },
        call: { t: "ଏବେ 112 କୁ ଫୋନ କରନ୍ତୁ", b: ["ଫୋନକୁ ସ୍ପିକରରେ ରଖନ୍ତୁ ଯେପରି ଆପଣଙ୍କ ହାତ ଖାଲି ରହିବ।", "112 ଭାରତର ଏକମାତ୍ର ଜରୁରୀକାଳୀନ ନମ୍ବର। 108 ଜାତୀୟ ଆମ୍ବୁଲାନ୍ସ ସେବାର ନମ୍ବର।", "ଫୋନ ନ ଲାଗିଲେ ତଳୁ SMS ପଠାନ୍ତୁ।"] },
        awake: { t: "ସେ ସଚେତ ଅଛନ୍ତି", b: ["କୁହନ୍ତୁ ଯେ ସାହାଯ୍ୟ ଆସୁଛି। ସ୍ଥିର ରହିବାକୁ କୁହନ୍ତୁ।", "ସେ ନିଜେ ନ ଖୋଲିଲେ ହେଲମେଟ ଖୋଲନ୍ତୁ ନାହିଁ। ଭାଇଜର (କାଚ) ଉପରକୁ ଉଠାଇପାରିବେ।", "ନିଆଁ ବା ଗାଡ଼ିର ବିପଦ ନଥିଲେ ତାଙ୍କୁ ଘୁଞ୍ଚାନ୍ତୁ ନାହିଁ।"] },
        breath: { t: "ଆରୋହୀ ଠିକ୍ ଭାବେ ନିଶ୍ୱାସ ନେଉଛନ୍ତି କି?", b: ["ଭାଇଜର ଉପରକୁ କରନ୍ତୁ; ଏବେ ହେଲମେଟ ଖୋଲନ୍ତୁ ନାହିଁ।", "ଛାତିକୁ ଦେଖନ୍ତୁ ଓ ନିଶ୍ୱାସର ଶବ୍ଦ ଶୁଣନ୍ତୁ।", "ଧକେଇବା କିମ୍ବା କେବେ କେମିତି ଗୋଟିଏ ନିଶ୍ୱାସ ସାଧାରଣ ନିଶ୍ୱାସ ନୁହେଁ।"], q: "ନିଶ୍ୱାସ ସାଧାରଣ କି?" },
        helmet: { t: "ନିଶ୍ୱାସ ନାହିଁ: CPR ଦରକାର", b: ["CPR ପାଇଁ ବ୍ୟକ୍ତିଙ୍କୁ ଟାଣ ଭୂମିରେ ଚିତ୍ କରି ଶୁଆଇବାକୁ ହୁଏ।", "ପୂରା ମୁହଁ ଢାଙ୍କୁଥିବା ହେଲମେଟ CPR ପାଇଁ ଖୋଲିବାକୁ ପଡ଼େ। ଦୁଇ ଜଣ କରନ୍ତୁ: ଜଣେ ତଳୁ ମୁଣ୍ଡ ଓ ବେକକୁ ସ୍ଥିର ଧରନ୍ତୁ; ଅନ୍ୟ ଜଣେ ହେଲମେଟର ଦୁଇ ପାଖ ଫାଙ୍କ କରି ମୁଣ୍ଡ ନ ଝୁଙ୍କାଇ ସିଧା ଟାଣି ବାହାର କରନ୍ତୁ।", "ଆପଣ ଏକା ଥିଲେ ଅପେକ୍ଷା କରନ୍ତୁ ନାହିଁ: ଛାତି ଚାପିବା ଆରମ୍ଭ କରନ୍ତୁ।"] },
        cpr: { t: "କେବଳ ହାତରେ CPR", b: ["ଗୋଟିଏ ପାପୁଲିର ମୂଳ ଛାତିର ମଝିରେ ରଖନ୍ତୁ, ଅନ୍ୟ ହାତ ତା' ଉପରେ। ବାହୁ ସିଧା ରଖନ୍ତୁ।", "ଅତି କମରେ 5 ସେମି (6 ସେମିରୁ ଅଧିକ ନୁହେଁ) ଜୋରରେ ଚାପନ୍ତୁ, ତା'ପରେ ଛାତିକୁ ପୂରା ଉପରକୁ ଆସିବାକୁ ଦିଅନ୍ତୁ।", "ବିଟ ସହ ଚାପନ୍ତୁ: ମିନିଟକୁ 100 ରୁ 120 ଥର। ବନ୍ଦ କରନ୍ତୁ ନାହିଁ।", "ଆଉ କେହି ଥିଲେ ଅଧିକ ରକ୍ତ ବାହାରୁଥିବା ସ୍ଥାନରେ ଚାପିବାକୁ କୁହନ୍ତୁ, ଏବଂ AED ଥିଲେ ଆଣିବାକୁ କୁହନ୍ତୁ। AED ଚାଲୁ କରି ତାର ସ୍ୱର ନିର୍ଦ୍ଦେଶ ମାନନ୍ତୁ।", "ସମ୍ଭବ ହେଲେ ପ୍ରାୟ ପ୍ରତି 2 ମିନିଟରେ ଅନ୍ୟ ସାହାଯ୍ୟକାରୀଙ୍କ ସହ ବଦଳାନ୍ତୁ।"] },
        recovery: { t: "ନିଶ୍ୱାସ ଚାଲିଛି କିନ୍ତୁ ଉତ୍ତର ନାହିଁ", b: ["ହେଲମେଟ ଖୋଲନ୍ତୁ ନାହିଁ। ନିଶ୍ୱାସ ଦେଖିବା ପାଇଁ ଭାଇଜର ଉପରକୁ କରନ୍ତୁ।", "ମୁଣ୍ଡ ପଛପଟେ ଆଣ୍ଠୁମାଡ଼ି ବସି ମୁଣ୍ଡ ଓ ବେକକୁ ଦେହ ସହ ଏକ ସିଧାରେ ସ୍ଥିର ଧରନ୍ତୁ।", "ଆହତ ବ୍ୟକ୍ତିଙ୍କୁ କଡ଼ (ରିକଭରି ପୋଜିସନ) କରି ଶୁଆନ୍ତୁ ନାହିଁ। ଯେପରି ମିଳିଲେ ସେପରି ରଖନ୍ତୁ।", "ବାନ୍ତି ହେଲେ କିମ୍ବା ଗଳାରେ ଘଡ଼ଘଡ଼ ଶବ୍ଦ ହୋଇ ନିଶ୍ୱାସ ବାଟ ବନ୍ଦ ହେଲେ, ପ୍ରଥମେ ନିଶ୍ୱାସ ବାଟ: ଅନ୍ୟମାନଙ୍କ ସାହାଯ୍ୟରେ ତାଙ୍କୁ ଏକାସାଙ୍ଗରେ କଡ଼ କରନ୍ତୁ, ମୁଣ୍ଡ, ବେକ ଓ ଦେହ ଏକ ସିଧାରେ ରଖି।", "ନିଶ୍ୱାସ ଉପରେ ନଜର ରଖନ୍ତୁ। ନିଶ୍ୱାସ ବନ୍ଦ ହେଲେ CPR ଆରମ୍ଭ କରନ୍ତୁ।"] },
        bleed: { t: "ଅଧିକ ରକ୍ତସ୍ରାବ?", b: ["ରକ୍ତ ଜମା ହେବା, ଜୋରରେ ବାହାରିବା କିମ୍ବା ଲୁଗାରେ ଭିଜିବା ଦେଖନ୍ତୁ।"], q: "ଅଧିକ ରକ୍ତସ୍ରାବ ହେଉଛି କି?" },
        pressure: { t: "କ୍ଷତ ଉପରେ ଚାପନ୍ତୁ", b: ["ସଫା କପଡ଼ା, ଗାମୁଛା କିମ୍ବା ନିଜ ହାତରେ କ୍ଷତ ଉପରେ ଜୋରରେ ଚାପନ୍ତୁ।", "ଅତି କମରେ 10 ମିନିଟ ଜୋରରେ ଚାପି ରଖନ୍ତୁ। ଦେଖିବା ପାଇଁ ହାତ ଉଠାନ୍ତୁ ନାହିଁ।"] },
        warm: { t: "ଗରମ ରଖନ୍ତୁ, କଥା ହୁଅନ୍ତୁ, ଅପେକ୍ଷା କରନ୍ତୁ", b: ["ଜ୍ୟାକେଟ କିମ୍ବା ଶୁଖିଲା କପଡ଼ାରେ ଘୋଡ଼ାଇ ଗରମ ରଖନ୍ତୁ।", "ଶାନ୍ତ ଭାବେ କଥା ହୁଅନ୍ତୁ। କୁହନ୍ତୁ ଯେ ସାହାଯ୍ୟ ଆସୁଛି।", "ବିପଦ (ନିଆଁ, ଗାଡ଼ି) ନଥିଲେ ତାଙ୍କୁ ଘୁଞ୍ଚାନ୍ତୁ ନାହିଁ।", "ଆମ୍ବୁଲାନ୍ସ ଆସିବା ପର୍ଯ୍ୟନ୍ତ ନିଶ୍ୱାସ ଉପରେ ନଜର ରଖନ୍ତୁ।"] },
        handover: { t: "ଆମ୍ବୁଲାନ୍ସ ଆସିଲେ", b: ["ଦଳକୁ କୁହନ୍ତୁ କ'ଣ ହେଲା, ଆପଣ କ'ଣ ଦେଖିଲେ ଓ କ'ଣ କଲେ (CPR, ଚାପ)।", "ଏହି ପୃଷ୍ଠା ଦେଖାନ୍ତୁ: ଏଥିରେ ଆରୋହୀଙ୍କ ରକ୍ତ ଗ୍ରୁପ ଓ ରୋଗ ଅଛି।", "ଆପଣଙ୍କୁ ନିଜ ନାମ ଦେବା ବାଧ୍ୟତାମୂଳକ ନୁହେଁ। ଆପଣଙ୍କ ଆଇନଗତ ଅଧିକାର ତଳେ ଅଛି।"] },
      },
    },

    ta: {
      ui: {
        title: "இந்த ஓட்டுநருக்கு உதவுங்கள்", ctx: "வழிப்போக்கர் உதவி", langLabel: "மொழி",
        call112: "112-ஐ அழையுங்கள்", call112sub: "அவசரம்: காவல், தீயணைப்பு, ஆம்புலன்ஸ்", call108: "108 ஆம்புலன்ஸ்",
        next: "அடுத்து", back: "பின்", yes: "ஆம்", no: "இல்லை", restart: "மீண்டும் தொடங்கு", stepOf: "படி {n}",
        voiceOn: "குரல் இயக்கத்தில்", voiceOff: "குரல் நிறுத்தத்தில்", noVoice: "இந்த போனில் இந்த மொழிக்கான குரல் இல்லை",
        offline: "இணையம் இல்லை. இந்தப் பக்கம் தொடர்ந்து வேலை செய்யும். அழைப்பு இணையவில்லை என்றால் 112-க்கு SMS அனுப்புங்கள்.",
        smsHead: "உங்கள் இருப்பிடத்துடன் SMS அனுப்புங்கள்", sms112: "112-க்கு SMS", smsContact: "ஓட்டுநரின் அவசரத் தொடர்புக்கு SMS",
        smsNote: "112 அழைப்புகளுடன் SMS-ஐயும் ஏற்கிறது (உள்துறை அமைச்சகம், ERSS). அழைப்பது வேகமானது; அழைப்பு இணையவில்லை என்றால் SMS அனுப்புங்கள்.",
        locating: "உங்கள் இருப்பிடம் கண்டறியப்படுகிறது…", locOk: "இருப்பிடம் கிடைத்தது (±{m} மீ)", locNone: "இருப்பிடம் கிடைக்கவில்லை. அருகிலுள்ள அடையாளம், சாலைப் பெயர் அல்லது கிலோமீட்டர் கல்லை 112-இடம் சொல்லுங்கள்.",
        patient: "ஓட்டுநரின் மருத்துவ விவரங்கள்", blood: "இரத்த வகை", cond: "நோய்கள் / ஒவ்வாமை", fromQr: "ஹெல்மெட் QR-இலிருந்து (ஓட்டுநர் ஸ்டிக்கரில் சேமித்தது)",
        helping: "நான் உதவுகிறேன்: மருத்துவமனைக்குத் தெரிவியுங்கள் (பெயர் தேவையில்லை)",
        helpLinked: "நன்றி. சம்பவ இடத்தில் உதவி இருப்பது {h}-க்குத் தெரியும் (ஆம்புலன்ஸ் சுமார் {m} நிமிடம்).",
        helpNotLinked: "நன்றி. இந்த ஓட்டுநரின் எந்த எச்சரிக்கையும் இப்போது செயலில் இல்லை. தயவுசெய்து 112-ஐ அழையுங்கள்.",
        helpQueued: "இணைப்பு இல்லை. செய்தி சேமிக்கப்பட்டது, இணையம் வந்ததும் அனுப்பப்படும். இப்போதே 112-ஐ அழையுங்கள்.",
        helpSentLater: "உங்கள் முந்தைய \"நான் உதவுகிறேன்\" செய்தி இப்போது அனுப்பப்பட்டது.",
        helpNoId: "இந்தப் பக்கம் ஹெல்மெட் QR மூலம் திறக்கப்படவில்லை, எனவே எந்த ஓட்டுநருடனும் இணைக்க முடியாது. தயவுசெய்து 112-ஐ அழையுங்கள்.",
        scriptHead: "112-இடம் என்ன சொல்ல வேண்டும்",
        scrCrash: "சாலை விபத்து. இருசக்கர வாகன ஓட்டுநர் ஒருவர் காயமடைந்துள்ளார்.",
        scrWhere: "இருப்பிடம்: {loc}.", scrWhereNone: "இருப்பிடம்: [அருகிலுள்ள அடையாளம், சாலை, கிராமம் அல்லது கிலோமீட்டர் கல்லைச் சொல்லுங்கள்].",
        scrAwake: "ஓட்டுநர் சுயநினைவுடன் இருக்கிறார்.", scrUnresp: "ஓட்டுநர் பதிலளிக்கவில்லை.", scrBreathing: "மூச்சு விடுகிறார்.",
        scrNotBreathing: "சரியாக மூச்சு விடவில்லை. CPR தொடங்கப்பட்டுள்ளது.", scrBleeding: "அதிக இரத்தப்போக்கு உள்ளது.",
        scrBlood: "இரத்த வகை {b}.", scrStay: "பிறகு இணைப்பிலேயே இருங்கள், ஆபரேட்டர் சொல்வதைச் செய்யுங்கள்.",
        cprStart: "தாளத்தைத் தொடங்கு", cprStop: "நிறுத்து", cprCount: "அழுத்தங்கள்", cprTime: "நேரம்", cprRate: "நிமிடத்திற்கு {n}",
        cprSwap: "2 நிமிடம் ஆனது: வேறு யாராவது இருந்தால் இப்போது மாறிக்கொள்ளுங்கள்",
        cprSay: "மார்பின் நடுவில் வேகமாகவும் அழுத்தமாகவும் அழுத்துங்கள். தாளத்துடன் அழுத்துங்கள்.",
        breathingBack: "இப்போது சரியாக மூச்சு விடுகிறார்", helpArrived: "ஆம்புலன்ஸ் குழு பொறுப்பேற்றது", stoppedBreathing: "மூச்சு நின்றுவிட்டது",
        lawHead: "சட்டம் உங்களைப் பாதுகாக்கிறது",
        rights: [
          "நல்லெண்ணத்துடன் உதவியதற்காக உங்கள் மீது எந்த சிவில் அல்லது குற்ற வழக்கும் தொடர முடியாது.",
          "காவல்துறை, மருத்துவமனை அல்லது யாரிடமும் உங்கள் பெயர், தொலைபேசி எண் அல்லது முகவரியைத் தர வேண்டியதில்லை. அது உங்கள் விருப்பம்.",
          "மருத்துவமனை உங்களைத் தடுத்து வைக்க முடியாது; காயமடைந்தவரின் சிகிச்சைக்காக உங்களிடம் பணமோ வைப்புத்தொகையோ கேட்க முடியாது.",
          "காயமடைந்தவர் மருத்துவமனையில் அனுமதிக்கப்பட்ட பிறகு நீங்கள் செல்லலாம். மருத்துவமனையிடம் ஒப்புகைச் சீட்டு கேட்கலாம்.",
          "சாட்சியாக இருப்பது உங்கள் விருப்பம். ஒப்புக்கொண்டால், ஒரே ஒரு முறை, உங்களுக்கு வசதியான நேரத்திலும் இடத்திலும் விசாரிக்கப்படுவீர்கள்; காணொளி மூலமும் நடக்கலாம்.",
          "உங்களை மரியாதையுடன் நடத்த வேண்டும்; மதம், தேசியம், சாதி அல்லது பாலினம் அடிப்படையில் பாகுபாடு கூடாது. உதவியவரை வற்புறுத்தும் அதிகாரிகள் மீது ஒழுங்கு நடவடிக்கை எடுக்கப்படும்.",
        ],
        rahveer: "ராஹ்-வீர் விருது: பொன்னான நேரத்தில் (முதல் ஒரு மணி நேரம்) காயமடைந்தவரை மருத்துவமனைக்குக் கொண்டு சென்று உயிரைக் காப்பாற்றினால் ₹25,000 மற்றும் சான்றிதழ், ஆண்டுக்கு 5 முறை வரை. மாவட்டக் குழு முடிவு செய்யும்.",
        cashless: "காயமடைந்தவரின் சிகிச்சை: நியமிக்கப்பட்ட மருத்துவமனைகளில் விபத்திலிருந்து 7 நாட்கள் வரை, ஒருவருக்கு ₹1.5 லட்சம் வரை பணமில்லா சிகிச்சை. பணத்திற்காக சிகிச்சையைத் தாமதிக்க வேண்டாம்.",
        srcHead: "ஆதாரங்கள்",
        medNote: "இவை பயிற்சி இல்லாதவர்களுக்கான முதலுதவிப் படிகள். இவை முதலுதவிப் பயிற்சிக்கு மாற்றாகாது.",
        reviewNote: "இந்த மொழிபெயர்ப்பு சரிபார்க்கப்படாத வரைவு. உண்மையான பயன்பாட்டுக்கு முன் தமிழ் தாய்மொழியாளர் ஒருவரும் மருத்துவர் ஒருவரும் சரிபார்க்க வேண்டும். ஏதேனும் தெளிவில்லை என்றால் English-ஐத் தேர்ந்தெடுங்கள்.",
      },
      steps: {
        safe: { t: "அருகில் செல்வது பாதுகாப்பானதா?", b: ["பாதுகாப்பாக முடிந்தால் மட்டுமே போக்குவரத்தை நிறுத்துங்கள்: அபாய விளக்கை எரியவிடுங்கள், மற்ற வாகனங்களை எச்சரியுங்கள், சாலையை விட்டு விலகி நில்லுங்கள்.", "தீ, கசியும் பெட்ரோல், நகரும் வாகனங்களைக் கவனியுங்கள். நீங்களே இரண்டாவது காயமடைந்தவராக ஆகாதீர்கள்."], q: "இப்போது அந்த இடம் பாதுகாப்பானதா?" },
        unsafe: { t: "விலகி இருந்து 112-ஐ அழையுங்கள்", b: ["பாதுகாப்பாகும் வரை அருகில் செல்லாதீர்கள்.", "இப்போதே 112-ஐ அழைத்து இடம் பாதுகாப்பாக இல்லை என்று சொல்லுங்கள்.", "பாதுகாப்பான இடத்திலிருந்து வாகனங்களை எச்சரியுங்கள்."] },
        resp: { t: "ஓட்டுநர் பதிலளிக்கிறாரா?", b: ["அவர் அருகில் மண்டியிட்டு அமருங்கள். தோளைத் தட்டி சத்தமாக \"நான் பேசுவது கேட்கிறதா?\" என்று கேளுங்கள்.", "அவரை உலுக்காதீர்கள், தலையையோ கழுத்தையோ அசைக்காதீர்கள்."], q: "கண் திறக்கிறாரா, பேசுகிறாரா அல்லது அசைகிறாரா?" },
        call: { t: "இப்போதே 112-ஐ அழையுங்கள்", b: ["கைகள் சுதந்திரமாக இருக்க தொலைபேசியை ஸ்பீக்கரில் வையுங்கள்.", "112 இந்தியாவின் ஒற்றை அவசர எண். 108 தேசிய ஆம்புலன்ஸ் சேவையின் எண்.", "அழைப்பு இணையவில்லை என்றால் கீழே உள்ள SMS-ஐ அனுப்புங்கள்."] },
        awake: { t: "அவர் சுயநினைவுடன் இருக்கிறார்", b: ["உதவி வருகிறது என்று சொல்லுங்கள். அசையாமல் இருக்கச் சொல்லுங்கள்.", "அவரே கழற்றாவிட்டால் ஹெல்மெட்டைக் கழற்றாதீர்கள். முகக் கண்ணாடியை (வைசர்) உயர்த்தலாம்.", "தீ அல்லது வாகன ஆபத்து இல்லையென்றால் அவரை நகர்த்தாதீர்கள்."] },
        breath: { t: "ஓட்டுநர் சரியாக மூச்சு விடுகிறாரா?", b: ["வைசரை உயர்த்துங்கள்; இப்போது ஹெல்மெட்டைக் கழற்றாதீர்கள்.", "மார்பைப் பாருங்கள், மூச்சின் சத்தத்தைக் கேளுங்கள்.", "திணறல் அல்லது எப்போதாவது ஒரு மூச்சு என்பது சாதாரண மூச்சு அல்ல."], q: "மூச்சு சாதாரணமாக உள்ளதா?" },
        helmet: { t: "மூச்சு இல்லை: CPR தேவை", b: ["CPR-க்கு அவரை கடினமான தரையில் மல்லாந்து படுக்க வைக்க வேண்டும்.", "முழு முக ஹெல்மெட்டை CPR-க்காகக் கழற்ற வேண்டும். இருவர் செய்யுங்கள்: ஒருவர் கீழிருந்து தலையையும் கழுத்தையும் அசையாமல் பிடிக்க வேண்டும்; மற்றவர் ஹெல்மெட்டின் இரு பக்கங்களையும் விரித்து, தலையைச் சாய்க்காமல் நேராக இழுத்துக் கழற்ற வேண்டும்.", "நீங்கள் தனியாக இருந்தால் காத்திருக்காதீர்கள்: மார்பில் அழுத்தத் தொடங்குங்கள்."] },
        cpr: { t: "கைகளால் மட்டும் CPR", b: ["ஒரு உள்ளங்கையின் அடிப்பகுதியை மார்பின் நடுவில் வையுங்கள், மற்றொரு கையை அதன் மேல். கைகளை நேராக வைத்திருங்கள்.", "குறைந்தது 5 செமீ (6 செமீக்கு மேல் அல்ல) அழுத்தமாக அழுத்துங்கள், பிறகு மார்பு முழுமையாக மேலே வர விடுங்கள்.", "தாளத்துடன் அழுத்துங்கள்: நிமிடத்திற்கு 100 முதல் 120 முறை. நிறுத்தாதீர்கள்.", "வேறு யாராவது இருந்தால் அதிக இரத்தம் வரும் இடத்தில் அழுத்தச் சொல்லுங்கள், AED இருந்தால் கொண்டு வரச் சொல்லுங்கள். AED-ஐ இயக்கி அதன் குரல் வழிகாட்டலைப் பின்பற்றுங்கள்.", "முடிந்தால் சுமார் 2 நிமிடத்திற்கு ஒருமுறை வேறொரு உதவியாளருடன் மாறிக்கொள்ளுங்கள்."] },
        recovery: { t: "மூச்சு உள்ளது, ஆனால் பதில் இல்லை", b: ["ஹெல்மெட்டைக் கழற்றாதீர்கள். மூச்சைப் பார்க்க வைசரை உயர்த்துங்கள்.", "தலைக்குப் பின்னால் மண்டியிட்டு, தலையையும் கழுத்தையும் உடலுடன் நேர்கோட்டில் அசையாமல் பிடியுங்கள்.", "காயமடைந்தவரை ஒருக்களித்த நிலையில் (மீட்பு நிலை) படுக்க வைக்காதீர்கள். கண்டபடியே விடுங்கள்.", "வாந்தி எடுத்தாலோ தொண்டையில் கொப்பளிப்புச் சத்தம் வந்து மூச்சுப்பாதை அடைத்தாலோ, மூச்சுப்பாதையே முதன்மை: மற்றவர்களின் உதவியுடன் அவரை ஒரே அலகாக ஒருக்களித்துத் திருப்புங்கள், தலை, கழுத்து, உடல் நேர்கோட்டில் இருக்கட்டும்.", "மூச்சைக் கவனித்துக்கொண்டே இருங்கள். மூச்சு நின்றால் CPR தொடங்குங்கள்."] },
        bleed: { t: "அதிக இரத்தப்போக்கு?", b: ["இரத்தம் தேங்குவது, பீய்ச்சியடிப்பது அல்லது உடைகளில் நனைவதைப் பாருங்கள்."], q: "அதிக இரத்தப்போக்கு உள்ளதா?" },
        pressure: { t: "காயத்தின் மீது அழுத்துங்கள்", b: ["சுத்தமான துணி, துப்பட்டா அல்லது உங்கள் கையால் காயத்தின் மீது அழுத்தமாக அழுத்துங்கள்.", "குறைந்தது 10 நிமிடம் அழுத்தமாகப் பிடித்திருங்கள். பார்ப்பதற்காகக் கையை எடுக்காதீர்கள்."] },
        warm: { t: "சூடாக வையுங்கள், பேசுங்கள், காத்திருங்கள்", b: ["ஜாக்கெட் அல்லது உலர்ந்த துணியால் போர்த்தி சூடாக வையுங்கள்.", "அமைதியாகப் பேசுங்கள். உதவி வருகிறது என்று சொல்லுங்கள்.", "ஆபத்து (தீ, வாகனம்) இல்லையென்றால் அவரை நகர்த்தாதீர்கள்.", "ஆம்புலன்ஸ் வரும் வரை மூச்சைக் கவனியுங்கள்."] },
        handover: { t: "ஆம்புலன்ஸ் வந்ததும்", b: ["என்ன நடந்தது, நீங்கள் என்ன பார்த்தீர்கள், என்ன செய்தீர்கள் (CPR, அழுத்தம்) என்று குழுவிடம் சொல்லுங்கள்.", "இந்தப் பக்கத்தைக் காட்டுங்கள்: இதில் ஓட்டுநரின் இரத்த வகையும் நோய்களும் உள்ளன.", "உங்கள் பெயரைத் தர வேண்டியதில்லை. உங்கள் சட்ட உரிமைகள் கீழே உள்ளன."] },
      },
    },

    te: {
      ui: {
        title: "ఈ రైడర్‌కు సహాయం చేయండి", ctx: "చూపరుల సహాయం", langLabel: "భాష",
        call112: "112కు కాల్ చేయండి", call112sub: "అత్యవసరం: పోలీస్, అగ్నిమాపక, అంబులెన్స్", call108: "108 అంబులెన్స్",
        next: "తర్వాత", back: "వెనుకకు", yes: "అవును", no: "కాదు", restart: "మళ్ళీ మొదలుపెట్టండి", stepOf: "దశ {n}",
        voiceOn: "వాయిస్ ఆన్", voiceOff: "వాయిస్ ఆఫ్", noVoice: "ఈ ఫోన్‌లో ఈ భాషకు వాయిస్ లేదు",
        offline: "ఇంటర్నెట్ లేదు. ఈ పేజీ అయినా పనిచేస్తుంది. కాల్ కలవకపోతే 112కు SMS పంపండి.",
        smsHead: "మీ లొకేషన్‌తో SMS పంపండి", sms112: "112కు SMS", smsContact: "రైడర్ అత్యవసర కాంటాక్ట్‌కు SMS",
        smsNote: "112 కాల్స్‌తో పాటు SMS కూడా స్వీకరిస్తుంది (హోం మంత్రిత్వ శాఖ, ERSS). కాల్ చేయడం వేగం; కాల్ కలవకపోతే SMS పంపండి.",
        locating: "మీ లొకేషన్ కనుగొంటోంది…", locOk: "లొకేషన్ దొరికింది (±{m} మీ)", locNone: "లొకేషన్ దొరకలేదు. దగ్గరలోని గుర్తు, రోడ్డు పేరు లేదా కిలోమీటర్ రాయిని 112కు చెప్పండి.",
        patient: "రైడర్ వైద్య వివరాలు", blood: "రక్త గ్రూపు", cond: "వ్యాధులు / అలర్జీలు", fromQr: "హెల్మెట్ QR నుండి (రైడర్ స్టిక్కర్‌లో సేవ్ చేశారు)",
        helping: "నేను సహాయం చేస్తున్నాను: ఆసుపత్రికి తెలియజేయండి (పేరు అవసరం లేదు)",
        helpLinked: "ధన్యవాదాలు. సంఘటన స్థలంలో సహాయం ఉందని {h}కు తెలుసు (అంబులెన్స్ సుమారు {m} నిమిషాలు).",
        helpNotLinked: "ధన్యవాదాలు. ఈ రైడర్ నుండి ఏ అలర్ట్ ఇంకా యాక్టివ్‌గా లేదు. దయచేసి 112కు కాల్ చేయండి.",
        helpQueued: "కనెక్షన్ లేదు. సందేశం సేవ్ అయింది, ఇంటర్నెట్ రాగానే పంపబడుతుంది. ఇప్పుడే 112కు కాల్ చేయండి.",
        helpSentLater: "మీ మునుపటి \"నేను సహాయం చేస్తున్నాను\" సందేశం ఇప్పుడు పంపబడింది.",
        helpNoId: "ఈ పేజీ హెల్మెట్ QR నుండి తెరవబడలేదు, కాబట్టి ఏ రైడర్‌తోనూ జోడించలేము. దయచేసి 112కు కాల్ చేయండి.",
        scriptHead: "112కు ఏమి చెప్పాలి",
        scrCrash: "రోడ్డు ప్రమాదం. ఒక ద్విచక్ర వాహన రైడర్ గాయపడ్డారు.",
        scrWhere: "లొకేషన్: {loc}.", scrWhereNone: "లొకేషన్: [దగ్గరలోని గుర్తు, రోడ్డు, గ్రామం లేదా కిలోమీటర్ రాయి చెప్పండి].",
        scrAwake: "రైడర్ స్పృహలో ఉన్నారు.", scrUnresp: "రైడర్ స్పందించడం లేదు.", scrBreathing: "శ్వాస తీసుకుంటున్నారు.",
        scrNotBreathing: "సరిగా శ్వాస తీసుకోవడం లేదు. CPR మొదలుపెట్టాం.", scrBleeding: "ఎక్కువ రక్తస్రావం అవుతోంది.",
        scrBlood: "రక్త గ్రూపు {b}.", scrStay: "తర్వాత లైన్‌లోనే ఉండండి, ఆపరేటర్ చెప్పినట్లు చేయండి.",
        cprStart: "బీట్ మొదలుపెట్టండి", cprStop: "ఆపండి", cprCount: "నొక్కులు", cprTime: "సమయం", cprRate: "నిమిషానికి {n}",
        cprSwap: "2 నిమిషాలు అయింది: ఇంకెవరైనా ఉంటే ఇప్పుడు మారండి",
        cprSay: "ఛాతీ మధ్యలో గట్టిగా, వేగంగా నొక్కండి. బీట్‌తో పాటు నొక్కండి.",
        breathingBack: "ఇప్పుడు సరిగా శ్వాస తీసుకుంటున్నారు", helpArrived: "అంబులెన్స్ బృందం బాధ్యత తీసుకుంది", stoppedBreathing: "శ్వాస ఆగిపోయింది",
        lawHead: "చట్టం మిమ్మల్ని రక్షిస్తుంది",
        rights: [
          "మంచి ఉద్దేశంతో సహాయం చేసినందుకు మీపై ఎలాంటి సివిల్ లేదా క్రిమినల్ కేసు పెట్టలేరు.",
          "పోలీసులకు, ఆసుపత్రికి లేదా ఎవరికీ మీ పేరు, ఫోన్ నంబర్ లేదా చిరునామా ఇవ్వనవసరం లేదు. అది మీ ఇష్టం.",
          "ఆసుపత్రి మిమ్మల్ని నిర్బంధించలేదు; గాయపడినవారి చికిత్స కోసం మీ నుండి డబ్బు లేదా డిపాజిట్ అడగలేదు.",
          "గాయపడినవారు ఆసుపత్రిలో చేరిన తర్వాత మీరు వెళ్ళిపోవచ్చు. ఆసుపత్రి నుండి రసీదు (అక్నాలెడ్జ్‌మెంట్) అడగవచ్చు.",
          "సాక్షిగా ఉండటం మీ ఇష్టం. ఒప్పుకుంటే, ఒక్కసారి మాత్రమే, మీకు అనుకూలమైన సమయం, స్థలంలో విచారిస్తారు; వీడియో కాన్ఫరెన్స్ ద్వారా కూడా జరగవచ్చు.",
          "మిమ్మల్ని గౌరవంగా చూడాలి; మతం, జాతీయత, కులం లేదా లింగం ఆధారంగా వివక్ష ఉండకూడదు. సహాయకులను బలవంతపెట్టే అధికారులపై క్రమశిక్షణా చర్య తీసుకుంటారు.",
        ],
        rahveer: "రాహ్-వీర్ అవార్డు: గోల్డెన్ అవర్ (మొదటి గంట)లో గాయపడినవారిని ఆసుపత్రికి తీసుకెళ్ళి ప్రాణం కాపాడితే ₹25,000 మరియు ప్రశంసాపత్రం, సంవత్సరానికి 5 సార్ల వరకు. జిల్లా కమిటీ నిర్ణయిస్తుంది.",
        cashless: "గాయపడినవారి చికిత్స: నిర్దేశిత ఆసుపత్రుల్లో ప్రమాదం నుండి 7 రోజుల వరకు, ఒక్కొక్కరికి ₹1.5 లక్షల వరకు నగదు రహిత చికిత్స. డబ్బు కోసం చికిత్సను ఆలస్యం చేయకండి.",
        srcHead: "మూలాలు",
        medNote: "ఇవి శిక్షణ లేనివారి కోసం ప్రథమ చికిత్స దశలు. ఇవి ప్రథమ చికిత్స కోర్సుకు ప్రత్యామ్నాయం కావు.",
        reviewNote: "ఈ అనువాదం సమీక్షించని ముసాయిదా. నిజమైన వినియోగానికి ముందు తెలుగు మాతృభాషీయులు ఒకరు, వైద్యులు ఒకరు దీనిని తనిఖీ చేయాలి. ఏదైనా స్పష్టంగా లేకపోతే English ఎంచుకోండి.",
      },
      steps: {
        safe: { t: "దగ్గరకు వెళ్ళడం సురక్షితమేనా?", b: ["సురక్షితంగా చేయగలిగితేనే ట్రాఫిక్‌ను ఆపండి: హజార్డ్ లైట్లు వేయండి, ఇతర వాహనాలను హెచ్చరించండి, రోడ్డుకు దూరంగా నిలబడండి.", "మంటలు, కారుతున్న పెట్రోల్, కదులుతున్న వాహనాలను గమనించండి. మీరే రెండో బాధితులు కాకండి."], q: "ఇప్పుడు ఆ ప్రదేశం సురక్షితమేనా?" },
        unsafe: { t: "దూరంగా ఉండి 112కు కాల్ చేయండి", b: ["సురక్షితం అయ్యేవరకు దగ్గరకు వెళ్ళకండి.", "ఇప్పుడే 112కు కాల్ చేసి ప్రదేశం సురక్షితంగా లేదని చెప్పండి.", "సురక్షిత స్థలం నుండి వాహనాలను హెచ్చరించండి."] },
        resp: { t: "రైడర్ స్పందిస్తున్నారా?", b: ["వారి పక్కన మోకాళ్ళపై కూర్చోండి. భుజం తట్టి గట్టిగా \"నా మాట వినిపిస్తోందా?\" అని అడగండి.", "వారిని కుదిపేయకండి, తల లేదా మెడను కదిలించకండి."], q: "కళ్ళు తెరుస్తున్నారా, మాట్లాడుతున్నారా లేదా కదులుతున్నారా?" },
        call: { t: "ఇప్పుడే 112కు కాల్ చేయండి", b: ["చేతులు ఖాళీగా ఉండేలా ఫోన్‌ను స్పీకర్‌లో పెట్టండి.", "112 భారతదేశపు ఏకైక అత్యవసర నంబర్. 108 జాతీయ అంబులెన్స్ సేవ నంబర్.", "కాల్ కలవకపోతే కింద ఉన్న SMS పంపండి."] },
        awake: { t: "వారు స్పృహలో ఉన్నారు", b: ["సహాయం వస్తోందని చెప్పండి. కదలకుండా ఉండమని చెప్పండి.", "వారే తీయకపోతే హెల్మెట్ తీయకండి. ముఖ అద్దం (వైజర్) పైకి ఎత్తవచ్చు.", "మంటలు లేదా వాహనాల ప్రమాదం లేకపోతే వారిని కదిలించకండి."] },
        breath: { t: "రైడర్ సరిగా శ్వాస తీసుకుంటున్నారా?", b: ["వైజర్ పైకి ఎత్తండి; ఇప్పుడే హెల్మెట్ తీయకండి.", "ఛాతీని చూడండి, శ్వాస శబ్దం వినండి.", "ఆయాసపడటం లేదా అప్పుడప్పుడు ఒక శ్వాస సాధారణ శ్వాస కాదు."], q: "శ్వాస సాధారణంగా ఉందా?" },
        helmet: { t: "శ్వాస లేదు: CPR అవసరం", b: ["CPR కోసం వ్యక్తిని గట్టి నేలపై వెల్లకిలా పడుకోబెట్టాలి.", "పూర్తి ముఖ హెల్మెట్‌ను CPR కోసం తీయాలి. ఇద్దరు చేయండి: ఒకరు కింద నుండి తల, మెడను కదలకుండా పట్టుకోవాలి; మరొకరు హెల్మెట్ రెండు వైపులా విడదీసి, తల వంచకుండా నేరుగా లాగి తీయాలి.", "మీరు ఒంటరిగా ఉంటే ఆగకండి: ఛాతీపై నొక్కడం మొదలుపెట్టండి."] },
        cpr: { t: "చేతులతో మాత్రమే CPR", b: ["ఒక అరచేతి కింది భాగాన్ని ఛాతీ మధ్యలో పెట్టండి, మరో చేతిని దాని పైన. చేతులు నిటారుగా ఉంచండి.", "కనీసం 5 సెం.మీ. (6 సెం.మీ. కంటే ఎక్కువ కాదు) గట్టిగా నొక్కండి, తర్వాత ఛాతీ పూర్తిగా పైకి రానివ్వండి.", "బీట్‌తో పాటు నొక్కండి: నిమిషానికి 100 నుండి 120 సార్లు. ఆపకండి.", "ఇంకెవరైనా ఉంటే ఎక్కువ రక్తం వస్తున్న చోట నొక్కమని చెప్పండి, AED ఉంటే తెమ్మని చెప్పండి. AED ఆన్ చేసి దాని వాయిస్ సూచనలు పాటించండి.", "వీలైతే సుమారు ప్రతి 2 నిమిషాలకు మరో సహాయకుడితో మారండి."] },
        recovery: { t: "శ్వాస ఉంది, కానీ స్పందన లేదు", b: ["హెల్మెట్ తీయకండి. శ్వాస చూడటానికి వైజర్ పైకి ఎత్తండి.", "తల వెనుక మోకాళ్ళపై కూర్చొని తల, మెడను శరీరంతో ఒకే వరుసలో కదలకుండా పట్టుకోండి.", "గాయపడిన వ్యక్తిని పక్కకు తిప్పి (రికవరీ పొజిషన్) పడుకోబెట్టకండి. ఎలా ఉన్నారో అలాగే ఉంచండి.", "వాంతి అయినా, గొంతులో గురగుర శబ్దం వచ్చి శ్వాస మార్గం మూసుకుపోయినా, శ్వాస మార్గమే మొదట: ఇతరుల సహాయంతో వారిని ఒకే యూనిట్‌గా పక్కకు తిప్పండి, తల, మెడ, శరీరం ఒకే వరుసలో ఉంచండి.", "శ్వాసను గమనిస్తూ ఉండండి. శ్వాస ఆగితే CPR మొదలుపెట్టండి."] },
        bleed: { t: "ఎక్కువ రక్తస్రావం?", b: ["రక్తం మడుగు కట్టడం, చిమ్మడం లేదా బట్టల్లోంచి తడవడం చూడండి."], q: "ఎక్కువ రక్తస్రావం అవుతోందా?" },
        pressure: { t: "గాయంపై నొక్కండి", b: ["శుభ్రమైన గుడ్డ, దుపట్టా లేదా మీ చేతితో గాయంపై గట్టిగా నొక్కండి.", "కనీసం 10 నిమిషాలు గట్టిగా నొక్కి ఉంచండి. చూడటానికి చేయి తీయకండి."] },
        warm: { t: "వెచ్చగా ఉంచండి, మాట్లాడండి, వేచి ఉండండి", b: ["జాకెట్ లేదా పొడి గుడ్డతో కప్పి వెచ్చగా ఉంచండి.", "ప్రశాంతంగా మాట్లాడండి. సహాయం వస్తోందని చెప్పండి.", "ప్రమాదం (మంటలు, వాహనాలు) లేకపోతే వారిని కదిలించకండి.", "అంబులెన్స్ వచ్చే వరకు శ్వాసను గమనించండి."] },
        handover: { t: "అంబులెన్స్ వచ్చినప్పుడు", b: ["ఏమి జరిగిందో, మీరు ఏమి చూశారో, ఏమి చేశారో (CPR, నొక్కడం) బృందానికి చెప్పండి.", "ఈ పేజీని చూపించండి: ఇందులో రైడర్ రక్త గ్రూపు, వ్యాధులు ఉన్నాయి.", "మీ పేరు ఇవ్వనవసరం లేదు. మీ చట్టపరమైన హక్కులు కింద ఉన్నాయి."] },
      },
    },

    bn: {
      ui: {
        title: "এই আরোহীকে সাহায্য করুন", ctx: "পথচারীর সাহায্য", langLabel: "ভাষা",
        call112: "112-এ ফোন করুন", call112sub: "জরুরি: পুলিশ, দমকল, অ্যাম্বুলেন্স", call108: "108 অ্যাম্বুলেন্স",
        next: "পরের ধাপ", back: "পিছনে", yes: "হ্যাঁ", no: "না", restart: "আবার শুরু করুন", stepOf: "ধাপ {n}",
        voiceOn: "ভয়েস চালু", voiceOff: "ভয়েস বন্ধ", noVoice: "এই ফোনে এই ভাষার ভয়েস নেই",
        offline: "ইন্টারনেট নেই। এই পাতা তবুও কাজ করবে। কল না লাগলে 112-এ SMS পাঠান।",
        smsHead: "আপনার লোকেশন সহ SMS পাঠান", sms112: "112-এ SMS", smsContact: "আরোহীর জরুরি যোগাযোগে SMS",
        smsNote: "112 কলের পাশাপাশি SMS-ও গ্রহণ করে (স্বরাষ্ট্র মন্ত্রক, ERSS)। কল করা দ্রুত; কল না লাগলে SMS পাঠান।",
        locating: "আপনার লোকেশন খোঁজা হচ্ছে…", locOk: "লোকেশন পাওয়া গেছে (±{m} মি)", locNone: "লোকেশন পাওয়া যায়নি। 112-কে কাছের কোনো চিহ্ন, রাস্তার নাম বা কিলোমিটার পাথর বলুন।",
        patient: "আরোহীর চিকিৎসা তথ্য", blood: "রক্তের গ্রুপ", cond: "রোগ / অ্যালার্জি", fromQr: "হেলমেট QR থেকে (আরোহী স্টিকারে রেখেছেন)",
        helping: "আমি সাহায্য করছি: হাসপাতালকে জানান (নাম লাগবে না)",
        helpLinked: "ধন্যবাদ। {h} জানে যে ঘটনাস্থলে সাহায্য আছে (অ্যাম্বুলেন্স প্রায় {m} মিনিট)।",
        helpNotLinked: "ধন্যবাদ। এই আরোহীর কোনো সতর্কবার্তা এখনও সক্রিয় নেই। অনুগ্রহ করে 112-এ ফোন করুন।",
        helpQueued: "সংযোগ নেই। বার্তা সংরক্ষিত হয়েছে, ইন্টারনেট এলেই পাঠানো হবে। এখনই 112-এ ফোন করুন।",
        helpSentLater: "আপনার আগের \"আমি সাহায্য করছি\" বার্তা এখন পাঠানো হয়েছে।",
        helpNoId: "এই পাতা হেলমেট QR থেকে খোলা হয়নি, তাই কোনো আরোহীর সঙ্গে যুক্ত করা যাচ্ছে না। অনুগ্রহ করে 112-এ ফোন করুন।",
        scriptHead: "112-কে কী বলবেন",
        scrCrash: "সড়ক দুর্ঘটনা। একজন দু-চাকার আরোহী আহত।",
        scrWhere: "লোকেশন: {loc}।", scrWhereNone: "লোকেশন: [কাছের চিহ্ন, রাস্তা, গ্রাম বা কিলোমিটার পাথর বলুন]।",
        scrAwake: "আরোহী সজ্ঞান আছেন।", scrUnresp: "আরোহী সাড়া দিচ্ছেন না।", scrBreathing: "শ্বাস চলছে।",
        scrNotBreathing: "ঠিকমতো শ্বাস চলছে না। CPR শুরু করা হয়েছে।", scrBleeding: "প্রচুর রক্তপাত হচ্ছে।",
        scrBlood: "রক্তের গ্রুপ {b}।", scrStay: "তারপর লাইনে থাকুন এবং অপারেটর যা বলেন তা করুন।",
        cprStart: "বিট শুরু করুন", cprStop: "থামান", cprCount: "চাপ", cprTime: "সময়", cprRate: "মিনিটে {n}",
        cprSwap: "2 মিনিট হয়েছে: অন্য কেউ থাকলে এখন বদলে নিন",
        cprSay: "বুকের মাঝখানে জোরে ও দ্রুত চাপ দিন। বিটের সঙ্গে চাপ দিন।",
        breathingBack: "এখন ঠিকমতো শ্বাস নিচ্ছেন", helpArrived: "অ্যাম্বুলেন্স দল দায়িত্ব নিয়েছে", stoppedBreathing: "শ্বাস বন্ধ হয়ে গেছে",
        lawHead: "আইন আপনাকে রক্ষা করে",
        rights: [
          "সৎ উদ্দেশ্যে সাহায্য করার জন্য আপনার বিরুদ্ধে কোনো দেওয়ানি বা ফৌজদারি মামলা করা যাবে না।",
          "পুলিশ, হাসপাতাল বা কাউকে আপনার নাম, ফোন নম্বর বা ঠিকানা দিতে হবে না। এটা আপনার ইচ্ছা।",
          "হাসপাতাল আপনাকে আটকে রাখতে পারবে না, এবং আহতের চিকিৎসার জন্য আপনার কাছে টাকা বা জমা চাইতে পারবে না।",
          "আহত হাসপাতালে ভর্তি হওয়ার পর আপনি চলে যেতে পারেন। হাসপাতালের কাছে প্রাপ্তিস্বীকারপত্র চাইতে পারেন।",
          "সাক্ষী হওয়া আপনার ইচ্ছা। রাজি হলে আপনাকে মাত্র একবার, আপনার সুবিধামতো সময় ও স্থানে জিজ্ঞাসাবাদ করা হবে; ভিডিও কনফারেন্সেও হতে পারে।",
          "আপনার সঙ্গে সম্মানের সঙ্গে আচরণ করতে হবে; ধর্ম, জাতীয়তা, জাত বা লিঙ্গের ভিত্তিতে কোনো বৈষম্য নয়। সাহায্যকারীকে চাপ দেওয়া আধিকারিকদের বিরুদ্ধে শৃঙ্খলামূলক ব্যবস্থা নেওয়া হয়।",
        ],
        rahveer: "রাহ-বীর পুরস্কার: গোল্ডেন আওয়ারে (প্রথম এক ঘণ্টা) আহতকে হাসপাতালে নিয়ে গিয়ে প্রাণ বাঁচালে ₹25,000 ও প্রশংসাপত্র, বছরে 5 বার পর্যন্ত। জেলা কমিটি সিদ্ধান্ত নেয়।",
        cashless: "আহতের চিকিৎসা: নির্দিষ্ট হাসপাতালে দুর্ঘটনা থেকে 7 দিন পর্যন্ত, প্রতি আহতকে ₹1.5 লক্ষ পর্যন্ত নগদহীন চিকিৎসা। টাকার জন্য চিকিৎসায় দেরি করবেন না।",
        srcHead: "সূত্র",
        medNote: "এগুলি প্রশিক্ষণহীন মানুষের জন্য প্রাথমিক চিকিৎসার ধাপ। এগুলি প্রাথমিক চিকিৎসা কোর্সের বিকল্প নয়।",
        reviewNote: "এই অনুবাদ যাচাই ছাড়া তৈরি খসড়া। আসল ব্যবহারের আগে একজন বাংলাভাষী এবং একজন চিকিৎসককে দিয়ে যাচাই করানো দরকার। কিছু অস্পষ্ট হলে English বেছে নিন।",
      },
      steps: {
        safe: { t: "কাছে যাওয়া কি নিরাপদ?", b: ["নিরাপদে পারলে তবেই যান চলাচল থামান: হ্যাজার্ড লাইট জ্বালান, অন্য গাড়িকে সতর্ক করুন, রাস্তা থেকে সরে দাঁড়ান।", "আগুন, চুঁইয়ে পড়া পেট্রোল আর চলন্ত গাড়ির দিকে নজর রাখুন। নিজে দ্বিতীয় আহত হবেন না।"], q: "জায়গাটা কি এখন নিরাপদ?" },
        unsafe: { t: "দূরে থাকুন এবং 112-এ ফোন করুন", b: ["নিরাপদ না হওয়া পর্যন্ত কাছে যাবেন না।", "এখনই 112-এ ফোন করে বলুন জায়গাটা নিরাপদ নয়।", "নিরাপদ জায়গা থেকে গাড়িগুলোকে সতর্ক করুন।"] },
        resp: { t: "আরোহী কি সাড়া দিচ্ছেন?", b: ["তাঁর পাশে হাঁটু গেড়ে বসুন। কাঁধে টোকা দিয়ে জোরে জিজ্ঞেস করুন: \"আপনি কি আমার কথা শুনতে পাচ্ছেন?\"", "তাঁকে ঝাঁকাবেন না, মাথা বা ঘাড় নাড়াবেন না।"], q: "তিনি কি চোখ খুলছেন, কথা বলছেন বা নড়ছেন?" },
        call: { t: "এখনই 112-এ ফোন করুন", b: ["হাত খালি রাখতে ফোন স্পিকারে রাখুন।", "112 ভারতের একক জরুরি নম্বর। 108 জাতীয় অ্যাম্বুলেন্স পরিষেবার নম্বর।", "কল না লাগলে নিচের SMS পাঠান।"] },
        awake: { t: "তিনি সজ্ঞান আছেন", b: ["বলুন সাহায্য আসছে। স্থির থাকতে বলুন।", "তিনি নিজে না খুললে হেলমেট খুলবেন না। ভাইজার (কাচ) তুলে দিতে পারেন।", "আগুন বা গাড়ির বিপদ না থাকলে তাঁকে সরাবেন না।"] },
        breath: { t: "আরোহী কি ঠিকমতো শ্বাস নিচ্ছেন?", b: ["ভাইজার তুলুন; এখনই হেলমেট খুলবেন না।", "বুকের দিকে তাকান এবং শ্বাসের শব্দ শুনুন।", "হাঁপানো বা মাঝে মাঝে একটা শ্বাস স্বাভাবিক শ্বাস নয়।"], q: "শ্বাস কি স্বাভাবিক?" },
        helmet: { t: "শ্বাস নেই: CPR দরকার", b: ["CPR-এর জন্য মানুষটিকে শক্ত মাটিতে চিত করে শোয়াতে হয়।", "পুরো মুখ ঢাকা হেলমেট CPR-এর জন্য খুলতে হয়। দুজনে করুন: একজন নিচ থেকে মাথা ও ঘাড় স্থির করে ধরবেন; অন্যজন হেলমেটের দুই পাশ ফাঁক করে, মাথা না হেলিয়ে সোজা টেনে খুলবেন।", "আপনি একা থাকলে অপেক্ষা করবেন না: বুকে চাপ দেওয়া শুরু করুন।"] },
        cpr: { t: "শুধু হাত দিয়ে CPR", b: ["এক হাতের তালুর গোড়া বুকের মাঝখানে রাখুন, অন্য হাত তার ওপরে। হাত সোজা রাখুন।", "অন্তত 5 সেমি (6 সেমির বেশি নয়) জোরে চাপ দিন, তারপর বুককে পুরো উঠে আসতে দিন।", "বিটের সঙ্গে চাপ দিন: মিনিটে 100 থেকে 120 বার। থামবেন না।", "অন্য কেউ থাকলে বেশি রক্ত পড়া জায়গায় চাপ দিতে বলুন, আর AED থাকলে আনতে বলুন। AED চালু করে তার কণ্ঠের নির্দেশ মানুন।", "সম্ভব হলে প্রায় প্রতি 2 মিনিটে অন্য সাহায্যকারীর সঙ্গে বদলে নিন।"] },
        recovery: { t: "শ্বাস চলছে, কিন্তু সাড়া নেই", b: ["হেলমেট খুলবেন না। শ্বাস দেখতে ভাইজার তুলুন।", "মাথার পিছনে হাঁটু গেড়ে বসে মাথা ও ঘাড় শরীরের সঙ্গে এক সরলরেখায় স্থির করে ধরুন।", "আহত মানুষকে পাশ ফিরিয়ে (রিকভারি পজিশন) শোয়াবেন না। যেমন পেয়েছেন তেমনই রাখুন।", "বমি হলে বা গলায় ঘড়ঘড় শব্দ হয়ে শ্বাসনালী বন্ধ হলে, আগে শ্বাসনালী: অন্যদের সাহায্যে তাঁকে একসঙ্গে পাশ ফেরান, মাথা, ঘাড় ও শরীর এক সরলরেখায় রেখে।", "শ্বাসের দিকে নজর রাখুন। শ্বাস থামলে CPR শুরু করুন।"] },
        bleed: { t: "প্রচুর রক্তপাত?", b: ["রক্ত জমা হওয়া, ফিনকি দিয়ে বেরোনো বা জামাকাপড় ভিজে যাওয়া দেখুন।"], q: "প্রচুর রক্তপাত হচ্ছে কি?" },
        pressure: { t: "ক্ষতের ওপর চাপ দিন", b: ["পরিষ্কার কাপড়, ওড়না বা নিজের হাত দিয়ে ক্ষতের ওপর জোরে চাপ দিন।", "অন্তত 10 মিনিট জোরে চেপে ধরে রাখুন। দেখার জন্য হাত সরাবেন না।"] },
        warm: { t: "গরম রাখুন, কথা বলুন, অপেক্ষা করুন", b: ["জ্যাকেট বা শুকনো কাপড় দিয়ে ঢেকে গরম রাখুন।", "শান্তভাবে কথা বলুন। বলুন সাহায্য আসছে।", "বিপদ (আগুন, গাড়ি) না থাকলে তাঁকে সরাবেন না।", "অ্যাম্বুলেন্স না আসা পর্যন্ত শ্বাসের দিকে নজর রাখুন।"] },
        handover: { t: "অ্যাম্বুলেন্স এলে", b: ["দলকে বলুন কী হয়েছিল, আপনি কী দেখেছেন এবং কী করেছেন (CPR, চাপ)।", "এই পাতা দেখান: এতে আরোহীর রক্তের গ্রুপ ও রোগ আছে।", "আপনার নাম দিতে হবে না। আপনার আইনি অধিকার নিচে আছে।"] },
      },
    },
  };

  // Citations stay in English in every language so that the reference is exact.
  const LAW_CITES = {
    rights: [
      "Motor Vehicles Act 1988, s.134A (inserted by the MV (Amendment) Act 2019)",
      "Motor Vehicles (Protection of Good Samaritans) Rules 2020, G.S.R. 594(E), 29 Sep 2020; MoRTH guidelines, 12 May 2015",
      "MoRTH Good Samaritan guidelines, 12 May 2015, made binding by the Supreme Court (SaveLife Foundation v. Union of India, 30 Mar 2016); PIB (MoRTH), 4 Jan 2026",
      "MoRTH guidelines, 12 May 2015 (approved by the Supreme Court, 2016); PIB (MoRTH), 4 Jan 2026",
      "MoRTH guidelines, 12 May 2015, and SOP, 21 Jan 2016 (Supreme Court, 2016); Good Samaritan Rules 2020; PIB (MoRTH), 4 Jan 2026",
      "Good Samaritan Rules 2020 (PIB, 1 Oct 2020); MoRTH guidelines, 12 May 2015",
    ],
    rahveer: "MoRTH Rah-Veer scheme (from 21 Apr 2025); PIB (MoRTH), 4 Jan 2026. Scheme pages we found list it to 31 Mar 2026: check morth.gov.in for the current status.",
    cashless: "Cashless Treatment of Road Accident Victims Scheme 2025, S.O. 2015(E), 5 May 2025 (Lok Sabha Unstarred Q. 4751, 21 Aug 2025); launched as PM RAHAT, PIB (MoRTH), 14 Feb 2026",
  };

  const SOURCES = [
    { group: "Emergency numbers", items: [
      { text: "ERSS 112: single emergency number; takes voice calls, SMS, e-mail and panic SOS (112.gov.in, About)", url: "https://112.gov.in/about" },
      { text: "Ministry of Home Affairs, Nirbhaya/ERSS: channels include voice call and SMS", url: "https://www.mha.gov.in/index.php/nirbhayaerss-section" },
      { text: "108: National Ambulance Service number, for critical care, trauma and accident victims (Lok Sabha Unstarred Q. 2530, 13 Feb 2026)", url: "https://eparlib.sansad.in/bitstream/123456789/3023216/1/AU2530_40m4aK.pdf" },
    ] },
    { group: "First aid and CPR", items: [
      { text: "AHA 2025 Guidelines for CPR and ECC, Part 7: Adult Basic Life Support (100–120/min, 5–6 cm, full recoil, compression-only for untrained rescuers, speakerphone, swap about every 2 min, firm surface)", url: "https://cpr.heart.org/en/resuscitation-science/cpr-and-ecc-guidelines/adult-basic-life-support" },
      { text: "Resuscitation Council UK 2025 First Aid Guidelines, aligned with ERC 2025 (no recovery position after trauma; hold head and neck in line; airway first; direct pressure; keep warm)", url: "https://www.resus.org.uk/library/2025-resuscitation-guidelines/first-aid-guidelines" },
      { text: "Resuscitation Council UK 2025 Adult Basic Life Support (abnormal breathing or gasping = cardiac arrest)", url: "https://www.resus.org.uk/professional-library/2025-resuscitation-guidelines/adult-basic-life-support-guidelines" },
      { text: "AHA and American Red Cross 2024 Guidelines for First Aid (recovery position only for a non-traumatic cause; suspected neck or back injury: leave as found unless unsafe; direct pressure first)", url: "https://cpr.heart.org/en/resuscitation-science/2024-first-aid-guidelines" },
      { text: "MoHFW (2021), Training Manual on Management of Common Emergencies, Burns and Trauma for MPW at AB-HWCs (two-wheeler crash: do not attempt to remove the helmet, open the visor; no recovery position if neck or spine injury is suspected; press on the wound for at least 10 minutes)", url: "https://npcbvi.mohfw.gov.in/Douments/Training_Manuals/Expanded_services_HWC_non_Eye/Emergency_Care/Emergency_Care_Module_for_MPW.pdf" },
      { text: "Transport for NSW, Motorcycle first aid (a full-face helmet should only be removed if the rider does not have a clear airway and cannot breathe; for resuscitation, at least two people remove it while the head and neck are held still)", url: "https://www.nsw.gov.au/driving-boating-and-transport/roads-safety-and-rules/motorcycles-and-scooters/first-aid" },
      { text: "Indian First Aid Manual (Indian Red Cross Society and St John Ambulance India): recommended for training. Its text could not be opened while this page was written, so no step here is taken from it.", url: "" },
    ] },
    { group: "Good Samaritan law and schemes", items: [
      { text: "Motor Vehicles Act 1988, s.134A, Protection of Good Samaritans (MV (Amendment) Act 2019); Good Samaritan Rules 2020 (PIB, 1 Oct 2020)", url: "https://pib.gov.in/PressReleasePage.aspx?PRID=1660551" },
      { text: "SaveLife Foundation v. Union of India, W.P.(C) 235/2012, Supreme Court, 30 Mar 2016 (MoRTH guidelines of 12 May 2015 and SOP of 21 Jan 2016)", url: "https://api.sci.gov.in/jonew/judis/43521.pdf" },
      { text: "PIB (MoRTH), 4 Jan 2026: Good Samaritan rights and the Rah-Veer award", url: "https://pib.gov.in/PressReleasePage.aspx?PRID=2211227" },
      { text: "Lok Sabha Unstarred Q. 4751, 21 Aug 2025: Cashless Treatment Scheme, S.O. 2015(E), 5 May 2025", url: "https://eparlib.sansad.in/bitstream/123456789/2996727/1/AU4751_QK7Bbv.pdf" },
      { text: "PIB (MoRTH), 14 Feb 2026: PM RAHAT, ₹1.5 lakh for 7 days", url: "https://pib.gov.in/PressReleasePage.aspx?PRID=2228172" },
    ] },
  ];

  const code = l => (l && Object.prototype.hasOwnProperty.call(LANGS, l) ? l : "en");
  const ui = (lang, key) => { const v = STRINGS[code(lang)].ui[key]; return v != null && v !== "" ? v : STRINGS.en.ui[key]; };
  const t = (lang, key, vars) => fmt(ui(lang, key), vars);
  /** The text of a step. Two steps may share one text (callAwake reuses call). */
  const step = (lang, id) => { const k = (FLOW[id] && FLOW[id].text) || id; return STRINGS[code(lang)].steps[k] || STRINGS.en.steps[k]; };
  /** Words to read aloud for a step: title, every line, then the question. */
  const speech = (lang, id) => { const s = step(lang, id); return [s.t].concat(s.b, s.q ? [s.q] : []).join(" "); };

  /** The words to say to the 112 operator, filled in from what the helper has answered so far. */
  function script(lang, s = {}) {
    const L = [t(lang, "scrCrash")];
    L.push(s.loc ? t(lang, "scrWhere", { loc: s.loc }) : t(lang, "scrWhereNone"));
    if (s.responsive === true) L.push(t(lang, "scrAwake"));
    if (s.responsive === false) {
      L.push(t(lang, "scrUnresp"));
      if (s.breathing === true) L.push(t(lang, "scrBreathing"));
      if (s.breathing === false) L.push(t(lang, "scrNotBreathing"));
    }
    if (s.bleeding === true) L.push(t(lang, "scrBleeding"));
    if (s.blood) L.push(t(lang, "scrBlood", { b: s.blood }));
    L.push(t(lang, "scrStay"));
    return L;
  }

  /** Every key/array of English must exist in the other language, with the same array lengths. */
  function missingKeys(lang) {
    const out = [];
    const walk = (a, b, p) => {
      for (const k of Object.keys(a)) {
        const x = a[k], y = b == null ? undefined : b[k], here = p ? p + "." + k : k;
        if (y == null) { out.push(here); continue; }
        if (Array.isArray(x)) { if (!Array.isArray(y) || y.length !== x.length || y.some(v => typeof v !== "string" || !v.trim())) out.push(here); }
        else if (typeof x === "object") walk(x, y, here);
        else if (typeof y !== "string" || (!y.trim() && !(here === "ui.reviewNote" && lang === "en"))) out.push(here);
        else if (/\{\w+\}/.test(x) && (x.match(/\{\w+\}/g) || []).sort().join() !== (y.match(/\{\w+\}/g) || []).sort().join()) out.push(here + " (placeholders)");
      }
    };
    walk(STRINGS.en, STRINGS[lang], "");
    return out;
  }

  // ---------- language choice ----------
  /** The helper's own saved choice wins; then a non-English Indian language set on their phone; then the
   *  rider's profile language (usually the local language); then English. */
  function pickLang({ saved, riderLang, navLangs } = {}) {
    if (saved && LANGS[saved]) return saved;
    for (const l of navLangs || []) { const c = String(l).toLowerCase().split(/[-_]/)[0]; if (c !== "en" && LANGS[c]) return c; }
    if (riderLang && LANGS[riderLang]) return riderLang;
    return "en";
  }
  /** A speechSynthesis voice for the language, or null (then the page stays silent). */
  function pickVoice(voices, lang) {
    const want = code(lang), norm = v => String(v.lang || "").replace("_", "-").toLowerCase();
    const all = (voices || []).filter(v => norm(v).split("-")[0] === want);
    return all.find(v => norm(v) === LANGS[want].voice.toLowerCase()) || all[0] || null;
  }

  // ---------- SMS ----------
  const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
  /** iOS opens "sms:NUMBER&body=…", Android and others "sms:NUMBER?body=…". iPadOS reports itself as a Mac. */
  const platform = (ua = "", touchPoints = 0) => (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1) ? "ios" : "other");
  const cleanNumber = n => String(n || "").replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  function smsHref(to, body, plat) { return `sms:${cleanNumber(to)}${plat === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`; }

  const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
  const GSM_EXT = "^{}\\[~]|€";
  /** Encoding and number of SMS segments the text needs (GSM-7: 160, or 153 per part; UCS-2: 70, or 67 per part). */
  function smsInfo(body) {
    let units = 0, gsm = true;
    for (const ch of body) { if (GSM.includes(ch)) units++; else if (GSM_EXT.includes(ch)) units += 2; else { gsm = false; break; } }
    if (!gsm) { units = body.length; return { encoding: "ucs2", units, segments: units <= 70 ? 1 : Math.ceil(units / 67) }; }
    return { encoding: "gsm7", units, segments: units <= 160 ? 1 : Math.ceil(units / 153) };
  }
  const MAX_SEGMENTS = { gsm7: 2, ucs2: 5 };   // plain text fits in 2 SMS; conditions typed in an Indian script may need up to 5
  const pad = n => String(n).padStart(2, "0");
  const when = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`; };
  const where = p => p && isFinite(p.lat) && isFinite(p.lon)
    ? `Location ${p.lat.toFixed(5)},${p.lon.toFixed(5)}${p.acc ? ` (+-${Math.round(p.acc)}m)` : ""} https://maps.google.com/?q=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`
    : "Location: no GPS, call back for the landmark.";
  const oneLine = s => String(s || "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  /** Fill a body template, cutting the free-text conditions until the message fits the segment budget. */
  function fit(make, conditions) {
    let c = oneLine(conditions).slice(0, 120), body = make(c);
    while (c && smsInfo(body).segments > MAX_SEGMENTS[smsInfo(body).encoding]) { c = c.slice(0, -8).trim(); body = make(c ? c + " (cut)" : ""); if (!c) break; }
    return body;
  }
  /** SMS to 112 in plain English (GSM-7 keeps it to 2 segments and readable on any phone or gateway). */
  function sms112Body({ pos, t = Date.now(), blood, conditions } = {}) {
    const b = BLOOD_GROUPS.includes(blood) ? ` Blood group ${blood}.` : "";
    return fit(c => `ROAD CRASH: injured two-wheeler rider, ambulance needed. ${where(pos)} Time ${when(t)}.${b}${c ? ` Conditions: ${c}.` : ""} Sent by a bystander.`, conditions);
  }
  function smsContactBody({ pos, t = Date.now(), blood, conditions } = {}) {
    const b = BLOOD_GROUPS.includes(blood) ? ` Blood group ${blood}.` : "";
    return fit(c => `URGENT from a bystander: the rider whose helmet QR I scanned has had a road crash. ${where(pos)} Time ${when(t)}.${b}${c ? ` Conditions: ${c}.` : ""} Please call 112 and call this number back.`, conditions);
  }

  // The rider's own fallback (rider app, lib/call112.js): the same messages, sent from the rider's phone.
  function riderSms112Body({ pos, t = Date.now(), blood } = {}) {
    const b = BLOOD_GROUPS.includes(blood) ? ` Blood group ${blood}.` : "";
    return fit(() => `ROAD CRASH: injured two-wheeler rider, ambulance needed. ${where(pos)} Time ${when(t)}.${b} Sent from the rider's phone (Fall Guard).`, "");
  }
  function riderSmsContactBody({ pos, t = Date.now(), blood, hospitalName } = {}) {
    const b = BLOOD_GROUPS.includes(blood) ? ` Blood group ${blood}.` : "", h = oneLine(hospitalName).slice(0, 60);
    return fit(() => `URGENT: I have had a road crash. ${where(pos)} Time ${when(t)}.${b}${h ? ` The app alerted ${h}.` : ""} Please call 112 and call me back.`, "");
  }

  // ---------- helmet QR fragment ----------
  // help.html?id=<riderId>#rr1&b=O%2B&c=Diabetes&p=%2B919876543210&l=or
  // The part after "#" is never sent to a server (not in requests, logs or the Referer header), so the page can
  // show the rider's critical details even when the profile cannot be fetched. Only these four fields are allowed.
  const FRAG_VERSION = "rr1";
  const FRAG_FIELDS = { b: "blood", c: "conditions", p: "contact", l: "lang" };
  const FRAG_MAX_CONDITIONS = 80;
  function cleanFields(o) {
    const out = {};
    if (BLOOD_GROUPS.includes(o.blood)) out.blood = o.blood;
    const c = oneLine(o.conditions).replace(/[\u0000-\u001f\u007f<>]/g, "").slice(0, FRAG_MAX_CONDITIONS).trim();
    if (c) out.conditions = c;
    const p = cleanNumber(o.contact);
    if (/^\+?\d{6,15}$/.test(p)) out.contact = p;
    if (o.lang && LANGS[o.lang]) out.lang = o.lang;
    return out;
  }
  function encodeFragment(fields = {}) {
    const f = cleanFields(fields), parts = [];
    for (const [k, name] of Object.entries(FRAG_FIELDS)) if (f[name]) parts.push(k + "=" + encodeURIComponent(f[name]));
    return parts.length ? "#" + FRAG_VERSION + "&" + parts.join("&") : "";
  }
  function decodeFragment(hash) {
    const s = String(hash || "").replace(/^#/, "").split("&");
    if (s[0] !== FRAG_VERSION) return {};
    const raw = {};
    for (const kv of s.slice(1)) {
      const i = kv.indexOf("="), k = kv.slice(0, i);
      if (i < 1 || !FRAG_FIELDS[k]) continue;
      try { raw[FRAG_FIELDS[k]] = decodeURIComponent(kv.slice(i + 1)); } catch { /* bad escape: skip the field */ }
    }
    return cleanFields(raw);
  }

  /** Merge what the server returned with what the QR carries. The server never returns the phone number,
   *  so the contact can only come from the QR fragment (and only if the rider chose to put it there). */
  function riderDetails(server, qr) {
    const s = server || {}, q = qr || {};
    const d = { name: s.name || null, age: s.age || null, blood: s.blood || q.blood || null, conditions: s.conditions || q.conditions || null, contact: q.contact || null, lang: s.lang || q.lang || null };
    const fromS = !!(server && (s.name || s.blood || s.conditions)), fromQ = !!(q.blood || q.conditions || q.contact);
    d.source = fromS && fromQ ? "both" : fromS ? "server" : fromQ ? "qr" : "none";
    return d;
  }

  /** "offline" when the browser says so or the last request failed; then the page leads with SMS. */
  const connectivity = ({ online, fetchOk } = {}) => (online === false || fetchOk === false ? "offline" : "online");

  // ---------- "I'm helping" retry queue ----------
  const HELP_MAX_AGE_MS = 6 * 3600 * 1000;   // the server links a helper only to an incident from the last 6 hours
  function createHelpQueue(storage, key = "rrHelpQueue") {
    const read = () => { try { const q = JSON.parse(storage.getItem(key) || "[]"); return Array.isArray(q) ? q : []; } catch { return []; } };
    const write = q => { try { storage.setItem(key, JSON.stringify(q)); } catch { /* storage full or blocked */ } };
    return {
      list: read,
      add(id, t = Date.now()) { const q = read(); if (!q.some(x => x.id === id)) { q.push({ id, t }); write(q); } return read().length; },
      async flush(send, now = Date.now()) {
        const sent = [], keep = [];
        for (const x of read()) {
          if (now - x.t > HELP_MAX_AGE_MS) continue;
          try { sent.push({ id: x.id, result: await send(x.id) }); } catch { keep.push(x); }
        }
        write(keep);
        return { sent, left: keep.length };
      },
    };
  }

  return {
    LANGS, NEEDS_REVIEW, START, FLOW, STRINGS, LAW_CITES, SOURCES, BLOOD_GROUPS,
    CPR_RATE, CPR_BPM, SWAP_EVERY_MS, beatIntervalMs, scheduleBeats,
    fmt, t, step, speech, script, missingKeys, pickLang, pickVoice,
    platform, smsHref, smsInfo, sms112Body, smsContactBody, riderSms112Body, riderSmsContactBody, MAX_SEGMENTS,
    encodeFragment, decodeFragment, riderDetails, connectivity, createHelpQueue, HELP_MAX_AGE_MS,
  };
});
