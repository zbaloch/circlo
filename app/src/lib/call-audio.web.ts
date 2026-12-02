/**
 * A call's sounds in the web app: a ringtone and a ringing tone made in the browser (Web Audio; no sound files). The
 * browser may keep them silent until the page has been clicked once; the incoming-call panel shows either way. There's
 * no earpiece to choose on a computer.
 */
let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function context(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null;
  ctx ??= new AudioContext();
  return ctx;
}

/** Two tones together for `ms`, softly. */
function beep(freqs: number[], ms: number) {
  const c = context();
  if (!c) return;
  void c.resume().catch(() => undefined);
  const gain = c.createGain();
  gain.gain.value = 0.08;
  gain.connect(c.destination);
  for (const f of freqs) {
    const osc = c.createOscillator();
    osc.frequency.value = f;
    osc.connect(gain);
    osc.start();
    osc.stop(c.currentTime + ms / 1000);
  }
}

function repeat(play: () => void, every: number) {
  stop();
  play();
  timer = setInterval(play, every);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

export const callAudio = {
  ring(): void {
    repeat(() => {
      beep([660, 880], 400);
      setTimeout(() => beep([660, 880], 400), 600);
    }, 3000);
  },
  stopRinging(): void {
    stop();
  },
  begin(_video: boolean, ringback: boolean, _onPhone = false): void {
    if (ringback) repeat(() => beep([440, 480], 1500), 4500);
  },
  connected(): void {
    stop();
  },
  speaker(_on: boolean): void {},
  end(_onPhone = false): void {
    stop();
  },
  hasSpeakerChoice: false,
};
