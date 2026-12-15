function createAudio({ finished, extracting, ready }) {
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const musicBus = audioCtx.createGain();
  musicBus.gain.value = 0.29;
  musicBus.connect(audioCtx.destination);
  const effectsBus = audioCtx.createGain();
  effectsBus.gain.value = 0.76;
  effectsBus.connect(audioCtx.destination);
  const loopLength = 60;
  const activeAudioSources = new Set();
  const gameplayMusicSources = new Set();

  function trackAudioSource(source, sources = activeAudioSources) {
    sources.add(source);
    source.addEventListener(
      'ended',
      () => {
        sources.delete(source);
        source.disconnect();
      },
      { once: true },
    );
  }

  function playSynthTone(type, start, duration, pitch, endPitch, level, attack = 0.014, forMusic = false) {
    const oscillator = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(pitch, start);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, start + duration);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(level, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(forMusic ? musicBus : effectsBus);
    oscillator.start(start);
    oscillator.stop(start + duration);
    trackAudioSource(oscillator, forMusic ? gameplayMusicSources : activeAudioSources);
  }
  let musicTimeout = null;

  function startCyberpunkMusic() {
    const extractionBeatDuration = 60 / 150;
    const extractionChords = [
      [110, 130.81, 164.81],
      [87.31, 110, 130.81],
      [130.81, 164.81, 196],
      [98, 123.47, 146.83],
    ];
    const extractionArp = [0, 2, 1, 2, 0, 1, 2, 1];
    let extractionNoise;

    function scheduleExtractionNoise(time, length, volume) {
      if (!extractionNoise) {
        extractionNoise = audioCtx.createBuffer(
          1,
          Math.ceil(audioCtx.sampleRate * 0.14),
          audioCtx.sampleRate,
        );
        const samples = extractionNoise.getChannelData(0);
        for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
      }
      const source = audioCtx.createBufferSource();
      const gain = audioCtx.createGain();
      source.buffer = extractionNoise;
      gain.gain.setValueAtTime(volume, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + length);
      source.connect(gain).connect(musicBus);
      source.start(time);
      source.stop(time + length);
      trackAudioSource(source, gameplayMusicSources);
    }

    function scheduleExtractionBeat(time, beat) {
      const chord = extractionChords[Math.floor(beat / 4) % extractionChords.length];
      const subdivision = extractionBeatDuration / 4;
      playSynthTone('sine', time, 0.18, 140, 43, 0.72, 0.004, true);
      if (beat % 2 === 1) scheduleExtractionNoise(time, 0.13, 0.25);

      for (let index = 0; index < 4; index++) {
        const noteTime = time + index * subdivision;
        const pitch = chord[extractionArp[(beat % 2) * 4 + index]] * (index === 3 ? 8 : 4);
        playSynthTone('square', noteTime, 0.086, pitch, pitch, 0.12, 0.008, true);
        if (index > 0) {
          playSynthTone('sawtooth', noteTime, 0.092, chord[0], chord[0] / 2, 0.31, 0.006, true);
          scheduleExtractionNoise(noteTime, index === 2 ? 0.07 : 0.035, index === 2 ? 0.16 : 0.09);
        }
      }
    }

    function scheduleBass(startTime, second) {
      const bassPattern = [60, 62, 64, 65, 67, 69, 71, 72];
      for (let i = second; i < second + 1; i += 0.25) {
        let noteTime = startTime + i;
        let freq = bassPattern[Math.floor(i / 2) % bassPattern.length] * 2;
        const osc = audioCtx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, noteTime);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0, noteTime);
        gainNode.gain.linearRampToValueAtTime(0.9, noteTime + 0.01);
        gainNode.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.25);
        osc.connect(gainNode).connect(musicBus);
        osc.start(noteTime);
        osc.stop(noteTime + 0.3);
        trackAudioSource(osc, gameplayMusicSources);
      }
    }

    function scheduleLead(startTime, notes) {
      for (const { offset, frequency } of notes) {
        const eventTime = startTime + offset;
        const osc = audioCtx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(frequency, eventTime);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0, eventTime);
        gainNode.gain.linearRampToValueAtTime(0.6, eventTime + 0.005);
        gainNode.gain.exponentialRampToValueAtTime(0.001, eventTime + 0.2);
        osc.connect(gainNode).connect(musicBus);
        osc.start(eventTime);
        osc.stop(eventTime + 0.25);
        trackAudioSource(osc, gameplayMusicSources);
      }
    }

    function schedulePad(chordTime) {
      const chord = [110, 130.81, 164.81];
      chord.forEach((freq) => {
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * 2, chordTime);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0, chordTime);
        gainNode.gain.linearRampToValueAtTime(0.5, chordTime + 0.5);
        gainNode.gain.linearRampToValueAtTime(0.5, chordTime + 3);
        gainNode.gain.linearRampToValueAtTime(0.001, chordTime + 3.5);
        osc.connect(gainNode).connect(musicBus);
        osc.start(chordTime);
        osc.stop(chordTime + 4);
        trackAudioSource(osc, gameplayMusicSources);
      });
    }

    function schedulePercussion(startTime, second) {
      for (let i = second; i < second + 1; i += 0.5) {
        let kickTime = startTime + i;
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(100, kickTime);
        osc.frequency.exponentialRampToValueAtTime(50, kickTime + 0.05);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(1, kickTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, kickTime + 0.15);
        osc.connect(gainNode).connect(musicBus);
        osc.start(kickTime);
        osc.stop(kickTime + 0.2);
        trackAudioSource(osc, gameplayMusicSources);

        if (i % 1 === 0.5) {
          const noiseTime = startTime + i;
          const bufferSize = audioCtx.sampleRate * 0.05;
          const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
          const data = buffer.getChannelData(0);
          for (let j = 0; j < bufferSize; j++) data[j] = Math.random() * 2 - 1;
          const noiseSource = audioCtx.createBufferSource();
          noiseSource.buffer = buffer;
          const gainNode2 = audioCtx.createGain();
          gainNode2.gain.setValueAtTime(0.7, noiseTime);
          gainNode2.gain.exponentialRampToValueAtTime(0.001, noiseTime + 0.1);
          noiseSource.connect(gainNode2).connect(musicBus);
          noiseSource.start(noiseTime);
          noiseSource.stop(noiseTime + 0.15);
          trackAudioSource(noiseSource, gameplayMusicSources);
        }
      }
    }

    function scheduleChord(chordTime) {
      const chord = [220, 261.63, 329.63];
      chord.forEach((freq) => {
        const osc = audioCtx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, chordTime);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0, chordTime);
        gainNode.gain.linearRampToValueAtTime(0.7, chordTime + 0.01);
        gainNode.gain.exponentialRampToValueAtTime(0.001, chordTime + 0.4);
        osc.connect(gainNode).connect(musicBus);
        osc.start(chordTime);
        osc.stop(chordTime + 0.45);
        trackAudioSource(osc, gameplayMusicSources);
      });
    }

    function scheduleArpeggio(arpStart) {
      const arpeggioNotes = [330, 392, 440, 494];
      arpeggioNotes.forEach((freq, idx) => {
        let noteTime = arpStart + idx * 0.2;
        const osc = audioCtx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, noteTime);
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0, noteTime);
        gainNode.gain.linearRampToValueAtTime(0.5, noteTime + 0.01);
        gainNode.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.15);
        osc.connect(gainNode).connect(musicBus);
        osc.start(noteTime);
        osc.stop(noteTime + 0.18);
        trackAudioSource(osc, gameplayMusicSources);
      });
    }

    function scheduleHiHats(startTime, second) {
      for (let i = second; i < second + 1; i += 0.25) {
        let hatTime = startTime + i;
        const bufferSize = audioCtx.sampleRate * 0.03;
        const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let j = 0; j < bufferSize; j++) data[j] = Math.random() * 2 - 1;
        const noiseSource = audioCtx.createBufferSource();
        noiseSource.buffer = buffer;
        const gainNode = audioCtx.createGain();
        gainNode.gain.setValueAtTime(0.3, hatTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, hatTime + 0.05);
        noiseSource.connect(gainNode).connect(musicBus);
        noiseSource.start(hatTime);
        noiseSource.stop(hatTime + 0.06);
        trackAudioSource(noiseSource, gameplayMusicSources);
      }
    }

    let musicStartTime;
    let nextSecond = 0;
    let extractionStartTime;
    let nextExtractionBeat = 0;
    let leadCycle = -1;
    let leadNotes;

    function scheduleSecond(second) {
      const cycle = Math.floor(second / loopLength);
      const offset = second % loopLength;
      const cycleStart = musicStartTime + cycle * loopLength;

      if (cycle !== leadCycle) {
        leadCycle = cycle;
        leadNotes = Array.from({ length: loopLength }, () => []);
        for (let i = 0; i < 20; i++) {
          const noteOffset = Math.random() * loopLength;
          leadNotes[Math.floor(noteOffset)].push({
            offset: noteOffset,
            frequency: 400 + Math.random() * 300,
          });
        }
      }

      scheduleBass(cycleStart, offset);
      scheduleLead(cycleStart, leadNotes[offset]);
      schedulePercussion(cycleStart, offset);
      scheduleHiHats(cycleStart, offset);
      if (offset % 4 === 0) schedulePad(cycleStart + offset);
      if (offset % 8 === 0) scheduleChord(cycleStart + offset);
      if (offset % 10 === 0) scheduleArpeggio(cycleStart + offset);
    }

    function scheduleMusic() {
      if (finished()) return;
      const now = audioCtx.currentTime;
      if (extracting()) {
        if (extractionStartTime === undefined) {
          stopAudioSources(gameplayMusicSources);
          extractionStartTime = now + 0.04;
        }
        if (extractionStartTime + nextExtractionBeat * extractionBeatDuration < now - 0.1) {
          nextExtractionBeat = Math.ceil((now - extractionStartTime) / extractionBeatDuration);
        }
        while (extractionStartTime + nextExtractionBeat * extractionBeatDuration <= now + 0.25) {
          const time = extractionStartTime + nextExtractionBeat * extractionBeatDuration;
          scheduleExtractionBeat(time, nextExtractionBeat++);
        }
      } else {
        // When a backgrounded tab wakes late, skip expired notes instead of playing a backlog.
        if (musicStartTime + nextSecond < now - 0.25) {
          nextSecond = Math.ceil(now - musicStartTime);
        }
        while (musicStartTime + nextSecond <= now + 0.25) {
          scheduleSecond(nextSecond);
          nextSecond++;
        }
      }
      musicTimeout = setTimeout(scheduleMusic, 100);
    }

    audioCtx
      .resume()
      .then(() => {
        if (finished()) return;
        musicStartTime = audioCtx.currentTime + 0.1;
        scheduleMusic();
      })
      .catch((error) => {
        musicStarted = false;
        console.warn('Failed to start music:', error);
      });
  }

  function stopAudioSources(sources) {
    for (const source of sources) {
      try {
        source.stop();
      } catch {
        /* Source has already ended. */
      }
    }
    sources.clear();
  }

  function stopCyberpunkMusic() {
    if (musicTimeout !== null) clearTimeout(musicTimeout);
    musicTimeout = null;
    stopAudioSources(gameplayMusicSources);
  }

  let musicStarted = false;
  function startMusicOnInteraction() {
    if (!ready() || musicStarted || finished()) return;
    musicStarted = true;
    startCyberpunkMusic();
  }
  function playLaserSound(enforcer = false) {
    if (audioCtx.state !== 'running') return;
    const time = audioCtx.currentTime;
    if (enforcer) {
      playSynthTone('square', time, 0.14, 196, 92.5, 0.17, 0.008);
    } else {
      playSynthTone('sawtooth', time, 0.17, 440, 146.83, 0.16, 0.007);
      playSynthTone('triangle', time + 0.012, 0.19, 659.25, 220, 0.11, 0.01);
    }
  }

  function playEnforcerSignal(active) {
    if (audioCtx.state !== 'running') return;
    const time = audioCtx.currentTime;
    if (active) {
      playSynthTone('triangle', time, 0.13, 220, 233.08, 0.13);
      playSynthTone('triangle', time + 0.11, 0.21, 293.66, 329.63, 0.15);
    } else {
      playSynthTone('sine', time, 0.32, 523.25, 440, 0.14);
      playSynthTone('triangle', time + 0.09, 0.33, 329.63, 220, 0.09);
    }
  }

  let impactNoise;
  function playExplosionSound() {
    if (audioCtx.state !== 'running') return;
    const time = audioCtx.currentTime;
    if (!impactNoise) {
      const length = Math.floor(audioCtx.sampleRate * 0.34);
      impactNoise = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
      const samples = impactNoise.getChannelData(0);
      let filtered = 0;
      for (let i = 0; i < length; i++) {
        filtered = filtered * 0.72 + (Math.random() * 2 - 1) * 0.28;
        samples[i] = filtered;
      }
    }
    const noise = audioCtx.createBufferSource();
    noise.buffer = impactNoise;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.28, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.33);
    noise.connect(gain).connect(effectsBus);
    noise.start(time);
    trackAudioSource(noise);
    playSynthTone('sine', time, 0.36, 73.42, 41.2, 0.38, 0.006);
    playSynthTone('triangle', time + 0.018, 0.16, 293.66, 110, 0.13);
  }

  async function playVictoryMusic() {
    if (audioCtx.state !== 'running') {
      try {
        await audioCtx.resume();
      } catch (error) {
        console.warn('Failed to play victory music:', error);
        return;
      }
    }
    const startTime = audioCtx.currentTime;

    const bassNotes = [55, 58, 62, 65];
    for (let i = 0; i < 4; i++) {
      const noteTime = startTime + i * 0.5;
      const osc = audioCtx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(bassNotes[i % bassNotes.length], noteTime);
      const gainNode = audioCtx.createGain();
      gainNode.gain.setValueAtTime(0.8, noteTime);
      gainNode.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.5);
      osc.connect(gainNode).connect(musicBus);
      osc.start(noteTime);
      osc.stop(noteTime + 0.5);
      trackAudioSource(osc);
    }

    const arpNotes = [330, 392, 440, 494];
    for (let i = 0; i < 16; i++) {
      const noteTime = startTime + i * 0.125;
      const osc = audioCtx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(arpNotes[i % arpNotes.length], noteTime);
      const gainNode = audioCtx.createGain();
      gainNode.gain.setValueAtTime(0.6, noteTime);
      gainNode.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.125);
      osc.connect(gainNode).connect(musicBus);
      osc.start(noteTime);
      osc.stop(noteTime + 0.125);
      trackAudioSource(osc);
    }

    const chord = [220, 261.63, 329.63];
    chord.forEach((freq) => {
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);
      const gainNode = audioCtx.createGain();
      gainNode.gain.setValueAtTime(0.5, startTime);
      gainNode.gain.linearRampToValueAtTime(0.5, startTime + 1);
      gainNode.gain.exponentialRampToValueAtTime(0.001, startTime + 2);
      osc.connect(gainNode).connect(musicBus);
      osc.start(startTime);
      osc.stop(startTime + 2);
      trackAudioSource(osc);
    });
  }

  function playSkimmerSweep() {
    if (audioCtx.state !== 'running') return;
    const start = audioCtx.currentTime;
    playSynthTone('sine', start, 0.46, 880, 659.25, 0.14, 0.045);
    playSynthTone('triangle', start + 0.055, 0.36, 1318.51, 880, 0.048, 0.035);
  }

  function playVaultFracture() {
    if (audioCtx.state !== 'running') return;
    const start = audioCtx.currentTime;
    playSynthTone('sine', start, 0.26, 110, 41.2, 0.25);
    [220, 329.63, 440, 523.25].forEach((pitch, index) =>
      playSynthTone('triangle', start + index * 0.041, 0.4, pitch * 1.015, pitch, 0.12),
    );
  }

  function playMoonWarning(duration) {
    if (audioCtx.state !== 'running') return;
    const start = audioCtx.currentTime;
    playSynthTone('square', start, 0.17, 110, 123.47, 0.25);
    playSynthTone('square', start + 0.19, 0.17, 146.83, 164.81, 0.25);
    playSynthTone('square', start + 0.38, duration - 0.38, 164.81, 220, 0.29, 0.035);
  }

  function playDeath() {
    audioCtx
      .resume()
      .then(() => {
        const noiseTime = audioCtx.currentTime;
        const bufferSize = audioCtx.sampleRate * 0.3;
        const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let j = 0; j < bufferSize; j++) {
          data[j] = (Math.random() * 2 - 1) * Math.exp(-j / (bufferSize * 0.5));
        }
        const noiseSource = audioCtx.createBufferSource();
        noiseSource.buffer = buffer;
        const noiseGain = audioCtx.createGain();
        noiseGain.gain.setValueAtTime(1.0, noiseTime);
        noiseGain.gain.exponentialRampToValueAtTime(0.001, noiseTime + 0.3);
        noiseSource.connect(noiseGain).connect(effectsBus);
        noiseSource.start(noiseTime);
        noiseSource.stop(noiseTime + 0.3);
        trackAudioSource(noiseSource);

        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(40, noiseTime);
        osc.frequency.exponentialRampToValueAtTime(20, noiseTime + 1);
        const oscGain = audioCtx.createGain();
        oscGain.gain.setValueAtTime(0.8, noiseTime);
        oscGain.gain.exponentialRampToValueAtTime(0.001, noiseTime + 1);
        osc.connect(oscGain).connect(effectsBus);
        osc.start(noiseTime);
        osc.stop(noiseTime + 1);
        trackAudioSource(osc);
      })
      .catch((err) => {
        console.error('Failed to resume audio context for death sound:', err);
      });
  }
  function playPickup() {
    if (audioCtx.state === 'running') {
      const time = audioCtx.currentTime;
      playSynthTone('triangle', time, 0.18, 440, 523.25, 0.15);
      playSynthTone('triangle', time + 0.075, 0.28, 659.25, 880, 0.17);
    }
  }
  function playDeparture() {
    if (audioCtx.state === 'running') {
      const time = audioCtx.currentTime;
      playSynthTone('sine', time, 0.26, 110, 55, 0.19, 0.009);
      playSynthTone('triangle', time, 0.3, 440, 1320, 0.14, 0.025);
    }
  }
  function stopAudio() {
    stopCyberpunkMusic();
    stopAudioSources(activeAudioSources);
  }
  return {
    playLaserSound,
    playEnforcerSignal,
    playExplosionSound,
    playVictoryMusic,
    playSkimmerSweep,
    playVaultFracture,
    playMoonWarning,
    playDeath,
    playPickup,
    playDeparture,
    startMusicOnInteraction,
    stopAudio,
  };
}

export { createAudio };
