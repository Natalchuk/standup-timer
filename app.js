(() => {
  "use strict";

  const STORAGE_KEY = "standup_timer_state_v1";
  const RING_CIRCUMFERENCE = 2 * Math.PI * 104; // 653.45
  const WARNING_THRESHOLD_SEC = 30;
  const DEMO_TEAM = ["Олена", "Максим", "Ірина", "Дмитро"];

  // DOM References
  const el = {
    html: document.documentElement,
    confettiCanvas: document.getElementById("confetti-canvas"),
    soundToggle: document.getElementById("sound-toggle"),
    soundLabel: document.getElementById("sound-label"),
    themeToggle: document.getElementById("theme-toggle"),
    themeLabel: document.getElementById("theme-label"),

    timerCard: document.getElementById("timer-card"),
    summaryCard: document.getElementById("summary-card"),
    statusText: document.getElementById("status-text"),
    durationBtns: Array.from(document.querySelectorAll(".duration-btn")),

    speakerKicker: document.getElementById("speaker-kicker"),
    speakerName: document.getElementById("speaker-name"),
    speakerProgress: document.getElementById("speaker-progress"),

    timerRingProgress: document.getElementById("timer-ring-progress"),
    timerDigits: document.getElementById("timer-digits"),
    timerSublabel: document.getElementById("timer-sublabel"),

    alertBanner: document.getElementById("alert-banner"),
    alertText: document.getElementById("alert-text"),

    btnStartPause: document.getElementById("btn-start-pause"),
    btnStartPauseLabel: document.getElementById("btn-start-pause-label"),
    iconPlay: document.getElementById("icon-play"),
    iconPause: document.getElementById("icon-pause"),
    btnNext: document.getElementById("btn-next"),
    btnNextLabel: document.getElementById("btn-next-label"),
    btnReset: document.getElementById("btn-reset"),

    totalElapsed: document.getElementById("total-elapsed"),
    nextSpeakerName: document.getElementById("next-speaker-name"),

    parkingForm: document.getElementById("parking-form"),
    parkingInput: document.getElementById("parking-input"),
    parkingList: document.getElementById("parking-list"),
    parkingCount: document.getElementById("parking-count"),

    summaryBadge: document.getElementById("summary-badge"),
    summaryTitle: document.getElementById("summary-title"),
    summarySubtitle: document.getElementById("summary-subtitle"),
    kpiTotalTime: document.getElementById("kpi-total-time"),
    kpiOnTime: document.getElementById("kpi-on-time"),
    kpiAvgTime: document.getElementById("kpi-avg-time"),
    summaryList: document.getElementById("summary-list"),
    summaryParkingSection: document.getElementById("summary-parking-section"),
    summaryParkingList: document.getElementById("summary-parking-list"),
    btnNewStandup: document.getElementById("btn-new-standup"),
    btnCopySummary: document.getElementById("btn-copy-summary"),

    teamCount: document.getElementById("team-count"),
    btnShuffle: document.getElementById("btn-shuffle"),
    addMemberForm: document.getElementById("add-member-form"),
    memberNameInput: document.getElementById("member-name-input"),
    memberFormError: document.getElementById("member-form-error"),
    teamEmptyState: document.getElementById("team-empty-state"),
    btnLoadDemo: document.getElementById("btn-load-demo"),
    teamList: document.getElementById("team-list"),
    teamFooter: document.getElementById("team-footer"),
    btnClearTeam: document.getElementById("btn-clear-team"),

    toast: document.getElementById("toast"),
  };

  // Persistent + Runtime State
  const state = {
    members: [], // [{ id, name }]
    limitMinutes: 2,
    theme: "light",
    soundEnabled: true,

    // Session state
    phase: "idle", // "idle" | "running" | "paused" | "finished"
    currentIndex: 0,
    speakerElapsedSec: 0,
    totalElapsedSec: 0,
    records: [], // [{ id, name, durationSec, limitSec, onTime }]
    parkingTopics: [], // [{ id, text }]
    overtimeNotified: false,
    warningNotified: false,
    lastShuffledAt: 0,
  };

  let tickIntervalId = null;
  let lastTickTimestamp = null;
  let toastTimeoutId = null;
  let audioCtx = null;
  let confettiAnimId = null;

  /* ========================================================================
     Persistence (localStorage)
     ======================================================================== */
  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "id_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function detectPreferredTheme() {
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
    return "light";
  }

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        state.theme = detectPreferredTheme();
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.members)) {
        state.members = parsed.members
          .filter((m) => m && typeof m.name === "string" && m.name.trim().length > 0)
          .map((m) => ({
            id: typeof m.id === "string" ? m.id : createId(),
            name: m.name.trim().slice(0, 40),
          }));
      }
      if ([1, 2, 3].includes(parsed.limitMinutes)) {
        state.limitMinutes = parsed.limitMinutes;
      }
      if (parsed.theme === "light" || parsed.theme === "dark") {
        state.theme = parsed.theme;
      } else {
        state.theme = detectPreferredTheme();
      }
      if (typeof parsed.soundEnabled === "boolean") {
        state.soundEnabled = parsed.soundEnabled;
      }
    } catch {
      state.theme = detectPreferredTheme();
    }
  }

  function savePersistedState() {
    try {
      const payload = {
        members: state.members,
        limitMinutes: state.limitMinutes,
        theme: state.theme,
        soundEnabled: state.soundEnabled,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota / private browsing errors gracefully
    }
  }

  /* ========================================================================
     Formatting & Helpers
     ======================================================================== */
  function formatTime(totalSeconds) {
    const abs = Math.max(0, Math.floor(Math.abs(totalSeconds)));
    const mins = Math.floor(abs / 60);
    const secs = abs % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function getLimitSec() {
    return state.limitMinutes * 60;
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    if (toastTimeoutId) clearTimeout(toastTimeoutId);
    toastTimeoutId = setTimeout(() => {
      el.toast.hidden = true;
    }, 2400);
  }

  function showFormError(message) {
    el.memberFormError.textContent = message;
    el.memberFormError.hidden = false;
    el.memberNameInput.classList.add("is-error");
    el.memberNameInput.setAttribute("aria-invalid", "true");
  }

  function clearFormError() {
    el.memberFormError.textContent = "";
    el.memberFormError.hidden = true;
    el.memberNameInput.classList.remove("is-error");
    el.memberNameInput.removeAttribute("aria-invalid");
  }

  /* ========================================================================
     Web Audio API — Soft Non-Intrusive Chimes
     ======================================================================== */
  function ensureAudioContext() {
    if (!state.soundEnabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(frequencies, durationSec = 0.22, gainPeak = 0.09) {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    frequencies.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + idx * 0.14 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + durationSec + 0.02);
    });
  }

  function playWarningChime() {
    playTone([587.33], 0.18, 0.06); // Gentle D5
  }

  function playOvertimeChime() {
    playTone([523.25, 440, 392], 0.28, 0.1); // Soft descending C5 -> A4 -> G4
  }

  function playSuccessChime() {
    playTone([523.25, 659.25, 783.99], 0.26, 0.08); // Uplifting C5 -> E5 -> G5
  }

  /* ========================================================================
     Confetti Celebration (when everyone stays on time)
     ======================================================================== */
  function launchConfetti() {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const canvas = el.confettiCanvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ["#2563EB", "#10B981", "#F59E0B", "#EC4899", "#8B5CF6", "#06B6D4"];
    const pieces = Array.from({ length: 110 }, () => ({
      x: canvas.width * (0.2 + Math.random() * 0.6),
      y: canvas.height * 0.25 - Math.random() * 80,
      vx: (Math.random() - 0.5) * 10,
      vy: -Math.random() * 9 - 3,
      size: 6 + Math.random() * 6,
      color: colors[Math.floor(Math.random() * colors.length)],
      rotation: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.22,
      alpha: 1,
    }));

    if (confettiAnimId) cancelAnimationFrame(confettiAnimId);

    const gravity = 0.24;
    const startTime = performance.now();

    function frame(now) {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let alive = 0;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += gravity;
        p.rotation += p.vr;
        if (elapsed > 1700) {
          p.alpha = Math.max(0, p.alpha - 0.025);
        }

        if (p.alpha > 0 && p.y < canvas.height + 30) {
          alive++;
          ctx.save();
          ctx.globalAlpha = p.alpha;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
          ctx.restore();
        }
      }

      if (alive > 0 && elapsed < 3600) {
        confettiAnimId = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        confettiAnimId = null;
      }
    }

    confettiAnimId = requestAnimationFrame(frame);
  }

  function stopConfetti() {
    if (confettiAnimId) {
      cancelAnimationFrame(confettiAnimId);
      confettiAnimId = null;
    }
    const ctx = el.confettiCanvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, el.confettiCanvas.width, el.confettiCanvas.height);
    }
  }

  function setSvgHidden(svgEl, shouldHide) {
    if (shouldHide) {
      svgEl.setAttribute("hidden", "");
    } else {
      svgEl.removeAttribute("hidden");
    }
  }

  /* ========================================================================
     Timer Engine
     ======================================================================== */
  function stopTicker() {
    if (tickIntervalId !== null) {
      clearInterval(tickIntervalId);
      tickIntervalId = null;
    }
    lastTickTimestamp = null;
  }

  function startTicker() {
    stopTicker();
    lastTickTimestamp = performance.now();
    tickIntervalId = setInterval(() => {
      if (state.phase !== "running") return;
      const now = performance.now();
      const deltaSec = (now - lastTickTimestamp) / 1000;
      lastTickTimestamp = now;

      state.speakerElapsedSec += deltaSec;
      state.totalElapsedSec += deltaSec;

      const remaining = getLimitSec() - state.speakerElapsedSec;

      if (remaining <= WARNING_THRESHOLD_SEC && remaining > 0 && !state.warningNotified) {
        state.warningNotified = true;
        playWarningChime();
      }

      if (remaining <= 0 && !state.overtimeNotified) {
        state.overtimeNotified = true;
        playOvertimeChime();
      }

      renderTimer();
      renderTeamList();
    }, 100);
  }

  function startOrPause() {
    if (state.members.length === 0) return;

    if (state.phase === "finished") {
      resetStandup();
      return;
    }

    if (state.phase === "running") {
      state.phase = "paused";
      stopTicker();
      render();
      return;
    }

    // Idle or Paused -> Running
    ensureAudioContext();
    state.phase = "running";
    startTicker();
    render();
  }

  function recordCurrentSpeaker() {
    const member = state.members[state.currentIndex];
    if (!member) return;
    const limitSec = getLimitSec();
    const spokenSec = Math.max(1, Math.round(state.speakerElapsedSec));
    state.records.push({
      id: member.id,
      name: member.name,
      durationSec: spokenSec,
      limitSec,
      onTime: state.speakerElapsedSec <= limitSec,
    });
  }

  function nextSpeaker() {
    if (state.members.length === 0 || state.phase === "idle" || state.phase === "finished") {
      return;
    }

    recordCurrentSpeaker();

    const isLast = state.currentIndex >= state.members.length - 1;
    if (isLast) {
      finishStandup();
      return;
    }

    state.currentIndex += 1;
    state.speakerElapsedSec = 0;
    state.overtimeNotified = false;
    state.warningNotified = false;

    if (state.phase === "running") {
      lastTickTimestamp = performance.now();
    }

    render();
  }

  function finishStandup() {
    stopTicker();
    state.phase = "finished";
    render();

    const allOnTime = state.records.length > 0 && state.records.every((r) => r.onTime);
    if (allOnTime) {
      playSuccessChime();
      launchConfetti();
    }
  }

  function resetStandup(silent = false) {
    stopTicker();
    stopConfetti();
    state.phase = "idle";
    state.currentIndex = 0;
    state.speakerElapsedSec = 0;
    state.totalElapsedSec = 0;
    state.records = [];
    state.overtimeNotified = false;
    state.warningNotified = false;
    render();
    if (!silent) {
      showToast("Таймер скинуто");
    }
  }

  /* ========================================================================
     Team Operations
     ======================================================================== */
  function addMember(rawName) {
    const name = rawName.trim();
    if (!name) {
      showFormError("Введіть ім'я учасника.");
      return false;
    }

    const exists = state.members.some((m) => m.name.toLowerCase() === name.toLowerCase());
    if (exists) {
      showFormError(`Учасник «${name}» вже є у списку.`);
      return false;
    }

    clearFormError();
    state.members.push({ id: createId(), name });
    savePersistedState();
    render();
    return true;
  }

  function removeMember(memberId) {
    const idx = state.members.findIndex((m) => m.id === memberId);
    if (idx === -1) return;

    const removed = state.members[idx];
    state.members.splice(idx, 1);

    if (state.phase === "running" || state.phase === "paused") {
      if (state.members.length === 0) {
        resetStandup(true);
      } else if (idx < state.currentIndex) {
        state.currentIndex = Math.max(0, state.currentIndex - 1);
      } else if (idx === state.currentIndex) {
        if (state.currentIndex >= state.members.length) {
          finishStandup();
        } else {
          state.speakerElapsedSec = 0;
          state.overtimeNotified = false;
          state.warningNotified = false;
        }
      }
    } else if (state.phase === "finished" && state.members.length === 0) {
      state.phase = "idle";
      state.records = [];
    }

    savePersistedState();
    render();
    showToast(`Видалено: ${removed.name}`);
  }

  function shuffleMembers() {
    if (state.members.length < 2) return;

    // Fisher-Yates shuffle; if active standup, shuffle only upcoming speakers
    const startIdx = state.phase === "running" || state.phase === "paused" ? state.currentIndex + 1 : 0;
    if (startIdx >= state.members.length - 1) {
      showToast("Усі наступні учасники вже виступили");
      return;
    }

    const beforeOrder = state.members.map((m) => m.id).join(",");
    for (let attempt = 0; attempt < 4; attempt++) {
      for (let i = state.members.length - 1; i > startIdx; i--) {
        const j = startIdx + Math.floor(Math.random() * (i - startIdx + 1));
        [state.members[i], state.members[j]] = [state.members[j], state.members[i]];
      }
      if (state.members.map((m) => m.id).join(",") !== beforeOrder) break;
    }

    state.lastShuffledAt = Date.now();
    savePersistedState();
    render();
    showToast(startIdx === 0 ? "Порядок виступів перемішано" : "Наступних учасників перемішано");
  }

  function loadDemoTeam() {
    DEMO_TEAM.forEach((name) => {
      const exists = state.members.some((m) => m.name.toLowerCase() === name.toLowerCase());
      if (!exists) {
        state.members.push({ id: createId(), name });
      }
    });
    clearFormError();
    savePersistedState();
    render();
    showToast("Додано приклад команди");
  }

  function clearTeam() {
    if (state.members.length === 0) return;
    stopTicker();
    state.members = [];
    state.phase = "idle";
    state.currentIndex = 0;
    state.speakerElapsedSec = 0;
    state.totalElapsedSec = 0;
    state.records = [];
    state.overtimeNotified = false;
    state.warningNotified = false;
    savePersistedState();
    render();
    showToast("Список команди очищено");
  }

  /* ========================================================================
     Parking Lot Operations
     ======================================================================== */
  function addParkingTopic(rawText) {
    const text = rawText.trim();
    if (!text) return;
    state.parkingTopics.push({ id: createId(), text });
    el.parkingInput.value = "";
    renderParkingLot();
    showToast("Тему додано в парковку офлайн");
  }

  function removeParkingTopic(id) {
    state.parkingTopics = state.parkingTopics.filter((t) => t.id !== id);
    renderParkingLot();
  }

  /* ========================================================================
     Theme & Sound Toggles
     ======================================================================== */
  function applyTheme() {
    el.html.setAttribute("data-theme", state.theme);
    const isDark = state.theme === "dark";
    el.themeToggle.setAttribute("aria-pressed", String(isDark));
    el.themeToggle.setAttribute("aria-label", isDark ? "Увімкнути світлу тему" : "Увімкнути темну тему");
    el.themeLabel.textContent = isDark ? "Світла" : "Темна";
  }

  function applySoundToggle() {
    el.soundToggle.setAttribute("aria-pressed", String(state.soundEnabled));
    el.soundToggle.setAttribute(
      "aria-label",
      state.soundEnabled ? "Вимкнути звуковий сигнал" : "Увімкнути звуковий сигнал"
    );
    el.soundLabel.textContent = state.soundEnabled ? "Звук увімк." : "Без звуку";
  }

  /* ========================================================================
     Summary Copy to Clipboard
     ======================================================================== */
  function buildSummaryText() {
    const total = formatTime(state.totalElapsedSec);
    const onTimeCount = state.records.filter((r) => r.onTime).length;
    const lines = [
      `Підсумки стендапу (ліміт: ${state.limitMinutes} хв/учасник)`,
      `Загальний час: ${total} · Вчасно: ${onTimeCount}/${state.records.length}`,
      "",
      "Виступи:",
      ...state.records.map((r) => {
        const status = r.onTime ? "вчасно" : `+${formatTime(r.durationSec - r.limitSec)} понад ліміт`;
        return `- ${r.name}: ${formatTime(r.durationSec)} (${status})`;
      }),
    ];

    if (state.parkingTopics.length > 0) {
      lines.push("", "В офлайн після стендапу:");
      state.parkingTopics.forEach((t) => lines.push(`- ${t.text}`));
    }

    return lines.join("\n");
  }

  async function copySummary() {
    const text = buildSummaryText();
    try {
      await navigator.clipboard.writeText(text);
      showToast("Підсумок скопійовано у буфер обміну");
    } catch {
      // Fallback for older browsers / non-HTTPS local testing
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        showToast("Підсумок скопійовано у буфер обміну");
      } catch {
        showToast("Не вдалося скопіювати автоматично");
      }
      document.body.removeChild(ta);
    }
  }

  /* ========================================================================
     Rendering
     ======================================================================== */
  function getVisualStatus() {
    if (state.phase === "idle") return "idle";
    const remaining = getLimitSec() - state.speakerElapsedSec;
    if (remaining <= 0) return "overtime";
    if (remaining <= WARNING_THRESHOLD_SEC) return "warning";
    return state.phase; // "running" | "paused"
  }

  function renderTimer() {
    const hasMembers = state.members.length > 0;
    const isFinished = state.phase === "finished";

    el.timerCard.hidden = isFinished;
    el.summaryCard.hidden = !isFinished;
    if (isFinished) return;

    const limitSec = getLimitSec();
    const remaining = limitSec - state.speakerElapsedSec;
    const visualStatus = getVisualStatus();

    el.timerCard.dataset.status = visualStatus;

    // Status pill text
    const statusMap = {
      idle: hasMembers ? "Готовий до старту" : "Очікує команду",
      running: "Іде виступ",
      paused: "На паузі",
      warning: "Залишилось менше 30 сек",
      overtime: "Час вийшов",
    };
    el.statusText.textContent = statusMap[visualStatus] || "Готовий до старту";

    // Duration buttons
    const lockDuration = state.phase === "running" || state.phase === "paused";
    el.durationBtns.forEach((btn) => {
      const mins = Number(btn.dataset.minutes);
      const isActive = mins === state.limitMinutes;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
      btn.disabled = lockDuration;
    });

    // Speaker header
    if (!hasMembers) {
      el.speakerKicker.textContent = "Крок 1";
      el.speakerName.textContent = "Додайте учасників команди";
      el.speakerProgress.textContent = "Додайте імена команди — таймер викличе кожного по черзі.";
      el.timerDigits.textContent = formatTime(limitSec);
      el.timerSublabel.textContent = `ліміт ${state.limitMinutes} хв на людину`;
      el.timerRingProgress.style.strokeDashoffset = "0";
      el.alertBanner.hidden = true;
    } else {
      const current = state.members[state.currentIndex];
      const speakerNum = state.currentIndex + 1;
      const total = state.members.length;

      if (state.phase === "idle") {
        el.speakerKicker.textContent = "Перший виступає";
        el.speakerName.textContent = current.name;
        el.speakerProgress.textContent = `Учасник 1 з ${total} · натисніть «Старт» або «Перемішати»`;
      } else {
        el.speakerKicker.textContent = "Зараз говорить";
        el.speakerName.textContent = current.name;
        el.speakerProgress.textContent = `Учасник ${speakerNum} з ${total}`;
      }

      if (remaining > 0) {
        const displaySec = Math.ceil(remaining);
        el.timerDigits.textContent = formatTime(displaySec);
        el.timerSublabel.textContent = state.phase === "idle" ? "ліміт на виступ" : "залишилось";
        const progressRatio = Math.max(0, Math.min(1, remaining / limitSec));
        el.timerRingProgress.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progressRatio));
      } else {
        const overtimeSec = Math.floor(Math.abs(remaining));
        el.timerDigits.textContent = `+${formatTime(overtimeSec)}`;
        el.timerSublabel.textContent = "понад ліміт";
        el.timerRingProgress.style.strokeDashoffset = "0";
      }

      if (visualStatus === "overtime") {
        el.alertBanner.hidden = false;
        el.alertText.textContent = "Час вийшов — давайте перенесемо деталі в офлайн";
      } else if (visualStatus === "warning") {
        el.alertBanner.hidden = false;
        el.alertText.textContent = "Залишилось менше 30 секунд — час підсумовувати";
      } else {
        el.alertBanner.hidden = true;
      }
    }

    // Buttons state
    el.btnStartPause.disabled = !hasMembers;
    if (state.phase === "running") {
      el.btnStartPauseLabel.textContent = "Пауза";
      setSvgHidden(el.iconPlay, true);
      setSvgHidden(el.iconPause, false);
    } else if (state.phase === "paused") {
      el.btnStartPauseLabel.textContent = "Продовжити";
      setSvgHidden(el.iconPlay, false);
      setSvgHidden(el.iconPause, true);
    } else {
      el.btnStartPauseLabel.textContent = "Старт";
      setSvgHidden(el.iconPlay, false);
      setSvgHidden(el.iconPause, true);
    }

    const sessionStarted = state.phase === "running" || state.phase === "paused";
    const isLastSpeaker = hasMembers && state.currentIndex >= state.members.length - 1;
    el.btnNext.disabled = !sessionStarted;
    el.btnNextLabel.textContent = isLastSpeaker ? "Завершити" : "Наступний";
    el.btnReset.disabled = !sessionStarted && state.totalElapsedSec === 0;

    // Session footer stats
    el.totalElapsed.textContent = formatTime(state.totalElapsedSec);
    if (!hasMembers) {
      el.nextSpeakerName.textContent = "—";
    } else if (state.currentIndex + 1 < state.members.length) {
      el.nextSpeakerName.textContent = state.members[state.currentIndex + 1].name;
    } else {
      el.nextSpeakerName.textContent = "Фінальний виступ";
    }

    // Dynamic page title while active
    if (state.phase === "running" && hasMembers) {
      const prefix = remaining > 0 ? formatTime(Math.ceil(remaining)) : `+${formatTime(Math.floor(Math.abs(remaining)))}`;
      document.title = `${prefix} · ${state.members[state.currentIndex].name} — Стендап-таймер`;
    } else {
      document.title = "Стендап-таймер — Короткі та чесні дейлі";
    }
  }

  function renderTeamList() {
    const count = state.members.length;
    el.teamCount.textContent = String(count);
    el.teamEmptyState.hidden = count > 0;
    el.teamFooter.hidden = count === 0;

    const remainingToShuffle =
      state.phase === "running" || state.phase === "paused"
        ? count - (state.currentIndex + 1)
        : count;
    el.btnShuffle.disabled = remainingToShuffle < 2 || state.phase === "finished";

    const recentlyShuffled = Date.now() - state.lastShuffledAt < 350;
    const isOvertimeNow = getVisualStatus() === "overtime";

    const fragment = document.createDocumentFragment();
    state.members.forEach((member, idx) => {
      const li = document.createElement("li");
      li.className = "team-item";

      const record = state.records.find((r) => r.id === member.id);
      const isCurrent = (state.phase === "running" || state.phase === "paused") && idx === state.currentIndex;
      const isDone = Boolean(record);

      if (isCurrent) {
        li.classList.add(isOvertimeNow ? "is-overtime" : "is-active");
      } else if (isDone) {
        li.classList.add("is-done");
        if (!record.onTime) li.classList.add("was-overtime");
      }

      if (recentlyShuffled) {
        li.classList.add("is-shuffled");
      }

      const orderBadge = document.createElement("span");
      orderBadge.className = "member-order";
      orderBadge.textContent = isDone ? (record.onTime ? "✓" : "!") : String(idx + 1);

      const info = document.createElement("div");
      info.className = "member-info";

      const nameEl = document.createElement("span");
      nameEl.className = "member-name";
      nameEl.textContent = member.name;

      const metaEl = document.createElement("span");
      metaEl.className = "member-meta";
      if (isCurrent) {
        metaEl.textContent = isOvertimeNow
          ? `Понад ліміт · ${formatTime(state.speakerElapsedSec)}`
          : state.phase === "paused"
            ? `На паузі · ${formatTime(state.speakerElapsedSec)}`
            : `Говорить зараз · ${formatTime(state.speakerElapsedSec)}`;
      } else if (isDone) {
        metaEl.textContent = record.onTime
          ? `Вчасно · ${formatTime(record.durationSec)}`
          : `Понад ліміт · ${formatTime(record.durationSec)}`;
      } else if (state.phase === "idle" && idx === 0) {
        metaEl.textContent = "Перший у черзі";
      } else {
        metaEl.textContent = "У черзі";
      }

      info.appendChild(nameEl);
      info.appendChild(metaEl);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "member-remove-btn";
      removeBtn.dataset.memberId = member.id;
      removeBtn.setAttribute("aria-label", `Видалити ${member.name}`);
      removeBtn.title = `Видалити ${member.name}`;
      removeBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

      li.appendChild(orderBadge);
      li.appendChild(info);
      li.appendChild(removeBtn);
      fragment.appendChild(li);
    });

    el.teamList.innerHTML = "";
    el.teamList.appendChild(fragment);
  }

  function renderParkingLot() {
    el.parkingCount.textContent = String(state.parkingTopics.length);
    el.parkingList.innerHTML = "";

    const fragment = document.createDocumentFragment();
    state.parkingTopics.forEach((topic) => {
      const li = document.createElement("li");
      li.className = "parking-item";

      const span = document.createElement("span");
      span.className = "parking-item-text";
      span.textContent = topic.text;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "parking-remove";
      btn.dataset.topicId = topic.id;
      btn.setAttribute("aria-label", `Видалити тему: ${topic.text}`);
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

      li.appendChild(span);
      li.appendChild(btn);
      fragment.appendChild(li);
    });

    el.parkingList.appendChild(fragment);
  }

  function renderSummary() {
    if (state.phase !== "finished") return;

    const totalCount = state.records.length;
    const onTimeCount = state.records.filter((r) => r.onTime).length;
    const allOnTime = totalCount > 0 && onTimeCount === totalCount;
    const sumSec = state.records.reduce((acc, r) => acc + r.durationSec, 0);
    const avgSec = totalCount > 0 ? Math.round(sumSec / totalCount) : 0;
    const maxSec = Math.max(getLimitSec(), ...state.records.map((r) => r.durationSec));

    el.summaryBadge.textContent = allOnTime ? "Ідеальний стендап" : "Стендап завершено";
    el.summaryBadge.classList.toggle("has-overtime", !allOnTime);
    el.summaryTitle.textContent = allOnTime
      ? "Чудовий темп! Усі вклалися в ліміт"
      : `${onTimeCount} з ${totalCount} вклалися у ліміт`;
    el.summarySubtitle.textContent = allOnTime
      ? "Команда провела швидке та сфокусоване дейлі без зайвих затягувань."
      : "Наступного разу перенесіть довгі обговорення в офлайн одразу після сигналу таймера.";

    el.kpiTotalTime.textContent = formatTime(state.totalElapsedSec || sumSec);
    el.kpiOnTime.textContent = `${onTimeCount} / ${totalCount}`;
    el.kpiAvgTime.textContent = formatTime(avgSec);

    el.summaryList.innerHTML = "";
    const fragment = document.createDocumentFragment();
    state.records.forEach((rec) => {
      const li = document.createElement("li");
      li.className = "summary-row";

      const top = document.createElement("div");
      top.className = "summary-row-top";

      const name = document.createElement("span");
      name.className = "summary-row-name";
      name.textContent = rec.name;

      const right = document.createElement("div");
      right.className = "summary-row-right";

      const time = document.createElement("span");
      time.className = "summary-row-time";
      time.textContent = formatTime(rec.durationSec);

      const tag = document.createElement("span");
      tag.className = `status-tag ${rec.onTime ? "on-time" : "over-limit"}`;
      tag.textContent = rec.onTime
        ? "Вчасно"
        : `+${formatTime(rec.durationSec - rec.limitSec)}`;

      right.appendChild(time);
      right.appendChild(tag);
      top.appendChild(name);
      top.appendChild(right);

      const barTrack = document.createElement("div");
      barTrack.className = "summary-bar-track";
      const barFill = document.createElement("div");
      barFill.className = `summary-bar-fill ${rec.onTime ? "" : "over-limit"}`.trim();
      const widthPct = Math.max(6, Math.min(100, Math.round((rec.durationSec / maxSec) * 100)));
      barFill.style.width = `${widthPct}%`;
      barTrack.appendChild(barFill);

      li.appendChild(top);
      li.appendChild(barTrack);
      fragment.appendChild(li);
    });
    el.summaryList.appendChild(fragment);

    // Parking lot items in summary
    if (state.parkingTopics.length > 0) {
      el.summaryParkingSection.hidden = false;
      el.summaryParkingList.innerHTML = "";
      state.parkingTopics.forEach((t) => {
        const li = document.createElement("li");
        li.className = "summary-parking-item";
        li.textContent = t.text;
        el.summaryParkingList.appendChild(li);
      });
    } else {
      el.summaryParkingSection.hidden = true;
    }
  }

  function render() {
    applyTheme();
    applySoundToggle();
    renderTimer();
    renderTeamList();
    renderParkingLot();
    renderSummary();
  }

  /* ========================================================================
     Event Listeners
     ======================================================================== */
  function bindEvents() {
    el.themeToggle.addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      savePersistedState();
      applyTheme();
    });

    el.soundToggle.addEventListener("click", () => {
      state.soundEnabled = !state.soundEnabled;
      savePersistedState();
      applySoundToggle();
      if (state.soundEnabled) {
        playWarningChime();
      }
    });

    el.durationBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.phase === "running" || state.phase === "paused") return;
        const mins = Number(btn.dataset.minutes);
        if (![1, 2, 3].includes(mins)) return;
        state.limitMinutes = mins;
        savePersistedState();
        renderTimer();
      });
    });

    el.btnStartPause.addEventListener("click", startOrPause);
    el.btnNext.addEventListener("click", nextSpeaker);
    el.btnReset.addEventListener("click", () => resetStandup(false));

    el.addMemberForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (addMember(el.memberNameInput.value)) {
        el.memberNameInput.value = "";
        el.memberNameInput.focus();
      }
    });

    el.memberNameInput.addEventListener("input", () => {
      if (!el.memberFormError.hidden) {
        clearFormError();
      }
    });

    el.btnShuffle.addEventListener("click", shuffleMembers);
    el.btnLoadDemo.addEventListener("click", loadDemoTeam);
    el.btnClearTeam.addEventListener("click", clearTeam);

    el.teamList.addEventListener("click", (event) => {
      const btn = event.target.closest(".member-remove-btn");
      if (!btn) return;
      removeMember(btn.dataset.memberId);
    });

    el.parkingForm.addEventListener("submit", (event) => {
      event.preventDefault();
      addParkingTopic(el.parkingInput.value);
    });

    el.parkingList.addEventListener("click", (event) => {
      const btn = event.target.closest(".parking-remove");
      if (!btn) return;
      removeParkingTopic(btn.dataset.topicId);
    });

    el.btnNewStandup.addEventListener("click", () => {
      state.parkingTopics = [];
      resetStandup(true);
      showToast("Готово до нового стендапу");
    });

    el.btnCopySummary.addEventListener("click", copySummary);

    // Keyboard shortcuts (ignored when typing in inputs)
    document.addEventListener("keydown", (event) => {
      const tag = event.target && event.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (event.code === "Space") {
        if (state.members.length > 0 && state.phase !== "finished") {
          event.preventDefault();
          startOrPause();
        }
      } else if (event.code === "ArrowRight") {
        if (state.phase === "running" || state.phase === "paused") {
          event.preventDefault();
          nextSpeaker();
        }
      } else if (event.key === "r" || event.key === "R" || event.key === "к" || event.key === "К") {
        if (state.phase === "running" || state.phase === "paused") {
          event.preventDefault();
          resetStandup(false);
        }
      }
    });
  }

  /* ========================================================================
     Init
     ======================================================================== */
  loadPersistedState();
  bindEvents();
  render();
})();
