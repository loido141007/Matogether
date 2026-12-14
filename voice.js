/* ===== MATOGETHER VIETNAMESE VOICE ENGINE (WEB AUDIO API) ===== */
(function (global) {
  "use strict";

  const AudioCtx = global.AudioContext || global.webkitAudioContext;
  const buffers = new Map();
  const pending = new Map();

  let ctx = null;
  let activeSources = [];
  let playToken = 0;
  let unlocked = false;

  function ensureContext() {
    if (!ctx && AudioCtx) {
      try {
        ctx = new AudioCtx();
      } catch (e) {
        console.warn("[VOICE] AudioContext init failed:", e);
        return null;
      }
    }
    return ctx;
  }

  function isEnabled() {
    try {
      return global.localStorage.getItem("mtg_voice") !== "0";
    } catch (e) {
      return true;
    }
  }

  function unlock() {
    const c = ensureContext();
    if (!c) return;
    try {
      if (c.state === "suspended") {
        const p = c.resume();
        if (p && typeof p.catch === "function") p.catch(function () {});
      }
      if (!unlocked) {
        unlocked = true;
        // 1-sample silent buffer unlocks Web Audio output on iOS Safari
        const silent = c.createBuffer(1, 1, 22050);
        const src = c.createBufferSource();
        src.buffer = silent;
        src.connect(c.destination);
        src.start(0);
      }
    } catch (e) {
      console.warn("[VOICE] unlock failed:", e);
    }
  }

  // Auto-unlock on the very first user gesture (required by iOS Safari)
  function bindAutoUnlock() {
    const events = ["pointerdown", "touchstart", "click"];
    function onFirstGesture() {
      unlock();
      events.forEach(function (ev) {
        global.removeEventListener(ev, onFirstGesture, true);
      });
    }
    events.forEach(function (ev) {
      global.addEventListener(ev, onFirstGesture, { capture: true, passive: true });
    });
  }
  bindAutoUnlock();

  function decodeAudio(c, arrayBuf) {
    return new Promise(function (resolve, reject) {
      try {
        // Support both Promise-based and legacy callback-based decodeAudioData (older Safari)
        const res = c.decodeAudioData(
          arrayBuf,
          function (decoded) { resolve(decoded); },
          function (err) { reject(err || new Error("decodeAudioData failed")); }
        );
        if (res && typeof res.then === "function") {
          res.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function loadBuffer(key) {
    const k = String(key);
    if (buffers.has(k)) return Promise.resolve(buffers.get(k));
    if (pending.has(k)) return pending.get(k);

    const c = ensureContext();
    if (!c) return Promise.resolve(null);

    const url = "audio/" + encodeURIComponent(k) + ".mp3";
    const job = global.fetch(url)
      .then(function (resp) {
        if (!resp.ok) throw new Error("HTTP " + resp.status + " for " + url);
        return resp.arrayBuffer();
      })
      .then(function (arr) {
        return decodeAudio(c, arr);
      })
      .then(function (buf) {
        buffers.set(k, buf);
        pending.delete(k);
        return buf;
      })
      .catch(function (err) {
        pending.delete(k);
        console.warn("[VOICE] Failed to load '" + k + "':", err && err.message ? err.message : err);
        return null;
      });

    pending.set(k, job);
    return job;
  }

  function preload(keys) {
    if (!Array.isArray(keys) || !keys.length) return Promise.resolve();
    ensureContext();
    return Promise.all(keys.map(function (k) { return loadBuffer(k); })).then(function () {});
  }

  function notifyDuck(active) {
    try {
      if (global.BGM && typeof global.BGM.setDuck === "function") {
        global.BGM.setDuck(!!active);
      }
    } catch (e) {}
  }

  function stopSourcesOnly() {
    playToken++;
    if (activeSources.length) {
      const list = activeSources;
      activeSources = [];
      for (let i = 0; i < list.length; i++) {
        try {
          list[i].onended = null;
          list[i].stop(0);
        } catch (e) {}
        try {
          list[i].disconnect();
        } catch (e) {}
      }
    }
  }

  function stop() {
    stopSourcesOnly();
    notifyDuck(false);
  }

  function play(keys, gapMs) {
    const gap = typeof gapMs === "number" && gapMs >= 0 ? gapMs : 70;
    if (!isEnabled()) {
      stop();
      return Promise.resolve();
    }

    const list = (Array.isArray(keys) ? keys : [keys])
      .filter(function (k) { return k !== null && k !== undefined && k !== ""; })
      .map(String);
    if (!list.length) return Promise.resolve();

    stopSourcesOnly();
    const token = playToken;
    const c = ensureContext();
    if (!c) {
      notifyDuck(false);
      return Promise.resolve();
    }

    if (c.state === "suspended") {
      try {
        const rp = c.resume();
        if (rp && typeof rp.catch === "function") rp.catch(function () {});
      } catch (e) {}
    }

    // Fetch/decode all requested clips in parallel (cache hits resolve immediately)
    return Promise.all(list.map(loadBuffer)).then(function (loaded) {
      if (token !== playToken || !isEnabled()) {
        if (token === playToken) notifyDuck(false);
        return;
      }

      const valid = loaded.filter(Boolean);
      if (!valid.length) {
        notifyDuck(false);
        return;
      }

      notifyDuck(true);

      // Schedule sequentially on Web Audio hardware clock for gapless, iOS-safe chaining
      let startAt = c.currentTime + 0.01;
      const gapSec = gap / 1000;
      const scheduled = [];

      for (let i = 0; i < valid.length; i++) {
        const buf = valid[i];
        try {
          const src = c.createBufferSource();
          src.buffer = buf;
          src.connect(c.destination);
          src.start(startAt);
          scheduled.push(src);
          activeSources.push(src);
          src.onended = function () {
            const idx = activeSources.indexOf(src);
            if (idx !== -1) activeSources.splice(idx, 1);
            try { src.disconnect(); } catch (e) {}
          };
          startAt += buf.duration + gapSec;
        } catch (e) {
          console.warn("[VOICE] Playback schedule error:", e);
        }
      }

      if (!scheduled.length) {
        notifyDuck(false);
        return;
      }
      const last = scheduled[scheduled.length - 1];
      return new Promise(function (resolve) {
        const prevEnded = last.onended;
        last.onended = function () {
          if (typeof prevEnded === "function") prevEnded();
          if (token === playToken && !activeSources.length) {
            notifyDuck(false);
          }
          resolve();
        };
      });
    });
  }

  function playNum(n) {
    const idx = Number(n);
    if (!Number.isInteger(idx) || idx < 0 || idx > 10) return Promise.resolve();
    return play(String(idx));
  }

  global.VOICE = {
    isEnabled: isEnabled,
    unlock: unlock,
    preload: preload,
    stop: stop,
    play: play,
    playNum: playNum,
    _cacheSize: function () { return buffers.size; }
  };
})(window);
