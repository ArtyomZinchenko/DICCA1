/* jsPsych 8 plugin "cd-search": one search (or recognition) trial of the colour-distractor
 * contextual cueing study, drawn on a full-window canvas.
 *
 * Same displays as the PsychoPy version (stimuli.py): the T/L shapes come from the same pixel
 * masks, positions are the design positions in deg * px_per_deg, rounded to whole CSS pixels,
 * relative to the window centre (floor(W/2), floor(H/2)).
 *
 * Sequence: fixation (optional webcam gaze check) -> jitter -> display until response
 * (arrow keys; J/N in recognition) or max_rt -> feedback.
 * With gaze_fail_abort, a failed gaze check ends the trial before the display (gaze_fail = 1,
 * no display shown); experiment.js then re-checks the tracker and repeats the trial.
 * fullscreen / n_offscreen / target_offscreen record whether the display was fully visible.
 * Times are on the performance.now() clock, the clock of SaccadeJS (saccade_timing.trial_start),
 * so onset_abs - saccade_timing.trial_start = display onset in the trial's gaze samples.
 * items_px = item centres in CSS pixels of the browser window (same coordinates as saccade_data).
 */
var jsPsychCdSearch = (function (jspsych) {
  "use strict";

  const PT = jspsych.ParameterType;
  const info = {
    name: "cd-search",
    version: "1.0.0",
    parameters: {
      trial_info: { type: PT.OBJECT, default: undefined },   // one trial of the design JSON
      mode: { type: PT.STRING, default: "search" },          // "search" | "recog"
      px_per_deg: { type: PT.FLOAT, default: 40 },
      colours: { type: PT.OBJECT, default: [] },             // [[r,g,b], ...]
      grey: { type: PT.OBJECT, default: [137, 137, 137] },
      bg: { type: PT.OBJECT, default: [10, 10, 10] },
      text_col: { type: PT.OBJECT, default: [160, 160, 160] },
      item_deg: { type: PT.FLOAT, default: 18 / 41.5 },      // as in the lab: 18 px at 41.5 px/deg
      fix_deg: { type: PT.FLOAT, default: 24 / 41.5 },
      fix_inner_deg: { type: PT.FLOAT, default: 8 / 41.5 },
      max_rt: { type: PT.INT, default: 5000 },              // ms
      iti: { type: PT.INT, default: 750 },
      error_iti: { type: PT.INT, default: 1500 },
      recog_iti: { type: PT.INT, default: 1000 },
      text_wrong: { type: PT.STRING, default: "Falsch" },
      text_slow: { type: PT.STRING, default: "Zu langsam" },
      gaze_check_deg: { type: PT.FLOAT, default: 0 },        // 0 = off; webcam gaze within this of the centre
      gaze_check_hold: { type: PT.INT, default: 200 },       // ms
      gaze_check_timeout: { type: PT.INT, default: 3000 },   // ms
      gaze_fail_abort: { type: PT.BOOL, default: false },    // failed check: end the trial without display
                                                              // (false: the trial goes on anyway)
    },
    data: {
      rt: { type: PT.FLOAT },
      resp_key: { type: PT.INT },
      error: { type: PT.INT },
      timeout: { type: PT.INT },
      onset_abs: { type: PT.FLOAT },
      items_px: { type: PT.OBJECT },
    },
  };

  // ---------------------------------------------------------------- shapes (as stimuli.py)
  function masks(n, w) {
    const T = [], L = [];
    for (let i = 0; i < n; i++) { T.push(new Array(n).fill(false)); L.push(new Array(n).fill(false)); }
    const m0 = Math.floor((n - w) / 2);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (c >= n - w || (r >= m0 && r < m0 + w)) T[r][c] = true;
      if (c < w || r >= n - w) L[r][c] = true;
    }
    const fliplr = (M) => M.map((row) => row.slice().reverse());
    // numpy rot90 (counter-clockwise): R[i][j] = M[j][n-1-i]
    const rot90 = (M) => M.map((_, i) => M.map((__, j) => M[j][n - 1 - i]));
    const Ls = [L];
    for (let k = 1; k < 4; k++) Ls.push(rot90(Ls[k - 1]));
    return { T: [T, fliplr(T)], L: Ls };
  }

  function sprite(mask, rgb) {
    const n = mask.length;
    const c = document.createElement("canvas");
    c.width = n; c.height = n;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(n, n);
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) {
      const o = 4 * (r * n + k);
      if (mask[r][k]) { img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2]; img.data[o + 3] = 255; }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  const rgbStr = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const mround = (x) => Math.sign(x) * Math.floor(Math.abs(x) + 0.5);   // MATLAB / Python mround

  class CdSearchPlugin {
    constructor(jsPsych) { this.jsPsych = jsPsych; }

    trial(display_element, trial) {
      const T = trial.trial_info;
      const pxd = trial.px_per_deg;
      const W = window.innerWidth, H = window.innerHeight;
      const dpr = window.devicePixelRatio || 1;
      const cx = Math.floor(W / 2), cy = Math.floor(H / 2);

      display_element.innerHTML =
        `<canvas id="cd-canvas" style="position:fixed;left:0;top:0;width:${W}px;height:${H}px;` +
        `cursor:none;background:${rgbStr(trial.bg)}"></canvas>`;
      const canvas = display_element.querySelector("#cd-canvas");
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;

      // Item size in CSS px; n - w must be even (T bar centred), as in the lab (18 / 4)
      let n = Math.max(7, Math.round(trial.item_deg * pxd));
      const w = Math.max(2, Math.round(n * 4 / 18));
      if ((n - w) % 2) n += 1;
      const M = masks(n, w);
      const h = Math.floor(n / 2);
      const colourOn = trial.mode === "search" && T.DistColour > 0;

      const items = T.Items.map((row, i) => {
        const role = row[4], rot = row[5];
        const isDist = colourOn && i + 1 === T.DistIndex;
        const col = isDist ? trial.colours[T.DistColour - 1] : trial.grey;
        const mask = role === 1 ? M.T[T.TargetRot - 1] : M.L[rot - 1];
        return { x: cx + mround(row[2] * pxd), y: cy - mround(row[3] * pxd), role, isDist, img: sprite(mask, col) };
      });

      const clear = () => { ctx.fillStyle = rgbStr(trial.bg); ctx.fillRect(0, 0, W, H); };
      const drawFix = () => {
        const R = Math.max(4, trial.fix_deg * pxd / 2), r = Math.max(1.5, trial.fix_inner_deg * pxd / 2);
        ctx.fillStyle = rgbStr(trial.grey);
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = rgbStr(trial.bg);
        ctx.fillRect(cx - R - 1, cy - r, 2 * R + 2, 2 * r);
        ctx.fillRect(cx - r, cy - R - 1, 2 * r, 2 * R + 2);
        ctx.fillStyle = rgbStr(trial.grey);
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.fill();
      };
      const drawSearch = () => {
        clear();                      // no fixation cross during the display
        for (const it of items) ctx.drawImage(it.img, it.x - h, it.y - h);
      };
      const drawText = (txt) => {
        clear();
        ctx.fillStyle = rgbStr(trial.text_col);
        ctx.font = "24px Arial, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(txt, cx, cy);
      };

      const data = Object.assign({}, T);
      delete data.Items;
      data.mode = trial.mode;
      data.px_per_deg = pxd;
      data.viewport_w = W; data.viewport_h = H; data.centre_x = cx; data.centre_y = cy;
      data.dpr = dpr; data.item_px = n;
      data.items_px = items.map((it) => [it.x, it.y, it.role, it.isDist ? 1 : 0]);
      data.fullscreen = document.fullscreenElement || document.webkitFullscreenElement ? 1 : 0;
      const off = items.filter((it) => it.x - h < 0 || it.y - h < 0 || it.x + h > W || it.y + h > H);
      data.n_offscreen = off.length;
      data.target_offscreen = off.some((it) => it.role === 1) ? 1 : 0;

      const ext = this.jsPsych.extensions && this.jsPsych.extensions.saccade;
      const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const frame = () => new Promise((res) => requestAnimationFrame(res));

      // Not returned: with a returned promise jsPsych would not call on_load, and the SaccadeJS
      // extension starts recording (and sets saccade_timing.trial_start) in on_load.
      (async () => {
        clear(); drawFix();
        data.fix_abs = performance.now();

        // Webcam gaze check: gaze near the centre for gaze_check_hold ms (or timeout)
        data.gaze_check_ok = null; data.gaze_check_ms = null;
        if (trial.gaze_check_deg > 0 && ext && ext.getCurrentPrediction) {
          const t0 = performance.now(), rad = trial.gaze_check_deg * pxd;
          let inSince = null;
          data.gaze_check_ok = 0;
          while (performance.now() - t0 < trial.gaze_check_timeout) {
            await frame();
            const g = ext.getCurrentPrediction();
            if (g && Number.isFinite(g.x) && Math.hypot(g.x - cx, g.y - cy) <= rad) {
              if (inSince === null) inSince = performance.now();
              if (performance.now() - inSince >= trial.gaze_check_hold) { data.gaze_check_ok = 1; break; }
            } else inSince = null;
          }
          data.gaze_check_ms = Math.round(performance.now() - t0);
        }
        data.gaze_fail = data.gaze_check_ok === 0 && trial.gaze_fail_abort ? 1 : 0;
        if (data.gaze_fail) {                                 // no display: experiment.js repeats the trial
          clear();
          display_element.innerHTML = "";
          this.jsPsych.finishTrial(data);
          return;
        }

        await sleep(T.Jitter * 1000);
        // Draw in one frame; the display appears with the next frame (its rAF time = onset)
        await frame();
        drawSearch();
        const keys = trial.mode === "search" ? ["ArrowLeft", "ArrowRight"] : ["j", "n", "J", "N"];
        let resp = null;
        const onKey = (e) => {
          if (keys.includes(e.key)) { e.preventDefault(); if (!resp) resp = { key: e.key.toLowerCase(), t: e.timeStamp }; }
        };
        document.addEventListener("keydown", onKey);
        const onset = await frame();
        data.onset_abs = onset;

        while (!resp && performance.now() - onset < trial.max_rt) await frame();
        document.removeEventListener("keydown", onKey);
        clear(); drawFix();
        data.offset_abs = await frame();

        if (resp && resp.t < onset) resp.t = onset;          // pressed during the onset frame
        data.rt = resp ? Math.round(resp.t - onset) : null;
        data.response_abs = resp ? resp.t : null;
        data.timeout = resp ? 0 : 1;

        if (trial.mode === "search") {
          const correct = T.TargetRot === 1 ? "arrowright" : "arrowleft";
          data.resp_key = resp ? (resp.key === "arrowleft" ? 1 : 2) : 0;
          data.error = resp && resp.key === correct ? 0 : 1;
          if (data.error) { drawText(resp ? trial.text_wrong : trial.text_slow); await sleep(trial.error_iti); }
          else await sleep(trial.iti);
        } else {
          data.ans = resp ? (resp.key === "j" ? 1 : 0) : null;
          const old = T.Context === 0;
          data.sdt = data.ans === null ? null : old ? (data.ans ? 1 : 2) : (data.ans ? 3 : 4);
          data.correct = data.sdt === 1 || data.sdt === 4 ? 1 : 0;
          clear();
          await sleep(trial.recog_iti);
        }
        display_element.innerHTML = "";
        this.jsPsych.finishTrial(data);
      })();
    }
  }
  CdSearchPlugin.info = info;
  return CdSearchPlugin;
})(jsPsychModule);
