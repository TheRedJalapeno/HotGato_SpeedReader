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
  let playing = false;   // silent reading
  let timer = null;
  let followStart = -1;  // first word currently drawn in Follow view
  let followSpans = [];

  // ---------------------------------------------------------------------------
  // Text
  // ---------------------------------------------------------------------------

  function tokenize(text) {
    const list = [];
    for (const line of text.split(/\n+/)) {
      const parts = line.trim().split(/\s+/).filter(Boolean);
      parts.forEach((t, i) => list.push({ t, br: i === parts.length - 1 }));
    }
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
    const secs = Math.ceil(units / wpm() * 60);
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
    listen.setAttribute('aria-pressed', String(speech.on));
    listen.querySelector('span').textContent = !speech.on ? 'Listen' : speech.paused ? 'Resume' : 'Pause';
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

  function play() {
    if (!words.length) return;
    stopSpeech();
    if (started && chunkEnd(pos) >= words.length) pos = 0;
    playing = true;
    show(pos);
    schedule();
  }

  function pause() {
    clearTimeout(timer); // cancel the pending word, or it would still appear
    playing = false;
    drawStatus();
  }

  // ---------------------------------------------------------------------------
  // Listening (Web Speech API), one sentence at a time
  // ---------------------------------------------------------------------------

  const speech = { on: false, paused: false, token: 0, timer: null, utterance: null };

  function haltVoice() {
    speech.token++; // ignore callbacks from anything already queued
    clearTimeout(speech.timer);
    if (synth) synth.cancel();
  }

  function stopSpeech() {
    haltVoice();
    speech.on = false;
    speech.paused = false;
  }

  function speak(from) {
    haltVoice();
    const token = speech.token;
    // A short delay lets cancel() finish; some browsers drop the next utterance otherwise.
    speech.timer = setTimeout(() => {
      let end = from;
      while (end < words.length - 1 && !endsSentence(end) && end - from < 60) end++;
      end++;
      const list = words.slice(from, end).map((w) => w.t);
      const u = new SpeechSynthesisUtterance(list.join(' '));
      u.rate = Math.min(10, Math.max(0.1, wpm() / 150));
      u.lang = 'en-US';
      const next = () => {
        if (token !== speech.token) return;
        if (end >= words.length) { stopSpeech(); drawStatus(); return; }
        const extra = SPECIAL.test(u.text) ? setting('pauseSpeedSelector') * 60000 / wpm() : 0;
        speech.timer = setTimeout(() => speak(end), extra);
      };
      u.onend = next;
      u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') next(); };
      speech.utterance = u; // keep a reference, or Chrome may drop its events
      show(from);
      synth.speak(u);
    }, 60);
  }

  function toggleListen() {
    if (!synth) { $('status').textContent = 'Sorry, your browser does not support text-to-speech.'; return; }
    if (!words.length) return;
    if (speech.on && !speech.paused) {
      haltVoice();
      speech.paused = true;
    } else {
      pause();
      if (!speech.on && started && chunkEnd(pos) >= words.length) pos = 0;
      speech.on = true;
      speech.paused = false;
      speak(pos);
    }
    drawStatus();
  }

  // ---------------------------------------------------------------------------
  // Position
  // ---------------------------------------------------------------------------

  function jump(i) {
    if (!words.length) return;
    show(Math.max(0, Math.min(words.length - 1, i)));
    if (playing) schedule();
    else if (speech.on && !speech.paused) speak(pos);
  }

  function reset() {
    clearTimeout(timer);
    stopSpeech();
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

  function applyFont() {
    output.className = `word body-${fontSelect.value}`;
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
      // The voice cannot change speed mid-sentence, so restart it from here.
      if (id === 'speedSelector' && speech.on && !speech.paused) {
        clearTimeout(restartVoice);
        restartVoice = setTimeout(() => speech.on && !speech.paused && speak(pos), 250);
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
    if (edit) { pause(); if (speech.on) { haltVoice(); speech.paused = true; drawStatus(); } }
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
      if (!text || !text.trim()) { status.textContent = `No readable text was found in ${file.name}.`; return; }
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

  window.addEventListener('pagehide', () => { if (synth) synth.cancel(); });
})();
