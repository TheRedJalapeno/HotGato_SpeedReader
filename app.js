// app.js - the main HotGato reader page: reading, listening, text and settings.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const output = $('textOutput');
  const follow = $('follow');
  const textInput = $('textInput');
  const scrub = $('scrub');
  const reader = $('reader');
  const fontSelect = $('fontFamily');
  const synth = window.speechSynthesis;

  const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } }
  };

  // Slider ids double as the localStorage keys, so saved settings carry over.
  const sliders = {
    speedSelector: (v) => `${v} wpm`,
    fontSize: (v) => `${v} px`,
    chunkSize: (v) => `${v} ${v === 1 ? 'word' : 'words'}`,
    pauseSpeedSelector: (v) => `${v}\u00d7`
  };
  const setting = (id) => Number($(id).value);
  const wpm = () => setting('speedSelector');

  const SENTENCE_END = /[.!?]["'\u201d\u2019)\]]*$/;
  const SPECIAL = /\d|[.,!?'"`]|https?:\/\//; // these get the punctuation pause
  const FOLLOW_BLOCK = 1000;                  // words drawn at once in Follow view

  let words = [];        // [{ t: text, br: true at the end of a line }]
  let pos = 0;           // first word on screen
  let started = false;
  let playing = false;   // words are advancing
  let voice = false;     // read aloud while advancing
  let timer = null;
  let followStart = -1;  // first word currently drawn in Follow view
  let followSpans = [];

  // ---------------------------------------------------------------------------
  // Text
  // ---------------------------------------------------------------------------

  function tokenize(text) {
    const list = [];
    const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim());
    lines.forEach((line, n) => {
      const parts = line.split(/\s+/).filter(Boolean);
      // A line ends a paragraph if a blank line follows, it finishes a sentence, or it
      // is short (a heading). Otherwise it is just a wrapped line.
      const paragraph = !lines[n + 1] || SENTENCE_END.test(line) || line.length < 50;
      parts.forEach((t, i) => list.push({ t, br: paragraph && i === parts.length - 1 }));
    });
    return list;
  }

  const endsSentence = (i) => words[i].br || SENTENCE_END.test(words[i].t);

  // Index just past the chunk that starts at i. A chunk never crosses a sentence.
  function chunkEnd(i) {
    const end = Math.min(words.length, i + setting('chunkSize'));
    for (let k = i; k < end; k++) if (endsSentence(k)) return k + 1;
    return end;
  }

  const chunkText = (i) => words.slice(i, chunkEnd(i)).map((w) => w.t).join(' ');

  function loadWords() {
    words = tokenize(textInput.value);
    followStart = -1;
    reset();
  }

  function setText(text) {
    textInput.value = text;
    loadWords();
  }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------

  function drawWord() {
    output.textContent = '';
    if (!words.length) { output.textContent = 'Your text will appear here...'; return; }
    if (!started) { output.textContent = 'Press Read to begin'; return; }
    const bionic = fontSelect.value === 'Bionic';
    const line = document.createElement('div');
    words.slice(pos, chunkEnd(pos)).forEach((word, i) => {
      if (i) line.append(' ');
      if (bionic) {
        const bold = document.createElement('b');
        bold.textContent = word.t.slice(0, 2);
        line.append(bold, word.t.slice(2));
      } else {
        line.append(word.t);
      }
    });
    output.append(line);
  }

  function drawFollow() {
    if (follow.hidden) return;
    const block = Math.floor(pos / FOLLOW_BLOCK) * FOLLOW_BLOCK;
    if (block !== followStart) {
      followStart = block;
      followSpans = [];
      follow.textContent = '';
      let para = document.createElement('p');
      for (let i = block; i < Math.min(words.length, block + FOLLOW_BLOCK); i++) {
        const span = document.createElement('span');
        span.textContent = words[i].t;
        span.dataset.i = i;
        followSpans.push(span);
        para.append(span, ' ');
        if (words[i].br) { follow.append(para); para = document.createElement('p'); }
      }
      follow.append(para);
      follow.scrollTop = 0;
    }
    const end = started ? chunkEnd(pos) : 0;
    followSpans.forEach((span, k) => {
      const i = followStart + k;
      span.className = !started ? '' : i < pos ? 'read' : i < end ? 'now' : '';
    });
    // Keep the highlighted word in view without moving the page itself.
    const now = started && followSpans[pos - followStart];
    if (now && (now.offsetTop < follow.scrollTop || now.offsetTop > follow.scrollTop + follow.clientHeight - 60)) {
      follow.scrollTop = now.offsetTop - follow.clientHeight / 3;
    }
  }

  function timeLeft(from) {
    let units = words.length - from;
    for (let i = from; i < words.length; i++) if (SPECIAL.test(words[i].t)) units += setting('pauseSpeedSelector') / setting('chunkSize');
    const [low, high] = voiceLimits();
    const pace = voice ? Math.min(high, Math.max(low, wpm())) : wpm();
    const secs = Math.ceil(units / pace * 60);
    return secs >= 60 ? `${Math.floor(secs / 60)} min ${secs % 60} sec left` : `${secs} sec left`;
  }

  function drawStatus() {
    const shown = started && words.length ? chunkEnd(pos) : 0;
    scrub.max = Math.max(0, words.length - 1);
    scrub.value = pos;
    scrub.style.setProperty('--p', `${words.length > 1 ? pos / (words.length - 1) * 100 : 0}%`);
    $('progress').textContent = `Word ${shown} of ${words.length}`;
    $('timeLeft').textContent = timeLeft(shown);

    const finished = started && shown >= words.length;
    const play = $('startPause');
    play.classList.toggle('playing', playing);
    play.querySelector('span').textContent = playing ? 'Pause' : !started ? 'Read' : finished ? 'Read again' : 'Resume';

    const listen = $('readAloud');
    listen.setAttribute('aria-pressed', String(voice));
    listen.querySelector('span').textContent = voice ? 'Mute' : 'Listen';
  }

  function render() {
    drawWord();
    drawFollow();
    drawStatus();
  }

  // ---------------------------------------------------------------------------
  // Silent reading
  // ---------------------------------------------------------------------------

  function show(i) {
    pos = i;
    started = true;
    render();
  }

  function schedule() {
    clearTimeout(timer);
    const end = chunkEnd(pos);
    const extra = SPECIAL.test(chunkText(pos)) ? setting('pauseSpeedSelector') : 0;
    timer = setTimeout(() => {
      if (end >= words.length) { playing = false; drawStatus(); return; }
      show(end);
      schedule();
    }, (end - pos + extra) * 60000 / wpm());
  }

  // Start moving from the current word, with the voice or on a timer.
  function go() {
    clearTimeout(timer);
    haltVoice();
    if (!playing) return;
    if (voice) speak(pos);
    else schedule();
  }

  function play() {
    if (!words.length) return;
    if (started && chunkEnd(pos) >= words.length) pos = 0;
    playing = true;
    noteVoiceLimits();
    show(pos);
    go();
  }

  function pause() {
    playing = false;
    go(); // cancels the pending word and the voice
    drawStatus();
  }

  function finish() {
    playing = false;
    clearTimeout(timer);
    drawStatus();
  }

  // ---------------------------------------------------------------------------
  // Read aloud (Web Speech API), one sentence at a time.
  // The words on screen follow the voice, using its "word boundary" events.
  // Some voices send none, so for those the position is estimated from timing.
  // ---------------------------------------------------------------------------

  // How many words a minute a voice speaks at each Web Speech "rate". The scale is
  // far from linear and differs between engines. Firefox on Mac was measured (rate 2
  // is over 800 wpm there); others start from a guess and are corrected as they speak.
  const FIREFOX_MAC = /Firefox/.test(navigator.userAgent) && /Mac/.test(navigator.userAgent);
  const VOICE_CURVE = FIREFOX_MAC
    ? [[0.1, 118], [0.3, 144], [0.8, 183], [1, 202], [1.2, 322], [1.4, 429], [1.6, 572], [1.8, 723], [2, 833]]
    : [[0.5, 95], [1, 185], [2, 370], [4, 740], [5, 925]];

  // Read one column of the curve from the other: 0 is rate, 1 is words a minute.
  function onCurve(value, from, to) {
    let i = 1;
    while (i < VOICE_CURVE.length - 1 && value > VOICE_CURVE[i][from]) i++;
    const a = VOICE_CURVE[i - 1];
    const b = VOICE_CURVE[i];
    const part = Math.min(1, Math.max(0, (value - a[from]) / (b[from] - a[from])));
    return a[to] + part * (b[to] - a[to]);
  }

  const speech = {
    token: 0, delay: null, guess: null, utterance: null,
    boundaries: null, // does this voice report word positions? unknown until it speaks
    correction: Number(store.get('voiceCorrection')) || 1, // measured speed / expected speed
    gap: Number(store.get('voiceGap')) || (FIREFOX_MAC ? 1.1 : 0.5) // seconds of silence around each utterance
  };

  // Longer utterances at higher speeds, so the gaps between them cost less.
  const utteranceWords = () => Math.min(120, Math.max(30, Math.round(wpm() / 6)));

  // How fast the voice must talk so that, gaps included, the text goes by at the chosen speed.
  function talkingSpeed(count, target) {
    const seconds = count * 60 / target;
    return count * 60 / Math.max(seconds / 2, seconds - speech.gap);
  }

  // Slowest and fastest overall pace this voice can manage, gaps included.
  // (The slowest speeds use short utterances and the fastest long ones; see utteranceWords.)
  const voiceLimits = () => [[VOICE_CURVE[0][1], 40], [VOICE_CURVE.at(-1)[1], 140]].map(([talking, count]) => {
    return Math.round(count * 60 / (count * 60 / (talking * speech.correction) + speech.gap) / 10) * 10;
  });

  function noteVoiceLimits() {
    const [low, high] = voiceLimits();
    const outside = voice && (wpm() < low || wpm() > high);
    $('status').textContent = outside ? `This voice speaks about ${low} to ${high} words a minute, so it can't match ${wpm()}.` : '';
  }

  function haltVoice() {
    speech.token++; // ignore callbacks from anything already queued
    clearTimeout(speech.delay);
    clearInterval(speech.guess);
    if (synth) synth.cancel();
  }

  // Voices installed on the device report word positions; most online voices do not.
  function pickVoice() {
    const english = synth.getVoices().filter((v) => v.localService && v.lang.startsWith('en'));
    return english.find((v) => v.default) || english.find((v) => v.lang === 'en-US') || english[0] || null;
  }

  // Each new utterance starts with a short silence (about 0.7s in Firefox), so speak
  // several sentences at once, ending at a paragraph break where there is one.
  function utteranceEnd(from) {
    const least = utteranceWords();
    let end = from;
    while (end < words.length && end - from < least * 3) {
      const last = end++;
      const count = end - from;
      if (endsSentence(last) && (count >= least * 2 || (words[last].br && count >= least))) break;
    }
    return end;
  }

  function speak(from) {
    const busy = synth.speaking || synth.pending;
    haltVoice();
    const token = speech.token;

    const end = utteranceEnd(from);
    // A heading or line without punctuation gets a full stop, so the voice pauses there.
    const list = words.slice(from, end).map((w) => (w.br && !/[.!?,;:\u2014-]["'\u201d\u2019)\]]*$/.test(w.t) ? `${w.t}.` : w.t));
    const starts = []; // where each word begins within the spoken text
    list.reduce((at, t) => { starts.push(at); return at + t.length + 1; }, 0);
    const text = list.join(' ');
    const target = wpm();
    const rate = onCurve(talkingSpeed(list.length, target) / speech.correction, 1, 0);

    const wordAt = (charIndex) => {
      let k = 0;
      while (k + 1 < starts.length && starts[k + 1] <= charIndex) k++;
      return k;
    };
    // Put the chunk holding the k-th spoken word on screen.
    const moveTo = (k) => {
      let first = from;
      while (chunkEnd(first) <= from + k && chunkEnd(first) < end) first = chunkEnd(first);
      if (first !== pos) show(first);
    };

    const start = () => {
      const u = new SpeechSynthesisUtterance(text);
      const chosen = pickVoice();
      if (chosen) u.voice = chosen;
      u.lang = chosen ? chosen.lang : 'en-US';
      u.rate = rate;
      const asked = performance.now();
      let began = 0;
      let first = null; // first and latest word reported, with the time
      let latest = null;

      u.onstart = () => {
        if (token !== speech.token) return;
        began = performance.now();
        if (speech.boundaries) return; // the voice will tell us where it is
        // Otherwise estimate from the time. Wait longer until we know the voice is silent about it.
        const wait = speech.boundaries === false ? 0.5 : 3;
        speech.guess = setInterval(() => {
          const seconds = (performance.now() - began) / 1000;
          if (!first && seconds > wait) moveTo(Math.min(list.length - 1, Math.floor(seconds * onCurve(rate, 0, 1) * speech.correction / 60)));
        }, 80);
      };
      u.onboundary = (e) => {
        if (token !== speech.token || (e.name && e.name !== 'word')) return;
        speech.boundaries = true;
        clearInterval(speech.guess);
        latest = { word: wordAt(e.charIndex), time: performance.now() };
        first = first || latest;
        moveTo(latest.word);
      };
      const unavailable = (reason) => {
        console.warn('Read aloud failed:', reason);
        voice = false;
        pause();
        $('status').textContent = 'Read aloud is not available in this browser right now. Press Read to continue without sound.';
      };
      // Compare how fast the voice really spoke with what was expected, and adjust.
      const learnPace = () => {
        const seconds = (performance.now() - asked) / 1000;
        const remember = (old, value) => 0.4 * old + 0.6 * value;
        let talking = 0; // words a minute while actually talking
        if (first && latest.word - first.word >= 8 && latest.time - first.time > 1500) {
          talking = (latest.word - first.word) / ((latest.time - first.time) / 60000);
          const gap = seconds - list.length * 60 / talking;
          speech.gap = Math.min(3, Math.max(0, remember(speech.gap, gap)));
          store.set('voiceGap', speech.gap.toFixed(3));
        } else if (!first && list.length >= 8) {
          speech.boundaries = false;
          talking = list.length * 60 / Math.max(1, seconds - speech.gap);
        }
        if (!talking) return;
        speech.correction = Math.min(3, Math.max(0.33, remember(speech.correction, talking / onCurve(rate, 0, 1))));
        store.set('voiceCorrection', speech.correction.toFixed(3));
      };
      const next = () => {
        if (token !== speech.token) return;
        // Finished without ever starting: nothing was spoken, so don't race on through the text.
        if (!began) { unavailable('no speech engine'); return; }
        clearInterval(speech.guess);
        learnPace();
        if (end >= words.length) { moveTo(list.length - 1); finish(); return; } // land on the last word
        // The punctuation pause, less the silence the next utterance starts with anyway.
        const silence = (first ? first.time : began) - asked;
        const extra = SPECIAL.test(list.at(-1)) ? setting('pauseSpeedSelector') * 60000 / target - silence : 0;
        speech.delay = setTimeout(() => speak(end), Math.max(0, extra));
      };
      u.onend = next;
      u.onerror = (e) => {
        if (token !== speech.token || e.error === 'interrupted' || e.error === 'canceled') return;
        unavailable(e.error);
      };
      speech.utterance = u; // keep a reference, or Chrome may drop its events
      synth.speak(u);
    };

    show(from);
    // After cancelling, some browsers need a moment. Otherwise start at once, which
    // iPhones require for the first utterance to follow the tap.
    if (busy) speech.delay = setTimeout(start, 60);
    else start();
  }

  function toggleListen() {
    if (!synth) { $('status').textContent = 'Sorry, your browser does not support text-to-speech.'; return; }
    if (!words.length) return;
    voice = !voice;
    if (playing) go();          // switch between voice and timer in place
    else if (voice) play();
    noteVoiceLimits();
    drawStatus();
  }

  // ---------------------------------------------------------------------------
  // Position
  // ---------------------------------------------------------------------------

  function jump(i) {
    if (!words.length) return;
    show(Math.max(0, Math.min(words.length - 1, i)));
    if (playing) go();
  }

  function reset() {
    clearTimeout(timer);
    haltVoice();
    voice = false;
    playing = false;
    started = false;
    pos = 0;
    render();
    follow.scrollTop = 0;
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  function paintSlider(id) {
    const input = $(id);
    const value = Number(input.value);
    const bar = input.parentElement;
    bar.querySelector('.barfill').style.width = `${(value - input.min) / (input.max - input.min) * 100}%`;
    bar.querySelector('strong').textContent = sliders[id](value);
    if (id === 'fontSize') output.style.fontSize = `${value}px`;
  }

  // Color strength is remembered separately: Bionic's leading letters start at
  // full color, while coloring whole words starts off.
  const colorInput = $('colorSaturation');
  const colorKey = () => (fontSelect.value === 'Bionic' ? 'colorBionic' : 'colorText');

  function paintColor() {
    const bar = colorInput.parentElement;
    bar.querySelector('.barfill').style.width = `${colorInput.value}%`;
    bar.querySelector('strong').textContent = `${colorInput.value}%`;
    output.style.setProperty('--tint', `${colorInput.value}%`);
  }

  colorInput.addEventListener('input', () => { store.set(colorKey(), colorInput.value); paintColor(); });

  function applyFont() {
    output.className = `word body-${fontSelect.value}`;
    follow.className = `card textbox body-${fontSelect.value}`;
    colorInput.value = store.get(colorKey()) || (fontSelect.value === 'Bionic' ? 100 : 0);
    paintColor();
    drawWord();
  }

  let restartVoice = null;
  for (const id of Object.keys(sliders)) {
    const saved = store.get(id);
    if (saved) $(id).value = saved;
    paintSlider(id);
    $(id).addEventListener('input', () => {
      store.set(id, $(id).value);
      paintSlider(id);
      if (id === 'chunkSize') { drawWord(); drawFollow(); }
      drawStatus();
      if (id === 'speedSelector') noteVoiceLimits();
      // The voice cannot change speed mid-sentence, so restart it from here.
      if (id === 'speedSelector' && voice && playing) {
        clearTimeout(restartVoice);
        restartVoice = setTimeout(go, 250);
      }
    });
  }

  const savedFont = store.get('fontFamily');
  if (savedFont) fontSelect.value = savedFont;
  fontSelect.addEventListener('change', () => { store.set('fontFamily', fontSelect.value); applyFont(); });

  // ---------------------------------------------------------------------------
  // Controls
  // ---------------------------------------------------------------------------

  $('startPause').addEventListener('click', () => (playing ? pause() : play()));
  $('readAloud').addEventListener('click', toggleListen);
  $('reset').addEventListener('click', reset);
  $('back').addEventListener('click', () => jump(pos - 10));
  $('forward').addEventListener('click', () => jump(pos + 10));
  scrub.addEventListener('input', () => jump(Number(scrub.value)));
  follow.addEventListener('click', (e) => { if (e.target.dataset.i) jump(Number(e.target.dataset.i)); });

  function showTab(edit) {
    if (edit) pause();
    textInput.hidden = !edit;
    follow.hidden = edit;
    $('editTab').setAttribute('aria-pressed', String(edit));
    $('followTab').setAttribute('aria-pressed', String(!edit));
    drawFollow();
  }
  $('followTab').addEventListener('click', () => showTab(false));
  $('editTab').addEventListener('click', () => showTab(true));
  textInput.addEventListener('input', loadWords);
  $('clearText').addEventListener('click', () => { setText(''); showTab(true); textInput.focus(); });

  // ---------------------------------------------------------------------------
  // Uploads
  // ---------------------------------------------------------------------------

  const readers = {
    txt: readTextFile, log: readTextFile, pdf: readPDFFile, docx: readDocxFile, epub: readEpubFile,
    rtf: readRTFFile, odt: readODTFile, html: readHTMLFile, htm: readHTMLFile,
    md: readMarkdownFile, markdown: readMarkdownFile
  };

  $('uploadButton').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    event.target.value = ''; // so the same file can be chosen again
    if (!file) return;
    const extension = file.name.split('.').pop().toLowerCase();
    const status = $('status');
    if (extension === 'doc') { status.textContent = 'Legacy .doc files are not supported. Please save it as .docx first.'; return; }
    if (extension === 'gdoc') { status.textContent = 'In Google Docs, use File > Download (.docx or .txt), then upload that file.'; return; }
    if (!Object.hasOwn(readers, extension)) { status.textContent = 'Unsupported file format.'; return; }
    status.textContent = `Reading ${file.name}...`;
    try {
      const text = await readers[extension](file);
      if (!text || !text.trim()) { status.textContent = `No readable text was found in ${file.name}. Scanned pages are pictures and can't be read.`; return; }
      setText(text);
      showTab(false);
      status.textContent = `Loaded ${file.name}.`;
    } catch (error) {
      console.error('Error reading file:', error);
      status.textContent = `Could not read ${file.name}: ${error.message}`;
    }
  });

  // ---------------------------------------------------------------------------
  // Theme and full screen
  // ---------------------------------------------------------------------------

  document.querySelectorAll('.themeToggle').forEach((button) => button.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    store.set('theme', theme);
  }));

  function setFull(full) {
    reader.classList.toggle('full', full);
    document.body.classList.toggle('locked', full);
    const button = $('fullscreen');
    button.title = full ? 'Exit full screen' : 'Full screen';
    button.setAttribute('aria-label', button.title);
    // Use the real full screen where the browser allows it; iPhones only get the overlay.
    if (full) reader.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  $('fullscreen').addEventListener('click', () => setFull(!reader.classList.contains('full')));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setFull(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && reader.classList.contains('full')) setFull(false); });

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------

  applyFont();
  loadWords();

  // The sample chapter, unless something else has already filled the box.
  fetch('kolnari_prologue_chap1.txt')
    .then((response) => (response.ok ? response.text() : ''))
    .then((text) => { if (text && !textInput.value) setText(text); })
    .catch(() => {});

  // Browser extension: text picked up from a web page takes priority.
  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.local.get(['extractedText'], (result) => {
      if (result.extractedText) setText(result.extractedText);
    });
  }

  if (synth) synth.getVoices(); // some browsers load the voice list only after it is first asked for
  window.addEventListener('pagehide', () => { if (synth) synth.cancel(); });
})();
