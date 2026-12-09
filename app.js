(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const els = {
    start:$("startBtn"), stop:$("stopBtn"), status:$("statusPill"), hint:$("supportHint"),
    level:$("levelBar"), levelValue:$("levelValue"), captions:$("captions"), empty:$("emptyState"),
    clear:$("clearBtn"), voice:$("voiceSelect"), rate:$("rateRange"), rateLabel:$("rateLabel"),
    volume:$("volumeRange"), volumeLabel:$("volumeLabel"), tts:$("ttsToggle"),
    english:$("englishToggle"), install:$("installBtn")
  };

  let recognition = null, stream = null, audioContext = null, analyser = null, meterFrame = null;
  let running = false, voices = [], deferredInstall = null, lastFinal = "", lastFinalAt = 0;
  let translationQueue = Promise.resolve(), spokenTexts = new Set();
  const WORKER_URL_KEY = "nexora_worker_url";
  const MAX_CAPTIONS = 30;

  function setStatus(label, active=false) {
    els.status.querySelector("span").textContent = label;
    els.status.classList.toggle("active", active);
  }
  function setHint(text) { els.hint.textContent = text; }
  function cleanText(text) { return String(text || "").replace(/\s+/g," ").trim(); }

  function addCaption(en, fa, note="") {
    els.empty.hidden = true;
    const item = document.createElement("article");
    item.className = "caption-item";
    if (els.english.checked && en) {
      const original = document.createElement("div");
      original.className = "caption-en";
      original.textContent = en;
      item.appendChild(original);
    }
    const translated = document.createElement("div");
    translated.className = "caption-fa";
    translated.textContent = fa || "ترجمه دریافت نشد";
    item.appendChild(translated);
    if (note) {
      const meta = document.createElement("div");
      meta.className = "caption-meta";
      meta.textContent = note;
      item.appendChild(meta);
    }
    els.captions.prepend(item);
    while (els.captions.children.length > MAX_CAPTIONS) els.captions.lastElementChild.remove();
  }

  async function translateText(text) {
    const configured = localStorage.getItem(WORKER_URL_KEY);
    const base = configured ? configured.replace(/\/+$/,"") : "";
    const url = base
      ? `${base}/translate?q=${encodeURIComponent(text)}&from=en&to=fa`
      : `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en%7Cfa`;
    const response = await fetch(url, {method:"GET", headers:{"Accept":"application/json"}});
    if (!response.ok) throw new Error(`خطای سرویس ترجمه (${response.status})`);
    const data = await response.json();
    const result = data?.responseData?.translatedText;
    if (!result) throw new Error(data?.responseDetails || "پاسخ ترجمه خالی بود");
    return decodeHtml(result);
  }

  function decodeHtml(value) {
    const el = document.createElement("textarea");
    el.innerHTML = value;
    return el.value;
  }

  function loadVoices() {
    if (!("speechSynthesis" in window)) return;
    voices = speechSynthesis.getVoices();
    const persian = voices.filter(v => /^fa(-|_)?/i.test(v.lang) || /persian|فارسی/i.test(v.name));
    els.voice.innerHTML = "";
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = persian.length ? "انتخاب صدای فارسی" : "صدای پیش‌فرض دستگاه";
    els.voice.appendChild(defaultOpt);
    persian.forEach(v => {
      const option = document.createElement("option");
      option.value = v.name;
      option.textContent = `${v.name} (${v.lang})`;
      els.voice.appendChild(option);
    });
  }

  function speak(text) {
    if (!els.tts.checked || !("speechSynthesis" in window) || !text) return;
    // Keep the queue short: old queued lines are less useful in fast dialogue.
    if (spokenTexts.has(text)) return;
    spokenTexts.add(text);
    if (spokenTexts.size > 80) spokenTexts.clear();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "fa-IR";
    utterance.rate = Number(els.rate.value);
    utterance.volume = Number(els.volume.value);
    const selected = voices.find(v => v.name === els.voice.value);
    if (selected) utterance.voice = selected;
    speechSynthesis.speak(utterance);
  }

  function queueTranslation(text) {
    translationQueue = translationQueue.then(async () => {
      try {
        const fa = await translateText(text);
        addCaption(text, fa);
        speak(fa);
      } catch (error) {
        addCaption(text, "ترجمه انجام نشد؛ اتصال اینترنت یا سرویس ترجمه را بررسی کن.", error.message);
        setHint(error.message);
      }
    });
  }

  function createRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return null;
    const rec = new SpeechRecognition();
    rec.lang = "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      for (let i=event.resultIndex; i<event.results.length; i++) {
        const result = event.results[i];
        const transcript = cleanText(result[0]?.transcript);
        if (!result.isFinal || !transcript) continue;
        const now = Date.now();
        if (transcript === lastFinal && now-lastFinalAt < 2500) continue;
        lastFinal = transcript; lastFinalAt = now;
        queueTranslation(transcript);
      }
    };
    rec.onerror = (event) => {
      const messages = {
        "not-allowed":"اجازه میکروفون داده نشد. دسترسی سایت را در تنظیمات مرورگر فعال کن.",
        "service-not-allowed":"سرویس تشخیص گفتار در این مرورگر در دسترس نیست.",
        "network":"خطای شبکه در سرویس تشخیص گفتار. اتصال اینترنت را بررسی کن.",
        "no-speech":"صدایی تشخیص داده نشد؛ گوشی را به بلندگوی تلویزیون نزدیک‌تر کن."
      };
      if (event.error !== "no-speech" && event.error !== "aborted") setHint(messages[event.error] || `خطای تشخیص گفتار: ${event.error}`);
    };
    rec.onend = () => {
      if (running) {
        try { rec.start(); } catch (_) {}
      }
    };
    return rec;
  }

  async function startMeter() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    audioContext = new AudioCtx();
    const source = audioContext.createMediaStreamSource(stream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      if (!analyser) return;
      analyser.getByteTimeDomainData(data);
      let sum=0;
      for (const x of data) { const n=(x-128)/128; sum += n*n; }
      const rms=Math.sqrt(sum/data.length);
      const pct=Math.min(100, Math.round(rms*260));
      els.level.style.width = `${pct}%`;
      els.levelValue.textContent = `${pct}%`;
      meterFrame=requestAnimationFrame(draw);
    };
    draw();
  }

  async function start() {
    if (running) return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setHint("این مرورگر تشخیص گفتار زنده را پشتیبانی نمی‌کند. لطفاً Chrome اندروید را امتحان کن.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setHint("دسترسی میکروفون نیازمند HTTPS است. سایت را با آدرس امن باز کن.");
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}
      });
      await startMeter();
      recognition = createRecognition();
      running = true;
      recognition.start();
      els.start.disabled = true;
      els.stop.disabled = false;
      setStatus("در حال شنیدن",true);
      setHint("در حال دریافت صدای بازی؛ برای نتیجه بهتر صدای دیالوگ را واضح نگه دار.");
    } catch (error) {
      running = false;
      setStatus("آماده");
      setHint(error.name === "NotAllowedError" ? "دسترسی میکروفون رد شد؛ مجوز سایت را فعال کن." : `شروع ضبط ناموفق بود: ${error.message}`);
      stopTracks();
    }
  }

  function stopTracks() {
    if (stream) stream.getTracks().forEach(t=>t.stop());
    stream=null;
    if (audioContext) { audioContext.close().catch(()=>{}); audioContext=null; }
    analyser=null;
    if (meterFrame) cancelAnimationFrame(meterFrame);
    els.level.style.width="0%"; els.levelValue.textContent="--";
  }

  function stop() {
    running=false;
    if (recognition) { recognition.onend=null; try { recognition.stop(); } catch (_) {} }
    recognition=null;
    stopTracks();
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    els.start.disabled=false; els.stop.disabled=true;
    setStatus("متوقف");
    setHint("ترجمه متوقف شد. برای ادامه، شروع ترجمه زنده را بزن.");
  }

  els.start.addEventListener("click", start);
  els.stop.addEventListener("click", stop);
  els.clear.addEventListener("click",()=>{els.captions.innerHTML="";els.empty.hidden=false;});
  els.rate.addEventListener("input",()=>els.rateLabel.textContent=`${Number(els.rate.value).toFixed(1)}x`);
  els.volume.addEventListener("input",()=>els.volumeLabel.textContent=`${Math.round(Number(els.volume.value)*100)}%`);
  els.english.addEventListener("change",()=>{document.querySelectorAll(".caption-en").forEach(n=>n.hidden=!els.english.checked);});
  if ("speechSynthesis" in window) {
    loadVoices();
    speechSynthesis.onvoiceschanged=loadVoices;
  } else {
    setHint("مرورگر شما قابلیت تبدیل متن به گفتار را ندارد.");
  }

  // Optional: allow the user to configure their own Cloudflare Worker URL.
  // Long-press the brand to open a small configuration prompt.
  document.querySelector(".brand").addEventListener("contextmenu",(event)=>{
    event.preventDefault();
    const current=localStorage.getItem(WORKER_URL_KEY)||"";
    const value=prompt("آدرس Worker ترجمه (اختیاری). برای استفاده مستقیم از MyMemory خالی بگذار:",current);
    if(value!==null){
      if(value.trim()) localStorage.setItem(WORKER_URL_KEY,value.trim());
      else localStorage.removeItem(WORKER_URL_KEY);
      setHint(value.trim()?"آدرس سرویس ترجمه ذخیره شد.":"ترجمه مستقیم رایگان فعال است.");
    }
  });

  window.addEventListener("beforeunload",stop);
  let installPrompt;
  window.addEventListener("beforeinstallprompt",(e)=>{e.preventDefault();installPrompt=e;els.install.hidden=false;});
  els.install.addEventListener("click",async()=>{
    if(!installPrompt)return;
    installPrompt.prompt(); await installPrompt.userChoice; installPrompt=null; els.install.hidden=true;
  });
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
  }
  if (!window.isSecureContext) setHint("برای میکروفون، برنامه باید روی HTTPS یا localhost اجرا شود.");
})();
