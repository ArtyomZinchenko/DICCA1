/* Colour-distractor contextual cueing, browser version (jsPsych 8 + SaccadeJS webcam eye tracking).
 *
 * Same design as the PsychoPy version: the trial lists come from design.py
 * (python design.py --export-web 1-40 -> trials/S001.json ...).
 *
 * URL parameters (index.html?id=<SONA code>&...):
 *   id=abc123       SONA survey code (SONA adds it; it is used for the credit link and the file name)
 *   subj=7          trial list / participant number 1-40 (tests). Without it the number comes from
 *                   DataPipe's condition assignment (condition 0-39 -> 1-40), else at random.
 *   lang=de|en      language of the participant texts (default de)
 *   tracker=saccade|none   webcam eye tracking on (default) or off
 *   demo=1          demo for visitors: like quick=1, random trial list, no DataPipe call, nothing
 *                   saved or uploaded
 *   quick=1         short test run: 4 practice trials, blocks 1, 2, 17, 18 with 6 trials, 6 recognition
 *   debug=1         shows the live gaze dot and the validation result on screen
 *   timesync=0      skip the 15-s flicker that measures the camera delay
 *   mode=live|auto|deferred   SaccadeJS processing mode (default live)
 *   pxdeg=41.5      pixels per degree known (lab monitor at a fixed distance): skips the virtual chinrest
 * Start: a start page asks for camera access BEFORE fullscreen (the browser's permission prompt
 * would otherwise end fullscreen). Before every trial: if fullscreen was left or the display does
 * not fit the window, the participant is asked to return to fullscreen. A failed gaze check (gaze
 * not at the centre within 3 s, e.g. face lost) skips the display, shows the camera image to sit
 * as at the start, re-validates (recalibrates if needed) and repeats the trial (gaze_fail = 1
 * rows have no display; after maxGazeFails failures in a row the trial runs without the check).
 * Data: uploaded to DataPipe (-> Google Drive) as JSON: one part file at every break (the trials
 * since the previous part, so a dropout still leaves data) and the full file at the end:
 *   ColDist_S007_<id>_<date>_part03.json ... ColDist_S007_<id>_<date>_full.json
 * Test runs (subj= or quick= in the URL) get the prefix TEST_. If the final upload fails, the
 * participant downloads the file and e-mails it. With a SONA id, the end page links to the credit.
 */

const P = new URLSearchParams(window.location.search);
const LANG = P.get("lang") === "en" ? "en" : "de";
const TRACKER = P.get("tracker") === "none" ? "none" : "saccade";
const DEMO = P.get("demo") === "1";      // demo (homepage "Try it"): short run, nothing saved or uploaded
const QUICK = P.get("quick") === "1" || DEMO;
const DEBUG = P.get("debug") === "1";
const TIMESYNC = P.get("timesync") !== "0";
const PXDEG = parseFloat(P.get("pxdeg"));
const SACCADE_MODE = ["live", "auto", "deferred"].includes(P.get("mode")) ? P.get("mode") : "live";

// Online settings
const ONLINE = {
  datapipeId: "XudkUFjMfwgC",       // DataPipe experiment -> Google Drive (DataPipe/<experiment>)
  nLists: 50,                       // trial lists web/trials/S001-S050.json (= DataPipe conditions)
  sonaCompletionUrl: "",            // SONA "client-side completion URL", ending in survey_code=
  contact: window.STUDY_CONTACT || "",   // set in contact.js (e-mail shown if the upload fails)
};
const SONA_ID = (P.get("id") || "").replace(/[^A-Za-z0-9_-]/g, "");
const FROM_SONA = SONA_ID !== "" && SONA_ID !== "SURVEY_CODE";
const IS_TEST = P.has("subj") || QUICK;   // (DEMO implies QUICK)

const CFG = {
  breakEvery: 4,             // blocks (64 trials)
  maxRT: 5000,               // ms
  validMaxDeg: 3.0,          // validation: median error above this -> calibrate again
  maxCalibAttempts: 3,
  recheckAfterBreak: true,   // short validation after every break, recalibration if needed
  gazeCheckDeg: 3.0,         // webcam: start the display once gaze is within this of the centre
  maxGazeFails: 2,           // failed gaze checks in a row before a trial runs without the check
  minHalfFieldDeg: 9.2,      // displays need +-9.2 deg in the window (outermost item centre 8.94 deg + half an item)
  bg: [10, 10, 10],
};

const TXT = {
  de: {
    welcome: "<p>Willkommen!</p><p>Sie sehen gleich Bilder mit vielen <b>L</b> und einem <b>T</b>.<br>" +
      "Suchen Sie das T und geben Sie seine Ausrichtung an:</p>" +
      "<p>Querbalken des T auf der LINKEN Seite &rarr; LINKE Pfeiltaste<br>" +
      "Querbalken des T auf der RECHTEN Seite &rarr; RECHTE Pfeiltaste</p>" +
      "<p>Schauen Sie zu Beginn jedes Durchgangs auf den Punkt in der Mitte.<br>" +
      "Sobald die Buchstaben erscheinen, dürfen Sie die Augen frei bewegen.<br>" +
      "Antworten Sie so schnell und genau wie möglich.</p>" +
      "<p>Drücken Sie die Leertaste, um die Übung zu starten.</p>",
    practiceEnd: "<p>Die Übung ist beendet.</p><p>Drücken Sie die Leertaste, um das Experiment zu starten.</p>",
    learning: "<p>Das Experiment beginnt jetzt.</p><p>Schauen Sie zu Beginn jedes Durchgangs auf den Punkt in der Mitte " +
      "und suchen Sie dann das T.</p><p>Drücken Sie die Leertaste, um zu beginnen.</p>",
    transfer: "<p>Ab jetzt ist in jedem Bild eines der L <b>farbig</b>.</p>" +
      "<p>Das farbige Element ist nie das gesuchte T.<br>Bitte ignorieren Sie es und suchen Sie weiter nach dem T.</p>" +
      "<p>Drücken Sie die Leertaste, um weiterzumachen.</p>",
    break: (d, n) => `<p>Kurze Pause (${d} von ${n} Blöcken geschafft).</p><p>Drücken Sie die Leertaste, um weiterzumachen.</p>`,
    recog: "<p>Fast geschafft!</p><p>Im Experiment wurden einige Suchbilder viele Male wiederholt.<br>" +
      "Bitte geben Sie bei jedem der folgenden Bilder an, ob Sie die Anordnung der Elemente schon einmal gesehen haben.</p>" +
      "<p>J = JA, schon gesehen &nbsp;&nbsp; N = NEIN, noch nicht gesehen</p>" +
      "<p>Lassen Sie sich Zeit, hier kommt es NICHT auf Schnelligkeit an!</p><p>Drücken Sie die Leertaste, um zu beginnen.</p>",
    calib: "<p>Jetzt wird die Kamera auf Ihre Augen eingestellt.</p><p>Bitte folgen Sie den Punkten mit den Augen " +
      "und halten Sie den Kopf möglichst ruhig.</p><p>Drücken Sie die Leertaste.</p>",
    recalib: "<p>Die Blickmessung ist ungenau geworden. Bitte setzen Sie sich wieder wie zu Beginn hin; " +
      "es folgt eine kurze Neueinstellung.</p><p>Drücken Sie die Leertaste.</p>",
    tooClose: (now, need) => "<p>Die Bilder passen bei diesem Abstand nicht ganz auf den Bildschirm.</p>" +
      `<p>Sie sitzen etwa <b>${now} cm</b> vom Bildschirm entfernt. Bitte rücken Sie auf etwa <b>${need} cm</b> heran ` +
      "und bleiben Sie dann so sitzen.</p><p>Danach wird der Abstand noch einmal gemessen: die Kartengröße ist schon " +
      "eingestellt (einfach bestätigen), nur der Punkt-Test wird wiederholt.</p><p>Drücken Sie die Leertaste.</p>",
    gazeLost: "<p>Ihre Augen wurden nicht mehr richtig erkannt.</p><p>Bitte setzen Sie sich wieder wie zu Beginn " +
      "vor die Kamera; Sie sehen gleich das Kamerabild. Danach folgt eine kurze Überprüfung.</p><p>Drücken Sie die Leertaste.</p>",
    fullscreenLost: "<p>Das Experiment hat den Vollbildmodus verlassen.</p><p>Bitte klicken Sie auf „Weiter“, um zum Vollbild zurückzukehren.</p>",
    camStart: "<p>Willkommen!</p><p>Für dieses Experiment wird Ihre Kamera benötigt (Blickmessung). " +
      "Es werden keine Videobilder gespeichert oder übertragen.</p><p>Bitte klicken Sie auf „Kamera freigeben“ " +
      "und erlauben Sie den Zugriff.</p>",
    camButton: "Kamera freigeben", camDenied: "<p>Ohne Kamerazugriff kann das Experiment leider nicht durchgeführt werden.</p>" +
      "<p>Bitte erlauben Sie den Zugriff in den Browser-Einstellungen und laden Sie die Seite neu.</p>",
    demoEnd: "<h2>Ende der Demo</h2><p>Das war eine kurze Demo-Version. Es wurden keine Daten gespeichert oder übertragen.</p>" +
      "<p>Sie können das Fenster jetzt schließen.</p>",
    saving: "<p>Das Experiment ist beendet. Vielen Dank!</p><p>Die Daten werden gespeichert, bitte warten und das Fenster nicht schließen …</p>",
    savedOk: "<h2>Vielen Dank für Ihre Teilnahme!</h2><p>Ihre Daten wurden erfolgreich übertragen.</p>" +
      "<p>Bitte laden Sie zur Sicherheit noch die Datendatei herunter und bewahren Sie sie auf, bis Ihnen die Teilnahme gutgeschrieben wurde:</p>",
    savedFail: (err, mail) => `<h2>Vielen Dank für Ihre Teilnahme!</h2><p>Leider konnten die Daten nicht automatisch gespeichert werden (${err}).</p>` +
      `<p>Bitte laden Sie die Datei herunter und schicken Sie sie per E-Mail an: ${mail}</p>`,
    download: "Datei herunterladen", toSona: "Weiter zu SONA (Gutschrift)", closeWindow: "Danach können Sie das Fenster schließen.",
    wrong: "Falsch", slow: "Zu langsam",
  },
  en: {
    welcome: "<p>Welcome!</p><p>You will see pictures with many <b>L</b>s and one <b>T</b>.<br>" +
      "Find the T and indicate its orientation:</p>" +
      "<p>Crossbar of the T on the LEFT side &rarr; LEFT arrow key<br>" +
      "Crossbar of the T on the RIGHT side &rarr; RIGHT arrow key</p>" +
      "<p>At the start of each trial, look at the dot in the centre.<br>" +
      "As soon as the letters appear, you may move your eyes freely.<br>" +
      "Respond as quickly and accurately as possible.</p>" +
      "<p>Press the space bar to start the practice.</p>",
    practiceEnd: "<p>The practice is over.</p><p>Press the space bar to start the experiment.</p>",
    learning: "<p>The experiment begins now.</p><p>At the start of each trial, look at the dot in the centre, " +
      "then search for the T.</p><p>Press the space bar to begin.</p>",
    transfer: "<p>From now on, one of the Ls in every picture is <b>coloured</b>.</p>" +
      "<p>The coloured item is never the T you are looking for.<br>Please ignore it and keep searching for the T.</p>" +
      "<p>Press the space bar to continue.</p>",
    break: (d, n) => `<p>Short break (${d} of ${n} blocks completed).</p><p>Press the space bar to continue.</p>`,
    recog: "<p>Almost done!</p><p>In the experiment, some search pictures were repeated many times.<br>" +
      "For each of the following pictures, please indicate whether you have seen the arrangement of the items before.</p>" +
      "<p>J = YES, seen before &nbsp;&nbsp; N = NO, not seen before</p>" +
      "<p>Take your time, speed does NOT matter here!</p><p>Press the space bar to begin.</p>",
    calib: "<p>The camera will now be set up for your eyes.</p><p>Please follow the dots with your eyes " +
      "and keep your head as still as possible.</p><p>Press the space bar.</p>",
    recalib: "<p>The gaze measurement has become inaccurate. Please sit as at the start; " +
      "a short re-calibration follows.</p><p>Press the space bar.</p>",
    tooClose: (now, need) => "<p>At this distance the pictures do not fit on the screen.</p>" +
      `<p>You are sitting about <b>${now} cm</b> from the screen. Please move closer, to about <b>${need} cm</b>, ` +
      "and then stay there.</p><p>The distance is then measured again: the card size is already set (just confirm it), " +
      "only the dot test is repeated.</p><p>Press the space bar.</p>",
    gazeLost: "<p>Your eyes were no longer detected properly.</p><p>Please sit in front of the camera as at the start; " +
      "you will see the camera image. A short check follows.</p><p>Press the space bar.</p>",
    fullscreenLost: "<p>The experiment has left full screen mode.</p><p>Please click “Continue” to return to full screen.</p>",
    camStart: "<p>Welcome!</p><p>This experiment needs your camera (gaze tracking). No video is stored or sent.</p>" +
      "<p>Please click “Allow camera” and allow access.</p>",
    camButton: "Allow camera", camDenied: "<p>Without camera access the experiment cannot run.</p>" +
      "<p>Please allow access in the browser settings and reload the page.</p>",
    demoEnd: "<h2>End of the demo</h2><p>This was a short demo version. No data were saved or sent.</p>" +
      "<p>You can close the window now.</p>",
    saving: "<p>The experiment is over. Thank you very much!</p><p>Your data are being saved, please wait and do not close the window …</p>",
    savedOk: "<h2>Thank you for taking part!</h2><p>Your data have been transferred.</p>" +
      "<p>Please also download the data file as a backup and keep it until your participation has been credited:</p>",
    savedFail: (err, mail) => `<h2>Thank you for taking part!</h2><p>Unfortunately the data could not be saved automatically (${err}).</p>` +
      `<p>Please download the file and send it by e-mail to: ${mail}</p>`,
    download: "Download file", toSona: "Continue to SONA (credit)", closeWindow: "You can then close the window.",
    wrong: "Wrong", slow: "Too slow",
  },
}[LANG];

let pxPerDeg = null;            // from the virtual chinrest
let design = null;
let SUBJ = null, SUBJ_SOURCE = "";

// Trial list: URL subj=, else DataPipe condition assignment (balanced over participants), else random
async function assignSubject() {
  const s = parseInt(P.get("subj") || "", 10);
  if (s > 0) { SUBJ = s; SUBJ_SOURCE = "url"; return; }
  if (DEMO) { SUBJ = 1 + Math.floor(Math.random() * ONLINE.nLists); SUBJ_SOURCE = "demo"; return; }
  try {
    const r = await fetch("https://pipe.jspsych.org/api/condition/", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ experimentID: ONLINE.datapipeId }) });
    const j = await r.json();
    if (r.ok && typeof j.condition === "number") {
      SUBJ = (j.condition % ONLINE.nLists) + 1; SUBJ_SOURCE = "datapipe"; return;
    }
    SUBJ_SOURCE = "random (datapipe error: " + (j.error || r.status) + ")";
  } catch (e) { SUBJ_SOURCE = "random (datapipe unreachable)"; }
  SUBJ = 1 + Math.floor(Math.random() * ONLINE.nLists);
}

const pad = (n) => String(n).padStart(3, "0");
const stamp = () => {
  const d = new Date(), z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
};
const START_STAMP = stamp();
const fileBase = () => `${IS_TEST ? "TEST_" : ""}ColDist_S${pad(SUBJ)}${FROM_SONA ? "_" + SONA_ID : ""}_${START_STAMP}`;

// ------------------------------------------------------------------ saving (DataPipe -> Google Drive)

// base64 = true: DataPipe's /api/base64/ route. Its uploads do not count toward the experiment's
// session limit (and are not validated), so the part files use it; the final file goes through
// /api/data/ and is the one counted submission per participant.
function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function uploadToDataPipe(text, name, base64 = false) {
  let lastError = "";
  const url = base64 ? "https://pipe.jspsych.org/api/base64/" : "https://pipe.jspsych.org/api/data/";
  const payload = base64 ? toBase64(text) : text;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch(url, { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ experimentID: ONLINE.datapipeId, filename: name, data: payload }) });
      if (r.status === 201 || r.status === 202) return { ok: true };
      let j = {};
      try { j = await r.json(); } catch (e) { /* no JSON body */ }
      if (j.error === "FILE_EXISTS") return { ok: true };
      lastError = j.error || ("HTTP " + r.status);
      if (["DATA_COLLECTION_NOT_ACTIVE", "SESSION_LIMIT_REACHED", "INVALID_DATA",
        "MISSING_PARAMETER", "INVALID_EXPERIMENT_ID"].includes(j.error)) break;   // a retry cannot fix these
    } catch (e) { lastError = String(e); }
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  return { ok: false, error: lastError };
}

// Part file at a break: the trials since the previous part (runs in the background, base64 route)
let lastSavedIndex = -1, partNo = 0;
function savePart() {
  if (!ONLINE.datapipeId || DEMO) return;
  const part = jsPsych.data.get().filterCustom((t) => t.trial_index > lastSavedIndex);
  if (!part.count()) return;
  lastSavedIndex = part.last(1).values()[0].trial_index;
  partNo += 1;
  const name = `${fileBase()}_part${String(partNo).padStart(2, "0")}.json`;
  uploadToDataPipe(part.json(), name, true).then((r) => { if (!r.ok) console.warn("part upload failed", name, r.error); });
}

let warnOnLeave = true;
window.addEventListener("beforeunload", (e) => { if (warnOnLeave && !IS_TEST) { e.preventDefault(); e.returnValue = ""; } });

// End: full file to DataPipe, backup download link, SONA credit link
class SavePlugin {
  constructor(jsPsych) { this.jsPsych = jsPsych; }
  async trial(el) {
    if (DEMO) {                                  // nothing is saved in the demo
      warnOnLeave = false;
      el.innerHTML = `<div class="msg">${TXT.demoEnd}</div>`;
      await new Promise(() => {});
    }
    el.innerHTML = `<div class="msg">${TXT.saving}</div>`;
    const text = this.jsPsych.data.get().json();
    const name = `${fileBase()}_full.json`;
    const res = ONLINE.datapipeId ? await uploadToDataPipe(text, name) : { ok: false, error: "no DataPipe id" };
    warnOnLeave = false;
    const link = `<a class="jspsych-btn" download="${name}" href="${URL.createObjectURL(new Blob([text], { type: "application/json" }))}">${TXT.download}</a>`;
    const credit = FROM_SONA && ONLINE.sonaCompletionUrl ? ONLINE.sonaCompletionUrl + encodeURIComponent(SONA_ID) : null;
    const creditHtml = credit ? `<p><a class="jspsych-btn" href="${credit}">${TXT.toSona}</a></p>` : `<p>${TXT.closeWindow}</p>`;
    el.innerHTML = `<div class="msg">` + (res.ok
      ? `${TXT.savedOk}<p>${link}</p>${creditHtml}`
      : `${TXT.savedFail(res.error, ONLINE.contact || (LANG === "de" ? "die Versuchsleitung" : "the experimenter"))}<p>${link}</p>${creditHtml}`) + `</div>`;
    await new Promise(() => {});                 // final page stays
  }
}
SavePlugin.info = { name: "cd-save", version: "1.0.0", parameters: {}, data: {} };

const jsPsych = initJsPsych({
  extensions: TRACKER === "saccade" ? [{ type: jsPsychExtensionSaccade, params: { mode: SACCADE_MODE } }] : [],
  on_finish: () => {},
});

function message(html, extra = {}) {
  return Object.assign({ type: jsPsychHtmlKeyboardResponse, stimulus: `<div class="msg">${html}</div>`, choices: [" "] }, extra);
}

function validationErrorDeg() {
  const v = jsPsych.data.get().filter({ trial_type: "saccade-validate" }).last(1).values()[0];
  if (!v || v.median_error_px === null || v.median_error_px === undefined) return Infinity;
  return v.median_error_px / pxPerDeg;
}

// ------------------------------------------------------------------ setup trials

// Window size at the end of the chinrest (fullscreen): the guard asks to return to fullscreen if
// the window gets smaller than this
let refW = null, refH = null;

function chinrestLoop() {
  let cardPx = null;                          // card width from the previous attempt
  const chinrest = {
    type: jsPsychVirtualChinrest,
    blindspot_reps: 3,
    resize_units: "none",
    item_init_size: () => cardPx || 250,
    on_start: () => document.body.classList.add("light"),
    on_finish: (data) => {
      document.body.classList.remove("light");
      cardPx = data.item_width_px;
      pxPerDeg = data.px2deg;
      refW = window.innerWidth; refH = window.innerHeight;
      data.fits = displayFits() ? 1 : 0;
      data.subj = SUBJ;
    },
  };
  // Distance at which the display fits: px/deg grows with the distance
  const tooClose = {
    timeline: [{ type: jsPsychHtmlKeyboardResponse, choices: [" "], stimulus: () => {
      const c = jsPsych.data.get().filter({ trial_type: "virtual-chinrest" }).last(1).values()[0];
      const maxPxd = Math.min(window.innerWidth, window.innerHeight) / 2 / CFG.minHalfFieldDeg;
      const now = Math.round(c.view_dist_mm / 10), need = Math.floor(c.view_dist_mm / 10 * maxPxd / c.px2deg);
      return `<div class="msg">${TXT.tooClose(now, need)}</div>`;
    } }],
    conditional_function: () => !jsPsych.data.get().last(1).values()[0].fits,
  };
  let n = 0;
  return {
    timeline: [chinrest, tooClose],
    loop_function: () => !jsPsych.data.get().filter({ trial_type: "virtual-chinrest" }).last(1).values()[0].fits && ++n < 3,
  };
}

// No mouse cursor during calibration / validation (they only need looking; buttons keep it)
const hideCursor = {
  on_start: () => document.body.classList.add("nocursor"),
  on_finish: () => document.body.classList.remove("nocursor"),
};

function calibrationLoop(intro) {
  let n = 0;
  const pair = {
    timeline: [
      Object.assign({ type: jsPsychSaccadeCalibrate }, hideCursor),
      { ...hideCursor, type: jsPsychSaccadeValidate, show_validation_data: DEBUG,
        on_finish: (d) => { document.body.classList.remove("nocursor"); d.error_deg = validationErrorDeg(); d.px_per_deg = pxPerDeg; } },
    ],
    loop_function: () => validationErrorDeg() > CFG.validMaxDeg && ++n < CFG.maxCalibAttempts,
  };
  return { timeline: [message(intro), pair] };
}

function trackerSetup() {
  if (TRACKER !== "saccade") return [];
  const t = [
    { type: jsPsychSaccadePreview, on_finish: () => { if (DEBUG) jsPsych.extensions.saccade.showPredictions(); } },
    { type: jsPsychSaccadePerformance },
  ];
  if (TIMESYNC) t.push({ type: jsPsychSaccadeTimeSync, contrast: "reduced" });
  t.push(calibrationLoop(TXT.calib));
  return t;
}

// After a break: short validation; recalibrate only if it got worse than validMaxDeg
function recheck(always = false) {
  if (TRACKER !== "saccade" || !(CFG.recheckAfterBreak || always)) return [];
  return [
    { ...hideCursor, type: jsPsychSaccadeValidate,
      validation_points: [[50, 50], [20, 20], [80, 20], [20, 80], [80, 80]],
      show_validation_data: DEBUG,
      on_finish: (d) => { document.body.classList.remove("nocursor"); d.error_deg = validationErrorDeg(); d.px_per_deg = pxPerDeg; d.recheck = 1; } },
    { timeline: [calibrationLoop(TXT.recalib)], conditional_function: () => validationErrorDeg() > CFG.validMaxDeg },
  ];
}

// ------------------------------------------------------------------ fullscreen guard

const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const displayFits = () => pxPerDeg === null ||
  (window.innerHeight / 2 >= CFG.minHalfFieldDeg * pxPerDeg && window.innerWidth / 2 >= CFG.minHalfFieldDeg * pxPerDeg);
// Window smaller than in fullscreen at the chinrest (e.g. browser bars back). Not displayFits():
// if the display did not fit even in fullscreen, asking again would not help.
const windowShrunk = () => refH !== null && (window.innerHeight < refH - 2 || window.innerWidth < refW - 2);

function fullscreenTrial(html) {
  return { type: jsPsychFullscreen, fullscreen_mode: true, message: `<div class="msg">${html}</div>`,
    button_label: LANG === "de" ? "Weiter" : "Continue" };
}

// Before each trial: back to fullscreen if it was left (or the window got smaller)
function fullscreenGuard() {
  return { timeline: [fullscreenTrial(TXT.fullscreenLost)],
    conditional_function: () => !isFullscreen() || windowShrunk() };
}

// After a failed gaze check: camera image to sit as at the start, short validation,
// recalibration if it is worse than validMaxDeg
function gazeLostRecovery() {
  return [
    message(TXT.gazeLost),
    { type: jsPsychSaccadePreview },
    fullscreenGuard(),
    ...recheck(true),
  ];
}

// ------------------------------------------------------------------ search trials

function searchTrial(T, mode) {
  const t = {
    type: jsPsychCdSearch,
    trial_info: T,
    mode: mode,
    px_per_deg: () => pxPerDeg,
    colours: design.Colours.map((c) => c.rgb),
    grey: design.Grey,
    bg: CFG.bg,
    max_rt: mode === "search" ? CFG.maxRT : 60000,   // recognition: practically untimed
    text_wrong: TXT.wrong,
    text_slow: TXT.slow,
    gaze_check_deg: TRACKER === "saccade" ? CFG.gazeCheckDeg : 0,
    gaze_fail_abort: false,
    data: { subj: SUBJ, tracker: TRACKER },
  };
  if (TRACKER !== "saccade") return { timeline: [fullscreenGuard(), t] };

  // Webcam: a failed gaze check skips the display -> recovery -> the trial is repeated
  t.extensions = [{ type: jsPsychExtensionSaccade }];
  let fails = 0, failed = false;
  t.gaze_fail_abort = () => fails < CFG.maxGazeFails;
  t.on_finish = (d) => { failed = d.gaze_fail === 1; if (failed) fails++; d.gaze_fails_before = fails - (failed ? 1 : 0); };
  return {
    timeline: [fullscreenGuard(), t, { timeline: gazeLostRecovery(), conditional_function: () => failed }],
    loop_function: () => failed,
  };
}

function buildTimeline() {
  const D = design;
  const nL = D.Cfg.nBlocksLearn, nB = nL + D.Cfg.nBlocksDist;
  const tl = [];

  tl.push(fullscreenTrial(LANG === "de" ? "<p>Das Experiment läuft im Vollbild.</p>" : "<p>The experiment runs in full screen.</p>"));
  if (PXDEG > 0) pxPerDeg = PXDEG;
  else tl.push(chinrestLoop());
  tl.push(...trackerSetup());

  // Practice
  tl.push(message(TXT.welcome));
  const practice = QUICK ? D.Practice.slice(0, 4) : D.Practice;
  practice.forEach((T) => tl.push(searchTrial(T, "search")));
  tl.push(message(TXT.practiceEnd));

  // Learning and distractor phase
  let blocks = Array.from({ length: nB }, (_, i) => i + 1);
  let breakEvery = CFG.breakEvery;
  if (QUICK) { blocks = [1, 2, nL + 1, nL + 2]; breakEvery = 2; }
  for (const b of blocks) {
    if (b === 1) tl.push(message(TXT.learning));
    else if (b === nL + 1) { tl.push(message(TXT.transfer, { on_start: savePart })); tl.push(...recheck()); }
    else if ((b - 1) % breakEvery === 0) {
      tl.push(message(TXT.break(b - 1, nB), { on_start: savePart }));
      tl.push(...recheck());
    }
    let trials = D.Main.filter((T) => T.BlockOverall === b);
    if (QUICK) trials = trials.slice(0, 6);
    trials.forEach((T) => tl.push(searchTrial(T, "search")));
  }

  // Recognition
  tl.push(message(TXT.recog, { on_start: savePart }));
  (QUICK ? D.Recog.slice(0, 6) : D.Recog).forEach((T) => tl.push(searchTrial(T, "recog")));

  if (TRACKER === "saccade") tl.push({ type: jsPsychSaccadeCatchUp });
  tl.push({ timeline: [{ type: jsPsychFullscreen, fullscreen_mode: false, delay_after: 0 }],
    conditional_function: isFullscreen });
  tl.push({ type: SavePlugin });
  return tl;
}

function addSessionInfo() {
  jsPsych.data.addProperties({ subj: SUBJ, subj_source: SUBJ_SOURCE, sona_id: FROM_SONA ? SONA_ID : "",
    test_run: IS_TEST ? 1 : 0, lang: LANG, tracker: TRACKER, quick: QUICK ? 1 : 0, start: START_STAMP,
    user_agent: navigator.userAgent, screen_w: screen.width, screen_h: screen.height, dpr: window.devicePixelRatio });
}

function saveData() {                          // local copy (Shift+Esc in tests)
  jsPsych.data.get().localSave("json", `${fileBase()}.json`);
}

// Escape: save what exists so far (useful when testing)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && e.shiftKey) { if (!DEMO) saveData(); jsPsych.abortExperiment(DEMO ? "Demo stopped." : "Aborted (Shift+Esc), data saved."); }
});

// Camera permission first: the browser's permission prompt ends fullscreen, so ask before it
function askCamera() {
  return new Promise((resolve) => {
    // own layer on top (jsPsych's display container must stay in the page)
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;inset:0;z-index:1000;display:flex;align-items:center;" +
      "justify-content:center;text-align:center;background:rgb(10,10,10)";
    el.innerHTML = `<div class="msg">${TXT.camStart}<p><button id="cam-btn" class="jspsych-btn">${TXT.camButton}</button></p></div>`;
    document.body.appendChild(el);
    document.getElementById("cam-btn").addEventListener("click", async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true });
        s.getTracks().forEach((tr) => tr.stop());
        el.remove();
        resolve();
      } catch (e) {
        el.innerHTML = `<div class="msg">${TXT.camDenied}</div>`;
      }
    });
  });
}

(async () => {
  await assignSubject();
  addSessionInfo();
  const r = await fetch(`trials/S${pad(SUBJ)}.json`);
  if (!r.ok) {
    document.body.innerHTML = `<p style="color:#ddd">No trial list for participant ${SUBJ} (trials/S${pad(SUBJ)}.json). ` +
      `Run: python design.py --export-web ${SUBJ}</p>`;
    return;
  }
  design = await r.json();
  if (TRACKER === "saccade") await askCamera();
  jsPsych.run(buildTimeline());
})();
