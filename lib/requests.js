/* Nearby-hospital request protocol: who is asked to take a crash patient, who said yes, and what happens when
 * nobody does. Pure functions on incident objects, no I/O; time is always passed in. Used by lib/core.js (Node
 * server and the in-browser demo) and, for the rider's "Hospitals contacted" panel, by public/index.html and
 * public/track.html.
 *
 *   R.rules(over)                                   -> rules with overrides (fan-out, deadline, reach)
 *   R.open(inc, triage, ctx)                        -> sends the first round; returns a line for the timeline
 *   R.respond(inc, hospitalId, answer, ctx)         -> accept / decline by one hospital desk
 *   R.ackPrimary(inc, by, ctx)                      -> the old one-button "Accept" (= accept by the current destination)
 *   R.sweep(inc, ctx)                               -> deadlines: expire, escalate, or flag "no hospital confirmed"
 *   R.end(inc, t, why)                              -> patient arrived / closed / merged: stop asking
 *   R.cleanStatus(body, ctx)                        -> a hospital's own status (accepting / diverting, resources,
 *                                                      CT / ICU / operating theatre not available now)
 *   R.limitsOf(statuses, t, R)                      -> { [hospitalId]: { missing, at, by } } for lib/triage.js
 *   R.reroute(inc, hospitalId, missing, ctx)        -> the destination lost a needed capability: move the alert on
 *   R.metrics(incidents, hospitalId)                -> request metrics from stored incidents only
 *   R.publicView(inc) / R.panel(view)               -> what the rider and the family see
 *
 * Protocol (demo; a real deployment needs onboarded hospitals and a verified contact channel for each desk):
 *  1. A new alert is sent at once to the top-ranked suitable hospital (the primary) and the next 2 (backups),
 *     each with a 90 s answer deadline. Hospitals whose desk set "diverting" are skipped.
 *  2. A desk answers Accept (optionally: trauma bay ready, ICU bed, blood of the patient's group, a note) or
 *     Decline with a reason from a fixed list.
 *  3. The first Accept wins. If it is not the primary, the destination switches to it and the ETA is recalculated
 *     from the rider's last known position. Every other open request becomes "covered elsewhere" and stops alarming.
 *  4. When no request is still open (all declined, or the deadline passed without an answer), the next 2 hospitals
 *     on the ranked list are asked, and so on. A hospital that missed its deadline can still accept until another
 *     one has. When the list runs out: "no hospital confirmed: call 108 / 112" for the rider and the family.
 *  5. If the destination's desk then marks a capability the patient needs (lib/triage.js NEEDS: CT, ICU, operating
 *     theatre) as not available, its request becomes "withdrawn" and the alert moves to the next hospital on the
 *     list that is still capable; the rider, the family and the desk see why.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./triage.js"));
  else root.RRRequests = factory(root.GHTriage);
})(typeof self !== "undefined" ? self : this, function (T) {
  const RULES = {
    version: 1,
    fanout: 3,              // hospitals asked at once when the alert arrives: primary + 2 backups
    escalateBy: 2,          // hospitals asked in each escalation round
    deadlineMs: 90e3,       // time each desk has to answer
    maxEtaMin: 120,         // hospitals further than this (drive-time estimate) are never asked, except the primary
    statusTtlMs: 12 * 3600e3,   // a desk's status (diverting, resources) is ignored 12 h after it was set
    declineReasons: { no_trauma_bay: "no trauma bay free", no_surgeon: "no surgeon available", no_icu_bed: "no ICU bed", no_blood: "no blood of that group", other: "other reason" },
    modes: ["accepting", "diverting"],
    capabilities: ["ct", "icu", "ot"],   // a desk can mark these "not available now" (lib/triage.js CAPS)
    bloodGroups: ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"],
  };
  const STATE_TEXT = { pending: "asked", accepted: "accepted", declined: "declined", expired: "no answer", covered: "covered elsewhere", cancelled: "not needed", withdrawn: "can no longer take the patient" };
  const capWords = missing => (missing || []).map(k => (T.CAPS && T.CAPS[k]) || k).join(", ");
  const OPEN = new Set(["pending", "expired"]);   // a hospital in either state can still accept
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  const clip = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  const flag = v => (v === true || v === "true" || v === "yes" ? true : v === false || v === "false" || v === "no" ? false : null);
  const secs = ms => Math.round(ms / 1000);
  const list = names => (names.length <= 1 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1]);
  const median = xs => { if (!xs.length) return null; const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1); };

  function rules(over) {
    const r = { ...RULES };
    if (over && typeof over === "object") for (const k of ["fanout", "escalateBy", "deadlineMs", "maxEtaMin", "statusTtlMs"]) if (isNum(over[k]) && over[k] > 0) r[k] = over[k];
    return r;
  }

  // ---------------- hospital status (set by the hospital's own desk) ----------------
  function cleanStatus(b, { by, t }) {
    const mode = b && RULES.modes.includes(b.mode) ? b.mode : null;
    if (!mode) return { error: "mode must be accepting or diverting" };
    const beds = Number(b.icuBeds);
    const blood = Array.isArray(b.blood) ? [...new Set(b.blood.filter(g => RULES.bloodGroups.includes(g)))] : null;
    const unavailable = Array.isArray(b.unavailable) ? RULES.capabilities.filter(k => b.unavailable.includes(k)) : [];
    return { status: { mode, traumaBay: flag(b.traumaBay), icuBeds: b.icuBeds != null && b.icuBeds !== "" && Number.isInteger(beds) && beds >= 0 && beds <= 500 ? beds : null,
      blood, ...(unavailable.length ? { unavailable } : {}), note: clip(b.note, 120), by: clip(by, 60) || "hospital desk", at: t } };
  }
  // The status that counts now (stale ones are ignored, so a forgotten "diverting" does not hide a hospital for days).
  const liveStatus = (statuses, id, t, R) => { const s = statuses && statuses[id]; return s && isNum(s.at) && t - s.at < R.statusTtlMs ? s : null; };
  const diverting = (ctx, id) => (liveStatus(ctx.statuses, id, ctx.t, ctx.R) || {}).mode === "diverting";
  // Ranking for requests: diverting hospitals are left out (unless every hospital is diverting). withheld is the
  // form lib/triage.js takes, so a diverting hospital nearer than the choice is listed as skipped, with why.
  function available(hospitals, statuses, t, R) {
    const a = hospitals.filter(h => (liveStatus(statuses, h.id, t, R) || {}).mode !== "diverting");
    const out = a.length ? hospitals.filter(h => !a.includes(h)) : [];
    return { list: a.length ? a : hospitals, skipped: out.map(h => h.name), withheld: out.map(h => ({ hospital: h, code: "diverting", text: "its desk set diverting" })) };
  }
  // What each desk marked "not available now" (CT, ICU, operating theatre), for lib/triage.js opts.limits.
  function limitsOf(statuses, t, R) {
    const out = {};
    for (const id of Object.keys(statuses || {})) {
      const s = liveStatus(statuses, id, t, R);
      if (s && Array.isArray(s.unavailable) && s.unavailable.length) out[id] = { missing: s.unavailable.slice(), at: s.at, by: s.by };
    }
    return out;
  }
  const lacking = (ctx, id, severity) => {
    const s = liveStatus(ctx.statuses, id, ctx.t, ctx.R);
    return T.neededOf && s && Array.isArray(s.unavailable) ? T.neededOf(severity, s.unavailable) : [];
  };

  // ---------------- sending ----------------
  const posOf = inc => (inc.track && inc.track.length ? inc.track[inc.track.length - 1] : inc);
  // ETA from a position to a hospital: ctx.eta (lib/eta.js road times, when data/eta-matrix.json exists) or the
  // straight-line estimate. The source travels with the number so no screen shows an estimate as a road time.
  function etaOf(ctx, from, h) {
    const e = ctx && typeof ctx.eta === "function" ? ctx.eta(from, h) : null;
    return e && e.source === "road" && isNum(e.minutes) ? { minutes: e.minutes, source: "road" } : { minutes: T.etaMin(T.haversineKm(from, h)), source: "estimate" };
  }
  const words = (min, source) => (T.etaWords ? T.etaWords(min, source) : `${min} min`);
  function request(inc, h, role, round, ctx) {
    const km = T.haversineKm(posOf(inc), h), e = etaOf(ctx, posOf(inc), h);
    return { hospitalId: h.id, hospitalName: h.name, role, round, lat: h.lat, lon: h.lon, phone: h.phone || null, traumaLevel: h.traumaLevel ?? null,
      pmRahatDesignated: T.rahatOf ? T.rahatOf(h) : null, km: +km.toFixed(1), etaMin: e.minutes, etaSource: e.source, sentAt: ctx.t, deadline: ctx.t + ctx.R.deadlineMs, state: "pending",
      answeredAt: null, expiredAt: null, by: null, reason: null, note: null, resources: null };
  }
  // Order in which hospitals are asked: the triage target first, then trauma-capable ones, then the rest by ETA;
  // nobody beyond maxEtaMin (except the target itself, which the triage rules already chose). Among the
  // trauma-capable backups the PM-RAHAT rule of lib/triage.js applies: a designated hospital is asked before a
  // non-designated (or unverified) one only if it is at most RAHAT.maxExtraMin[severity] minutes further.
  function order(triage, R) {
    if (!triage || !triage.target) return [];
    const rows = triage.ranked.filter(r => r.id !== triage.target.id && r.etaMin <= R.maxEtaMin);
    const extra = T.RAHAT ? T.RAHAT.maxExtraMin[triage.severity] ?? T.RAHAT.maxExtraMin.serious : 0;
    const key = r => r.etaMin - (T.rahatOf && T.rahatOf(r) === true ? extra : 0);
    const capable = rows.filter(r => r.capable).sort((a, b) => key(a) - key(b) || a.etaMin - b.etaMin);
    return [triage.target.id].concat(capable.map(r => r.id), rows.filter(r => !r.capable).map(r => r.id));
  }
  // Ask h: a new request, or the hospital's earlier one (covered / cancelled) asked again with a fresh deadline.
  function ask(inc, h, role, round, ctx) {
    const old = inc.requests.find(r => r.hospitalId === h.id);
    const fresh = request(inc, h, role, round, ctx);
    if (!old) { inc.requests.push(fresh); return fresh; }
    Object.assign(old, fresh, { late: undefined, missing: undefined });
    return old;
  }
  function open(inc, triage, ctx) {
    const R = ctx.R, ids = order(triage, R), byId = id => ctx.hospitals.find(h => h.id === id);
    inc.requests = [];
    inc.dispatch = { state: "asking", rulesVersion: R.version, order: ids, round: 0, escalations: 0, firstSentAt: ctx.t, primaryId: ids[0] || null,
      confirmedId: null, confirmedAt: null, exhaustedAt: null, endedAt: null };
    const first = ids.slice(0, R.fanout).map(byId).filter(Boolean);
    first.forEach((h, k) => inc.requests.push(request(inc, h, k === 0 ? "primary" : "backup", 0, ctx)));
    if (!first.length) { inc.dispatch.state = "exhausted"; inc.dispatch.exhaustedAt = ctx.t; return "no hospital on the list to ask: call 108 / 112"; }
    const backups = first.slice(1).map(h => h.name);
    return `request sent to ${first[0].name}` + (backups.length ? ` and ${backups.length} backup${backups.length > 1 ? "s" : ""} (${list(backups)})` : "") + `, answer within ${secs(R.deadlineMs)} s`;
  }

  // Ask the next hospitals on the list; or, if none is left, flag it.
  function escalate(inc, ctx) {
    // covered / cancelled requests can be asked again (only after a re-route, when the confirmed hospital withdrew)
    const d = inc.dispatch, asked = new Set(inc.requests.filter(r => r.state !== "covered" && r.state !== "cancelled").map(r => r.hospitalId));
    const next = d.order.filter(id => !asked.has(id) && !diverting(ctx, id) && !lacking(ctx, id, inc.severity).length)
      .map(id => ctx.hospitals.find(h => h.id === id)).filter(Boolean).slice(0, ctx.R.escalateBy);
    if (!next.length) {
      d.state = "exhausted"; d.exhaustedAt = ctx.t;
      inc.timeline.push({ at: ctx.t, what: "no hospital confirmed: every hospital asked declined or did not answer; call 108 / 112" });
      return;
    }
    d.round++; d.escalations++;
    for (const h of next) ask(inc, h, "escalation", d.round, ctx);
    inc.timeline.push({ at: ctx.t, what: `request escalated to ${list(next.map(h => h.name))}, answer within ${secs(ctx.R.deadlineMs)} s` });
  }

  // Deadlines. Returns true when something changed.
  function sweep(inc, ctx) {
    const d = inc.dispatch;
    if (!d || d.state !== "asking" || !Array.isArray(inc.requests)) return false;
    const late = inc.requests.filter(r => r.state === "pending" && ctx.t >= r.deadline);
    for (const r of late) { r.state = "expired"; r.expiredAt = ctx.t; }
    if (late.length) inc.timeline.push({ at: ctx.t, what: `no answer from ${list(late.map(r => r.hospitalName))} within ${secs(ctx.R.deadlineMs)} s` });
    if (inc.requests.some(r => r.state === "pending")) return late.length > 0;
    escalate(inc, ctx);
    return true;
  }

  // ---------------- answers ----------------
  // The patient now goes to h: destination, ETA from the last known position, plan.
  function switchTo(inc, h, ctx) {
    const from = inc.hospitalName, e = etaOf(ctx, posOf(inc), h), eta = e.minutes;
    const capable = T.capableFor ? T.capableFor(h, inc.severity, null).ok : isNum(h.traumaLevel) && h.traumaLevel <= (inc.severity === "critical" ? 2 : 3);
    inc.hospitalId = h.id; inc.hospitalName = h.name; inc.etaMin = eta; inc.etaSource = e.source;
    inc.plan = capable ? "direct" : "stabilise_then_transfer";
    inc.reason = `${h.name} confirmed it can take the patient: trauma level ${h.traumaLevel ?? "?"}, about ${words(eta, e.source)}${capable ? "" : "; stabilise there, then transfer"}${T.rahatText ? "; " + T.rahatText(h) : ""}.`;
    if (T.rahatOf) inc.pmRahat = { designated: T.rahatOf(h), hospitalId: h.id };
    inc.timeline.push({ at: ctx.t, what: `destination changed from ${from || "the first choice"} to ${h.name}, about ${words(eta, e.source)}` });
  }
  function confirm(inc, r, ctx) {
    const d = inc.dispatch, others = inc.requests.filter(x => x !== r && OPEN.has(x.state));
    for (const x of others) x.state = "covered";
    d.state = "confirmed"; d.confirmedId = r.hospitalId; d.confirmedAt = ctx.t;
    return others;
  }
  function cleanAnswer(a) {
    const decision = a && (a.decision === "accept" || a.decision === "decline") ? a.decision : null;
    if (!decision) return { error: "decision must be accept or decline" };
    if (decision === "decline" && !RULES.declineReasons[a.reason]) return { error: "a decline needs a reason: " + Object.keys(RULES.declineReasons).join(", ") };
    if (decision === "decline" && a.reason === "other" && !clip(a.note, 120)) return { error: "say why in the note when the reason is other" };
    const res = { traumaBay: flag(a.traumaBay), icuBed: flag(a.icuBed), blood: flag(a.blood) };
    return { decision, reason: decision === "decline" ? a.reason : null, note: clip(a.note, 120), resources: decision === "accept" && Object.values(res).some(v => v != null) ? res : null };
  }
  const resText = res => (!res ? "" : [res.traumaBay === true ? "trauma bay ready" : res.traumaBay === false ? "no trauma bay" : null, res.icuBed === true ? "ICU bed" : res.icuBed === false ? "no ICU bed" : null,
    res.blood === true ? "blood available" : res.blood === false ? "blood not available" : null].filter(Boolean).join(", "));

  // One desk's answer. Returns { status, error } or { ok: true, switched }.
  function respond(inc, hospitalId, answer, ctx) {
    if (!inc.dispatch || !Array.isArray(inc.requests)) return { status: 409, error: "this alert was sent before hospital requests existed" };
    const r = inc.requests.find(x => x.hospitalId === hospitalId);
    if (!r) return { status: 404, error: "no request was sent to this hospital for this alert" };
    const a = cleanAnswer(answer);
    if (a.error) return { status: 400, error: a.error };
    const by = clip(ctx.by, 60) || r.hospitalName, who = by === r.hospitalName ? r.hospitalName : `${r.hospitalName} (${by})`;
    if (inc.status === "arrived" || inc.status === "closed") return { status: 409, error: "this alert has ended" };
    if (r.state === "accepted") return { status: 409, error: "already accepted" };
    if (r.state === "declined" && a.decision === "decline") return { status: 409, error: "already declined" };
    if (r.state === "cancelled") return { status: 409, error: "this request is no longer needed" };
    if (r.state === "withdrawn") return { status: 409, error: `your desk marked ${capWords(r.missing)} unavailable for this patient; the alert moved on` };
    // A desk that declined may change its mind while nobody else has accepted.
    if (r.state === "covered" || (r.state === "declined" && inc.dispatch.state === "confirmed")) {
      const conf = inc.requests.find(x => x.state === "accepted");
      inc.timeline.push({ at: ctx.t, what: `${who} answered ${a.decision} after the patient was covered by ${conf ? conf.hospitalName : "another hospital"}` });
      return { status: 409, error: "covered elsewhere", confirmed: conf ? conf.hospitalName : null };
    }
    const wasLate = r.state === "expired";
    r.answeredAt = ctx.t; r.by = by; r.note = a.note; r.late = wasLate || undefined;
    if (a.decision === "decline") {
      r.state = "declined"; r.reason = a.reason;
      inc.timeline.push({ at: ctx.t, what: `${who} declined: ${RULES.declineReasons[a.reason]}${a.note ? " (" + a.note + ")" : ""}` });
      if (inc.dispatch.state === "asking" && !inc.requests.some(x => x.state === "pending")) escalate(inc, ctx);
      return { ok: true, switched: false };
    }
    r.state = "accepted"; r.reason = null; r.resources = a.resources;
    const others = confirm(inc, r, ctx), extra = [resText(a.resources), a.note].filter(Boolean).join("; ");
    inc.status = "accepted"; (inc.acks ||= []).push({ by, at: ctx.t, hospitalId: r.hospitalId });
    inc.timeline.push({ at: ctx.t, what: `accepted by ${who}${wasLate ? " after its deadline" : ""}${extra ? ": " + extra : ""}${others.length ? `; ${list(others.map(x => x.hospitalName))} told: covered elsewhere` : ""}` });
    const h = ctx.hospitals.find(x => x.id === r.hospitalId);
    const switched = !!h && inc.hospitalId !== h.id;
    if (switched) switchTo(inc, h, ctx);
    return { ok: true, switched };
  }

  /**
   * The destination's desk marked a capability this patient needs as not available (CT, ICU, operating theatre).
   * Its request is withdrawn and the alert moves to the next hospital on the list that is not diverting, has not
   * declined or withdrawn, and lacks nothing the patient needs; that hospital is asked with a fresh deadline and
   * becomes the destination. Returns { moved: true, to } / { moved: false } (no one left: "call 108 / 112") / null.
   */
  function reroute(inc, hospitalId, missing, ctx) {
    if (!inc.dispatch || !Array.isArray(inc.requests) || inc.status === "arrived" || inc.status === "closed") return null;
    if (inc.hospitalId !== hospitalId || !missing || !missing.length) return null;
    const d = inc.dispatch, from = inc.hospitalName, what = capWords(missing);
    const r = inc.requests.find(x => x.hospitalId === hospitalId);
    if (r) { r.state = "withdrawn"; r.missing = missing.slice(); r.answeredAt = ctx.t; r.reason = null; }
    if (d.state === "confirmed") { d.confirmedId = null; d.confirmedAt = null; }
    d.state = "asking"; inc.status = "alerted";
    const gone = new Set(inc.requests.filter(x => x.state === "declined" || x.state === "withdrawn").map(x => x.hospitalId));
    const next = d.order.filter(id => id !== hospitalId && !gone.has(id) && !diverting(ctx, id) && !lacking(ctx, id, inc.severity).length)
      .map(id => ctx.hospitals.find(h => h.id === id)).find(Boolean) || null;
    const move = { at: ctx.t, fromId: hospitalId, fromName: from, missing: missing.slice(), toId: next ? next.id : null, toName: next ? next.name : null };
    (inc.reroutes ||= []).push(move);
    d.reroutes = (d.reroutes || 0) + 1;
    // the other open requests stay open: any of them may still accept first
    if (!next) {
      if (!inc.requests.some(x => OPEN.has(x.state))) { d.state = "exhausted"; d.exhaustedAt = ctx.t; }
      inc.reason = `${from} marked ${what} unavailable; no other capable hospital on the list to move the alert to: call 108 / 112.`;
      inc.timeline.push({ at: ctx.t, what: `${from} marked ${what} unavailable for this patient; no other capable hospital left to ask: call 108 / 112` });
      return { moved: false };
    }
    d.round++;
    ask(inc, next, "reroute", d.round, ctx);
    inc.timeline.push({ at: ctx.t, what: `${from} marked ${what} unavailable for this patient: alert moved to ${next.name}, answer within ${secs(ctx.R.deadlineMs)} s` });
    switchTo(inc, next, ctx);
    // switchTo's reason says the hospital "confirmed"; here it has only been asked, so say that instead.
    inc.reason = `Moved from ${from}: its desk marked ${what} unavailable. Now asking ${next.name}: trauma level ${next.traumaLevel ?? "?"}, about ${words(inc.etaMin, inc.etaSource)}${inc.plan === "direct" ? "" : "; stabilise there, then transfer"}${T.rahatText ? "; " + T.rahatText(next) : ""}.`;
    // The skipped list now explains the new destination: preferences that pointed at the old one go, the hospital
    // that withdrew is added if it is nearer, and the new destination is no longer "passed over".
    if (Array.isArray(inc.skipped)) {
      const PREF = new Set(["rahat", "higher_level"]), whyText = `${what} marked unavailable by its desk`;
      const keep = inc.skipped.filter(x => x.id !== next.id && x.id !== hospitalId && !(x.codes || []).every(c => PREF.has(c)) && !(isNum(x.etaMin) && isNum(inc.etaMin) && x.etaMin > inc.etaMin));
      if (r && isNum(r.etaMin) && (!isNum(inc.etaMin) || r.etaMin <= inc.etaMin))
        keep.push({ id: hospitalId, name: from, etaMin: r.etaMin, etaSource: r.etaSource || "estimate", codes: ["unavailable"], why: [whyText], text: `${from}: ${whyText}` });
      inc.skipped = keep.sort((a, b) => a.etaMin - b.etaMin);
    }
    return { moved: true, to: next.name };
  }

  // The old one-button Accept (POST /api/incidents/:id/ack): an accept by the current destination. Returns the
  // names told "covered elsewhere" (the caller writes them into its own timeline line).
  function ackPrimary(inc, by, ctx) {
    if (!inc.dispatch || !Array.isArray(inc.requests) || inc.dispatch.state === "confirmed") return [];
    const r = inc.requests.find(x => x.hospitalId === inc.hospitalId);
    if (!r || r.state === "covered" || r.state === "cancelled") return [];
    r.state = "accepted"; r.answeredAt = ctx.t; r.by = clip(by, 60) || r.hospitalName; r.reason = null;
    return confirm(inc, r, ctx).map(x => x.hospitalName);
  }

  // Arrived, closed, or merged into another alert: open requests are no longer needed. No timeline line.
  function end(inc, t, why = "ended") {
    if (!inc.dispatch || !Array.isArray(inc.requests)) return false;
    let changed = false;
    for (const r of inc.requests) if (r.state === "pending" || r.state === "expired") { r.state = "cancelled"; changed = true; }
    if (inc.dispatch.state === "asking" || inc.dispatch.state === "exhausted") { inc.dispatch.state = why === "merged" ? "merged" : "ended"; inc.dispatch.endedAt = t; changed = true; }
    return changed;
  }

  // ---------------- metrics (stored incidents only; null where there is no data) ----------------
  function metrics(incidents, hospitalId = null) {
    const incs = (Array.isArray(incidents) ? incidents : []).filter(i => i && i.dispatch && Array.isArray(i.requests) && i.dispatch.state !== "merged"
      && (!hospitalId || i.requests.some(r => r.hospitalId === hospitalId)));
    const reqs = incs.flatMap(i => i.requests).filter(r => !hospitalId || r.hospitalId === hospitalId);
    const count = s => reqs.filter(r => r.state === s).length;
    const declines = Object.fromEntries(Object.keys(RULES.declineReasons).map(k => [k, 0]));
    for (const r of reqs) if (r.state === "declined" && declines[r.reason] != null) declines[r.reason]++;
    const answered = reqs.filter(r => isNum(r.answeredAt) && (r.state === "accepted" || r.state === "declined") && isNum(r.sentAt)).map(r => (r.answeredAt - r.sentAt) / 1000);
    const firstAccept = incs.filter(i => isNum(i.dispatch.confirmedAt)).map(i => (i.dispatch.confirmedAt - i.dispatch.firstSentAt) / 1000);
    return {
      alerts: incs.length,
      requests: { sent: reqs.length, accepted: count("accepted"), declined: count("declined"), noAnswer: reqs.filter(r => isNum(r.expiredAt)).length,   // missed the deadline (some answered later)
        covered: count("covered"), cancelled: count("cancelled"), pending: count("pending"), withdrawn: count("withdrawn") },
      declinesByReason: declines,
      answerSec: { n: answered.length, median: median(answered) },
      firstAcceptSec: { n: firstAccept.length, median: median(firstAccept) },
      escalations: incs.reduce((s, i) => s + (i.dispatch.escalations || 0), 0),
      escalatedAlerts: incs.filter(i => i.dispatch.escalations > 0).length,
      reroutedAlerts: incs.filter(i => (i.dispatch.reroutes || 0) > 0).length,
      confirmedByOther: incs.filter(i => i.dispatch.confirmedId && i.dispatch.confirmedId !== i.dispatch.primaryId).length,
      noHospitalConfirmed: incs.filter(i => i.dispatch.state === "exhausted" || (i.dispatch.state === "ended" && isNum(i.dispatch.exhaustedAt))).length,
    };
  }

  // ---------------- what the rider and the family see ----------------
  function publicView(inc) {
    if (!inc || !inc.dispatch || !Array.isArray(inc.requests)) return null;
    const conf = inc.requests.find(r => r.state === "accepted") || null;
    return {
      state: inc.dispatch.state, deadline: Math.max(0, ...inc.requests.filter(r => r.state === "pending").map(r => r.deadline)) || null,
      hospitals: inc.requests.map(r => ({ name: r.hospitalName, role: r.role, state: r.state, text: STATE_TEXT[r.state] || r.state,
        reason: r.state === "declined" ? RULES.declineReasons[r.reason] || null : r.state === "withdrawn" ? `${capWords(r.missing)} not available` : null,
        missing: r.state === "withdrawn" ? (r.missing || []).slice() : undefined, etaMin: r.etaMin, etaSource: r.etaSource || "estimate" })),
      moves: (inc.reroutes || []).map(m => ({ at: m.at, from: m.fromName, to: m.toName, missing: m.missing.slice(), why: `${capWords(m.missing)} marked unavailable` })),
      confirmed: conf ? { name: conf.hospitalName, lat: conf.lat, lon: conf.lon, phone: conf.phone || null, pmRahatDesignated: conf.pmRahatDesignated ?? null, etaMin: inc.hospitalName === conf.hospitalName ? inc.etaMin : conf.etaMin,
        etaSource: (inc.hospitalName === conf.hospitalName ? inc.etaSource : conf.etaSource) || "estimate",
        resources: resText(conf.resources) || null } : null,
    };
  }
  const escHtml = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  // Small HTML panel ("Hospitals contacted"), shared by the rider app and the family tracking page.
  // tr(key, vars, english) lets a page that loads lib/i18n.js show the newer lines in the reader's language.
  function panel(v, { now = Date.now(), tr = null } = {}) {
    if (!v) return "";
    const say = (k, vars, en) => (typeof tr === "function" ? tr(k, vars) : en);
    const cls = { accepted: "low", declined: "high", expired: "medium", pending: "", covered: "", cancelled: "", withdrawn: "high" };
    const moves = (v.moves || []).map(m => `<p class="banner warn on" style="margin:0 0 8px">${escHtml(m.to
      ? say("route.moved", { from: m.from, to: m.to, what: capWords(m.missing) }, `Moved from ${m.from} to ${m.to}: ${m.from} marked ${capWords(m.missing)} unavailable.`)
      : say("route.movedNone", { from: m.from, what: capWords(m.missing) }, `${m.from} marked ${capWords(m.missing)} unavailable and no other capable hospital is left to ask. Call 108 or 112.`))}</p>`).join("");
    const rows = v.hospitals.map(h => `<li><b>${escHtml(h.name)}</b>${h.role === "primary" ? "" : ` <span class="mute">(${h.role === "backup" ? "backup" : h.role === "reroute" ? "moved here" : "asked next"})</span>`}: `
      + `<span class="pill ${cls[h.state] || ""}">${escHtml(h.text)}${h.reason ? ": " + escHtml(h.reason) : ""}</span>${h.etaMin != null ? ` <span class="mute">about ${escHtml(words(h.etaMin, h.etaSource))} away</span>` : ""}</li>`).join("");
    let head;
    if (v.confirmed) {
      const c = v.confirmed;
      head = `<p><b>${escHtml(c.name)} has confirmed it will take the patient</b>${c.etaMin != null ? `, about ${escHtml(words(c.etaMin, c.etaSource))} away` : ""}.${c.resources ? ` <span class="mute">${escHtml(c.resources)}.</span>` : ""}</p>
        <div class="row">${c.phone ? `<a class="btn" href="tel:${escHtml(String(c.phone).replace(/[^\d+]/g, ""))}">Call ${escHtml(c.name)}</a>` : ""}
        <a class="btn ghost" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${+c.lat},${+c.lon}">Directions</a>
        <a class="btn red" href="tel:108">108 ambulance</a></div>${c.phone ? "" : `<p class="mute">No verified phone number for this hospital in our list yet; call 108 or 112 to reach it.</p>`}`;
    } else if (v.state === "exhausted") {
      head = `<div class="banner warn on"><b>No hospital has confirmed yet.</b> Call 108 or 112 now; hospitals asked can still accept, and this page will update.</div>
        <div class="row"><a class="btn red" href="tel:112">Call 112</a><a class="btn red" href="tel:108">108 ambulance</a></div>`;
    } else if (v.state === "asking") {
      const left = v.deadline ? Math.max(0, Math.round((v.deadline - now) / 1000)) : null;
      head = `<p>Waiting for a hospital to confirm${left != null ? ` (answers due in ${left} s)` : ""}. If nobody confirms, the next hospitals are asked.</p>`;
    } else head = `<p class="mute">Hospital requests closed.</p>`;
    return `${moves}${head}<ul class="reqlist" style="margin:8px 0 0;padding-left:18px">${rows}</ul>`;
  }

  return { RULES, STATE_TEXT, rules, cleanStatus, liveStatus, available, limitsOf, order, open, sweep, respond, reroute, ackPrimary, end, metrics, publicView, panel };
});
