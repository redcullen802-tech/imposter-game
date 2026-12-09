/* Tiny sound effects from the Web Audio API. No audio files. */
(function () {
  let ctx = null;

  function audio() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) ctx = new AudioCtx();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function tone(freq, when, duration, type, gain) {
    const context = audio();
    if (!context) return;
    const oscillator = context.createOscillator();
    const amp = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(freq, when);
    amp.gain.setValueAtTime(gain, when);
    amp.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    oscillator.connect(amp);
    amp.connect(context.destination);
    oscillator.start(when);
    oscillator.stop(when + duration + 0.02);
  }

  function play(notes) {
    try {
      const context = audio();
      if (!context) return;
      const start = context.currentTime;
      notes.forEach((note) => {
        tone(note[0], start + note[1], note[2], note[3] || "sine", note[4] || 0.05);
      });
    } catch (error) {
      /* Autoplay rules or a missing audio device should never break the game. */
    }
  }

  window.gameSounds = {
    unlock() {
      try {
        audio();
      } catch (error) {
        /* ignore */
      }
    },
    join() {
      play([
        [520, 0, 0.08, "sine", 0.05],
        [780, 0.08, 0.12, "sine", 0.05],
      ]);
    },
    start() {
      play([
        [523, 0, 0.1, "triangle", 0.05],
        [659, 0.08, 0.1, "triangle", 0.05],
        [784, 0.16, 0.16, "triangle", 0.05],
      ]);
    },
    yourTurn() {
      play([
        [660, 0, 0.09, "square", 0.03],
        [880, 0.1, 0.14, "square", 0.03],
      ]);
    },
    tick() {
      play([[880, 0, 0.05, "square", 0.03]]);
    },
    reveal() {
      play([
        [196, 0, 0.18, "sawtooth", 0.03],
        [155, 0.16, 0.22, "sawtooth", 0.03],
        [98, 0.36, 0.4, "triangle", 0.05],
      ]);
    },
    correct() {
      play([
        [523, 0, 0.1, "sine", 0.05],
        [659, 0.08, 0.1, "sine", 0.05],
        [784, 0.16, 0.1, "sine", 0.05],
        [1046, 0.24, 0.18, "sine", 0.05],
      ]);
    },
    wrong() {
      play([
        [220, 0, 0.14, "sawtooth", 0.04],
        [150, 0.12, 0.24, "sawtooth", 0.04],
      ]);
    },
    podium() {
      play([
        [523, 0, 0.12, "triangle", 0.05],
        [659, 0.1, 0.12, "triangle", 0.05],
        [784, 0.2, 0.12, "triangle", 0.05],
        [1046, 0.3, 0.2, "triangle", 0.05],
      ]);
    },
  };
})();
