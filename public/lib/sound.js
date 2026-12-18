// Kashi — le liseré bat au son : on écoute le micro (Web Audio), on repère les temps forts
// (coups de grosse caisse : énergie des basses bien au-dessus de sa moyenne récente) et le niveau.
// Tout reste dans le navigateur : rien n'est enregistré ni envoyé.
// (Spotify ne donne pas accès au son qu'il joue : le micro est la seule oreille possible.)

export function createSoundMeter({ onBeat, onLevel } = {}) {
  let ctx = null;
  let stream = null;
  let analyser = null;
  let data = null;
  let raf = 0;
  let running = false;
  let avg = 0;
  let lastBeat = 0;
  let level = 0;

  const resume = () => ctx?.state === 'suspended' && ctx.resume().catch(() => {});

  function loop() {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (!analyser || ctx.state !== 'running') return;
    analyser.getByteFrequencyData(data);
    // basses : ~45–190 Hz (cases 1 à 4 avec 1024 points à 48 kHz)
    const hz = ctx.sampleRate / analyser.fftSize;
    const lo = Math.max(1, Math.round(45 / hz));
    const hi = Math.max(lo + 1, Math.round(190 / hz));
    let bass = 0;
    for (let i = lo; i <= hi; i++) bass += data[i];
    bass /= (hi - lo + 1) * 255;
    let all = 0;
    const top = Math.min(data.length, Math.round(4000 / hz));
    for (let i = 1; i < top; i++) all += data[i];
    all /= (top - 1) * 255;
    avg = avg * 0.94 + bass * 0.06;
    level = level * 0.8 + all * 0.2;
    onLevel?.(Math.min(1, level * 2.2));
    const now = performance.now();
    if (bass > 0.16 && bass > avg * 1.3 && now - lastBeat > 240) {
      lastBeat = now;
      onBeat?.(Math.min(1, (bass - avg) * 4));
    }
  }

  /** Demande le micro (une fenêtre d'autorisation s'ouvre la première fois). */
  async function start() {
    if (running) return true;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Ce navigateur ne donne pas accès au micro.');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') throw new Error('Micro refusé : le liseré reprend le rythme des paroles.');
      if (e?.name === 'NotFoundError') throw new Error('Aucun micro trouvé : le liseré reprend le rythme des paroles.');
      throw new Error(`Micro indisponible (${e?.message || e}).`);
    }
    ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.25;
    src.connect(analyser); // rien n'est envoyé vers les haut-parleurs
    data = new Uint8Array(analyser.frequencyBinCount);
    running = true;
    // sans geste de l'utilisateur, le navigateur garde l'analyse en pause : elle repart au premier clic
    resume();
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, resume, { passive: true });
    loop();
    return true;
  }

  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close().catch(() => {});
    ctx = stream = analyser = null;
    onLevel?.(null);
  }

  return {
    start,
    stop,
    get running() {
      return running;
    },
  };
}
