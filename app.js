(() => {
  const STORAGE_KEYS = {
    CUSTOM_QUESTIONS: 'uni_lernapp_custom_questions_v2',
    PROGRESS: 'uni_lernapp_progress_v2',
    THEME: 'uni_lernapp_theme_v2'
  };

  let allQuestions = [];
  let progressMap = {};
  let currentFilter = { subject: 'ALL', chapter: 'ALL' };

  let session = {
    active: false,
    mode: 'quick5', // 'quick5' | 'quick10' | 'important' | 'chapter' | 'errors' | 'exam'
    questions: [],
    index: 0,
    score: 0,
    selectedIndices: new Set(),
    answeredCurrent: false,
    startTime: 0,
    timerId: null,
    remainingSeconds: 0,
    passThreshold: 50,
    records: []
  };

  // --- Initialisierung ---
  document.addEventListener('DOMContentLoaded', async () => {
    initTheme();
    registerServiceWorker();
    loadLocalProgress();
    await loadAllSubjects();
    bindEvents();
    populateFilters();
    updateDashboard();
  });

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // --- Helles Monet-Theme als Standard ---
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    applyTheme(saved === 'dark' ? 'dark' : 'light');
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#18222f' : '#f5f2e8');
    }
  }

  // --- Multi-Fach Loader (1 Datei pro Fach über data/subjects.json) ---
  async function loadAllSubjects() {
    const questionMap = new Map();

    try {
      const regRes = await fetch('./data/subjects.json', { cache: 'no-cache' });
      if (regRes.ok) {
        const subjectEntries = await regRes.json();
        if (Array.isArray(subjectEntries)) {
          const results = await Promise.allSettled(
            subjectEntries.map(async (entry) => {
              const filePath = entry.file.startsWith('./') ? entry.file : `./${entry.file}`;
              const res = await fetch(filePath, { cache: 'no-cache' });
              if (!res.ok) return [];
              const data = await res.json();
              const fallbackSubject = data.subject || entry.name || 'Allgemein';
              const list = Array.isArray(data) ? data : (data.questions || []);
              return list.map((q) => normalizeQuestion(q, fallbackSubject));
            })
          );

          results.forEach((r) => {
            if (r.status === 'fulfilled') {
              r.value.forEach((q) => {
                if (q && q.id) questionMap.set(q.id, q);
              });
            }
          });
        }
      }
    } catch (_) {
      // Offline-Fallback via Service Worker & localStorage
    }

    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CUSTOM_QUESTIONS);
      if (raw) {
        const customQuestions = JSON.parse(raw);
        customQuestions.forEach((q) => {
          if (q && q.id) questionMap.set(q.id, normalizeQuestion(q, q.subject));
        });
      }
    } catch (_) {}

    allQuestions = Array.from(questionMap.values());
  }

  function normalizeQuestion(q, fallbackSubject = 'Allgemein') {
    const type = q.type || 'single';
    let options = Array.isArray(q.options) ? [...q.options] : [];
    let correct = Array.isArray(q.correct) ? [...q.correct] : [];

    if (type === 'boolean') {
      options = ['Wahr', 'Falsch'];
      if (typeof q.answer === 'boolean') {
        correct = [q.answer ? 0 : 1];
      }
    }

    return {
      id: String(q.id),
      subject: q.subject || fallbackSubject || 'Allgemein',
      chapter: q.chapter || 'Allgemein',
      type, // 'single' | 'multiple' | 'boolean' | 'numeric' | 'code'
      important: Boolean(q.important),
      question: q.question || '',
      code: q.code || '',
      solutionCode: q.solutionCode || '',
      image: q.image || '',
      options,
      correct,
      answer: typeof q.answer === 'number' ? q.answer : parseFloat(q.answer),
      tolerance: typeof q.tolerance === 'number' ? q.tolerance : 0.01,
      unit: q.unit || '',
      explanation: q.explanation || 'Keine Erklärung hinterlegt.'
    };
  }

  // --- Lernfortschritt (Leitner-Boxen) ---
  function loadLocalProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.PROGRESS);
      progressMap = raw ? JSON.parse(raw) : {};
    } catch (_) {
      progressMap = {};
    }
  }

  function saveLocalProgress() {
    localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(progressMap));
  }

  function getProgress(qId) {
    return progressMap[qId] || {
      box: 0,
      streak: 0,
      inErrorPool: false,
      attempts: 0,
      correctCount: 0
    };
  }

  function recordQuestionResult(qId, isCorrect) {
    const prev = getProgress(qId);
    const next = { ...prev, attempts: prev.attempts + 1 };

    if (isCorrect) {
      next.correctCount += 1;
      next.streak += 1;
      next.inErrorPool = false;
      next.box = next.streak >= 2 ? 2 : 1;
    } else {
      next.streak = 0;
      next.inErrorPool = true;
      next.box = 1;
    }

    progressMap[qId] = next;
    saveLocalProgress();
  }

  // --- Filter & Dashboard ---
  function populateFilters() {
    const subjectSel = document.getElementById('select-subject');
    const exportSel = document.getElementById('export-subject-select');
    const subjects = [...new Set(allQuestions.map((q) => q.subject))].sort((a, b) =>
      a.localeCompare(b, 'de')
    );

    subjectSel.innerHTML = '<option value="ALL">Alle Fächer</option>';
    exportSel.innerHTML = '';

    subjects.forEach((subj) => {
      const opt = document.createElement('option');
      opt.value = subj;
      opt.textContent = subj;
      subjectSel.appendChild(opt);

      const expOpt = document.createElement('option');
      expOpt.value = subj;
      expOpt.textContent = subj;
      exportSel.appendChild(expOpt);
    });

    if (subjects.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Keine Fächer geladen';
      exportSel.appendChild(opt);
    }

    if (subjects.includes(currentFilter.subject)) {
      subjectSel.value = currentFilter.subject;
    } else {
      currentFilter.subject = 'ALL';
    }

    populateChapterFilter();
  }

  function populateChapterFilter() {
    const chapterSel = document.getElementById('select-chapter');
    const filteredBySubject =
      currentFilter.subject === 'ALL'
        ? allQuestions
        : allQuestions.filter((q) => q.subject === currentFilter.subject);

    const chapters = [...new Set(filteredBySubject.map((q) => q.chapter))].sort((a, b) =>
      a.localeCompare(b, 'de', { numeric: true })
    );

    chapterSel.innerHTML = '<option value="ALL">Alle Kapitel</option>';
    chapters.forEach((ch) => {
      const opt = document.createElement('option');
      opt.value = ch;
      opt.textContent = ch;
      chapterSel.appendChild(opt);
    });

    if (chapters.includes(currentFilter.chapter)) {
      chapterSel.value = currentFilter.chapter;
    } else {
      currentFilter.chapter = 'ALL';
    }
  }

  function getFilteredQuestions() {
    return allQuestions.filter((q) => {
      const matchSubj = currentFilter.subject === 'ALL' || q.subject === currentFilter.subject;
      const matchChap = currentFilter.chapter === 'ALL' || q.chapter === currentFilter.chapter;
      return matchSubj && matchChap;
    });
  }

  function updateDashboard() {
    const pool = getFilteredQuestions();
    let cNew = 0, cLearn = 0, cErr = 0, cMast = 0, cImp = 0;

    pool.forEach((q) => {
      const p = getProgress(q.id);
      if (q.important) cImp++;
      if (p.inErrorPool) cErr++;
      if (p.box === 0) cNew++;
      else if (p.box === 1) cLearn++;
      else if (p.box === 2) cMast++;
    });

    document.getElementById('count-new').textContent = cNew;
    document.getElementById('count-learning').textContent = cLearn;
    document.getElementById('count-error').textContent = cErr;
    document.getElementById('count-mastered').textContent = cMast;

    const pct = pool.length ? Math.round((cMast / pool.length) * 100) : 0;
    document.getElementById('home-progress-fill').style.width = `${pct}%`;

    const impSub = document.getElementById('important-mode-sub');
    if (impSub) {
      impSub.textContent =
        cImp > 0 ? `${cImp} als wichtig markierte Fragen` : 'Keine markierten Fragen in dieser Auswahl';
    }

    document.getElementById('error-mode-sub').textContent =
      cErr > 0 ? `${cErr} Frage(n) im Fehler-Pool` : 'Aktuell keine offenen Fehler';
  }

  // --- Session-Aufbau ---
  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function prioritizePool(pool) {
    const errors = shuffleArray(pool.filter((q) => getProgress(q.id).inErrorPool));
    const box1 = shuffleArray(pool.filter((q) => !getProgress(q.id).inErrorPool && getProgress(q.id).box === 1));
    const fresh = shuffleArray(pool.filter((q) => getProgress(q.id).box === 0));
    const mastered = shuffleArray(pool.filter((q) => getProgress(q.id).box === 2));
    return [...errors, ...box1, ...fresh, ...mastered];
  }

  function prepareQuestionInstance(q) {
    if (q.type === 'single' || q.type === 'multiple') {
      const indexed = q.options.map((text, origIdx) => ({
        text,
        isCorrect: q.correct.includes(origIdx)
      }));
      return { ...q, renderedOptions: shuffleArray(indexed) };
    }
    if (q.type === 'boolean') {
      return {
        ...q,
        renderedOptions: q.options.map((text, origIdx) => ({
          text,
          isCorrect: q.correct.includes(origIdx)
        }))
      };
    }
    return { ...q, renderedOptions: [] };
  }

  function startSession(mode, examConfig = null) {
    const basePool = getFilteredQuestions();
    if (basePool.length === 0) {
      showToast('Keine Fragen in dieser Auswahl vorhanden.');
      return;
    }

    let selected = [];

    if (mode === 'errors') {
      selected = shuffleArray(basePool.filter((q) => getProgress(q.id).inErrorPool));
      if (selected.length === 0) {
        showToast('Keine Fehlerfragen vorhanden – alles sitzt!');
        return;
      }
    } else if (mode === 'important') {
      const impPool = basePool.filter((q) => q.important);
      if (impPool.length === 0) {
        showToast('Keine als wichtig markierten Fragen in dieser Auswahl.');
        return;
      }
      const unmastered = impPool.filter((q) => getProgress(q.id).box < 2);
      selected = prioritizePool(unmastered.length > 0 ? unmastered : impPool);
    } else if (mode === 'chapter') {
      const unmastered = basePool.filter((q) => getProgress(q.id).box < 2);
      selected = prioritizePool(unmastered.length > 0 ? unmastered : basePool);
    } else if (mode === 'quick5' || mode === 'quick10') {
      const limit = mode === 'quick5' ? 5 : 10;
      selected = prioritizePool(basePool).slice(0, limit);
    } else if (mode === 'exam') {
      const count = Math.min(examConfig.count, basePool.length);
      selected = shuffleArray(basePool).slice(0, count);
    }

    session = {
      active: true,
      mode,
      questions: selected.map(prepareQuestionInstance),
      index: 0,
      score: 0,
      selectedIndices: new Set(),
      answeredCurrent: false,
      startTime: Date.now(),
      timerId: null,
      remainingSeconds: examConfig ? examConfig.minutes * 60 : 0,
      passThreshold: examConfig ? examConfig.passThreshold : 50,
      records: []
    };

    document.getElementById('bottom-nav').classList.add('hidden');
    switchView('view-quiz');

    if (mode === 'exam') {
      startExamTimer();
    } else {
      document.getElementById('exam-timer').classList.add('hidden');
    }

    renderCurrentQuestion();
  }

  function startExamTimer() {
    const timerEl = document.getElementById('exam-timer');
    timerEl.classList.remove('hidden', 'urgent');
    updateTimerDisplay();

    session.timerId = setInterval(() => {
      session.remainingSeconds -= 1;
      updateTimerDisplay();
      if (session.remainingSeconds <= 60) {
        timerEl.classList.add('urgent');
      }
      if (session.remainingSeconds <= 0) {
        clearInterval(session.timerId);
        showToast('Zeit abgelaufen!');
        finishSession();
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    const mins = Math.max(0, Math.floor(session.remainingSeconds / 60));
    const secs = Math.max(0, session.remainingSeconds % 60);
    document.getElementById('exam-timer').textContent =
      `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // --- Frage rendern ---
  function renderCurrentQuestion() {
    const q = session.questions[session.index];
    const total = session.questions.length;
    const isLast = session.index + 1 >= total;
    session.selectedIndices.clear();
    session.answeredCurrent = false;

    document.getElementById('quiz-progress-text').textContent = `Frage ${session.index + 1} / ${total}`;
    document.getElementById('quiz-progress-fill').style.width = `${(session.index / total) * 100}%`;

    const p = getProgress(q.id);
    const badge = document.getElementById('quiz-box-badge');
    if (session.mode === 'exam') badge.textContent = 'Prüfung';
    else if (p.inErrorPool) badge.textContent = 'Fehler-Pool';
    else if (p.box === 2) badge.textContent = 'Gemeistert';
    else if (p.box === 1) badge.textContent = 'Box 1';
    else badge.textContent = 'Neu';

    document.getElementById('q-chapter-tag').textContent = `${q.subject} · ${q.chapter}`;

    const typeLabels = {
      single: 'Single-Choice',
      multiple: 'Multiple-Select (mehrere richtig)',
      boolean: 'Wahr / Falsch',
      numeric: 'Rechen-Kurzfrage',
      code: 'Code-Aufgabe (Selbstkontrolle)'
    };
    document.getElementById('q-type-tag').textContent = typeLabels[q.type] || 'Frage';
    document.getElementById('q-important-tag').classList.toggle('hidden', !q.important);

    document.getElementById('q-text').innerHTML = formatRichText(q.question);

    const codeEl = document.getElementById('q-code');
    if (q.code) {
      codeEl.classList.remove('hidden');
      codeEl.querySelector('code').textContent = q.code;
    } else {
      codeEl.classList.add('hidden');
    }

    const imgEl = document.getElementById('q-image');
    if (q.image) {
      imgEl.src = q.image;
      imgEl.classList.remove('hidden');
    } else {
      imgEl.classList.add('hidden');
    }

    const optContainer = document.getElementById('options-container');
    const numContainer = document.getElementById('numeric-container');
    const codeTaskContainer = document.getElementById('code-task-container');
    const codeSolutionWrapper = document.getElementById('code-solution-wrapper');
    const revealBar = document.getElementById('reveal-bar');
    const revealBtn = document.getElementById('btn-reveal-answer');
    const feedbackBox = document.getElementById('feedback-box');
    const submitBtn = document.getElementById('btn-submit-answer');
    const nextBtn = document.getElementById('btn-next-question');
    const selfGradeBox = document.getElementById('code-self-grade');

    // Reset aller Bereiche
    optContainer.classList.add('hidden');
    numContainer.classList.add('hidden');
    codeTaskContainer.classList.add('hidden');
    codeSolutionWrapper.classList.add('hidden');
    feedbackBox.classList.add('hidden');
    submitBtn.classList.add('hidden');
    nextBtn.classList.add('hidden');
    selfGradeBox.classList.add('hidden');
    revealBar.classList.add('hidden');

    if (q.type === 'code') {
      // Code-Aufgabe: kein Multiple Choice, nur Angabe + Button zum Einblenden der Lösung
      codeTaskContainer.classList.remove('hidden');
      document.getElementById('code-task-hint').classList.remove('hidden');
      document.getElementById('q-solution-code').querySelector('code').textContent = q.solutionCode;
      revealBtn.textContent = '💡 Lösung & Erklärung anzeigen';
      revealBar.classList.remove('hidden');
    } else if (q.type === 'numeric') {
      numContainer.classList.remove('hidden');
      const numInput = document.getElementById('numeric-input');
      numInput.value = '';
      numInput.disabled = false;
      document.getElementById('numeric-unit').textContent = q.unit || '';
      document.getElementById('numeric-hint').textContent =
        q.tolerance ? `Toleranz: ±${String(q.tolerance).replace('.', ',')}` : '';
      submitBtn.classList.remove('hidden');
      submitBtn.textContent = session.mode === 'exam'
        ? (isLast ? 'Prüfung abgeben' : 'Weiter →')
        : 'Antwort prüfen';

      if (session.mode !== 'exam') {
        revealBtn.textContent = '💡 Antwort & Erklärung anzeigen';
        revealBar.classList.remove('hidden');
      }
    } else {
      optContainer.classList.remove('hidden');
      optContainer.innerHTML = '';

      const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
      q.renderedOptions.forEach((opt, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'option-btn';
        btn.dataset.idx = idx;
        btn.innerHTML = `
          <span class="option-key">${q.type === 'boolean' ? (idx === 0 ? 'W' : 'F') : (letters[idx] || idx + 1)}</span>
          <span class="option-content">${formatRichText(opt.text)}</span>
        `;
        btn.addEventListener('click', () => handleOptionClick(idx));
        optContainer.appendChild(btn);
      });

      if (q.type === 'multiple' || session.mode === 'exam') {
        submitBtn.classList.remove('hidden');
        submitBtn.textContent = session.mode === 'exam'
          ? (isLast ? 'Prüfung abgeben' : 'Weiter →')
          : 'Antwort prüfen';
      }

      // Kleiner Button für direkte Antwort + Erklärung (in allen Lernmodi)
      if (session.mode !== 'exam') {
        revealBtn.textContent = '💡 Antwort & Erklärung anzeigen';
        revealBar.classList.remove('hidden');
      }
    }

    renderMath(document.getElementById('view-quiz'));
  }

  function handleOptionClick(idx) {
    if (session.answeredCurrent) return;
    const q = session.questions[session.index];

    if (q.type === 'single' || q.type === 'boolean') {
      session.selectedIndices.clear();
      session.selectedIndices.add(idx);

      if (session.mode === 'exam') {
        document.querySelectorAll('#options-container .option-btn').forEach((btn, i) => {
          btn.classList.toggle('selected', i === idx);
        });
      } else {
        evaluateCurrentQuestion();
      }
    } else if (q.type === 'multiple') {
      if (session.selectedIndices.has(idx)) {
        session.selectedIndices.delete(idx);
      } else {
        session.selectedIndices.add(idx);
      }
      document.querySelectorAll('#options-container .option-btn').forEach((btn, i) => {
        btn.classList.toggle('selected', session.selectedIndices.has(i));
      });
    }
  }

  // --- Kleiner Button: Antwort & Erklärung direkt anzeigen ---
  function handleRevealAnswer() {
    if (session.answeredCurrent) return;
    const q = session.questions[session.index];
    const revealBar = document.getElementById('reveal-bar');
    const fbBox = document.getElementById('feedback-box');
    const fbStatus = document.getElementById('feedback-status');
    const fbText = document.getElementById('feedback-explanation');

    revealBar.classList.add('hidden');

    if (q.type === 'code') {
      document.getElementById('code-task-hint').classList.add('hidden');
      document.getElementById('code-solution-wrapper').classList.remove('hidden');
      fbBox.classList.remove('hidden', 'is-correct', 'is-wrong', 'is-info');
      fbBox.classList.add('is-info');
      fbStatus.textContent = '💡 Erklärung zur Musterlösung';
      fbText.innerHTML = formatRichText(q.explanation);
      document.getElementById('code-self-grade').classList.remove('hidden');
      renderMath(document.getElementById('view-quiz'));
      return;
    }

    // Multiple Choice / Numeric: richtige Antwort grün markieren & Erklärung einblenden
    let correctAnswerText = '';
    if (q.type === 'numeric') {
      document.getElementById('numeric-input').disabled = true;
      correctAnswerText = `${String(q.answer).replace('.', ',')} ${q.unit}`.trim();
    } else {
      const correctIndices = q.renderedOptions
        .map((o, i) => (o.isCorrect ? i : -1))
        .filter((i) => i !== -1);
      correctAnswerText = correctIndices.map((i) => q.renderedOptions[i].text).join('; ');

      document.querySelectorAll('#options-container .option-btn').forEach((btn, i) => {
        btn.disabled = true;
        if (q.renderedOptions[i].isCorrect) {
          btn.classList.add('correct');
        }
      });
    }

    session.answeredCurrent = true;
    // Wer spickt, bekommt die Frage im Fehler-Pool zum späteren Wiederholen
    recordQuestionResult(q.id, false);
    session.records.push({
      question: q,
      isCorrect: false,
      userAnswerText: 'Antwort eingeblendet',
      correctAnswerText
    });

    document.getElementById('btn-submit-answer').classList.add('hidden');
    const nextBtn = document.getElementById('btn-next-question');
    nextBtn.classList.remove('hidden');
    nextBtn.textContent =
      session.index + 1 >= session.questions.length ? 'Auswertung anzeigen' : 'Nächste Frage →';

    fbBox.classList.remove('hidden', 'is-correct', 'is-wrong', 'is-info');
    fbBox.classList.add('is-info');
    fbStatus.innerHTML = `💡 Musterlösung &amp; Erklärung (im Fehler-Pool zum Üben vorgemerkt)`;
    fbText.innerHTML = formatRichText(q.explanation);

    renderMath(fbBox);
  }

  function handleCodeSelfGrade(isCorrect) {
    if (session.answeredCurrent) return;
    const q = session.questions[session.index];

    session.answeredCurrent = true;
    if (isCorrect) session.score += 1;
    recordQuestionResult(q.id, isCorrect);

    session.records.push({
      question: q,
      isCorrect,
      userAnswerText: isCorrect ? 'Code-Lösung gewusst' : 'Code-Lösung noch üben',
      correctAnswerText: 'Siehe Musterlösung'
    });

    advanceQuestion();
  }

  function evaluateCurrentQuestion() {
    if (session.answeredCurrent) return;
    const q = session.questions[session.index];
    let isCorrect = false;
    let userAnswerText = '';
    let correctAnswerText = '';

    if (q.type === 'numeric') {
      const raw = document.getElementById('numeric-input').value.trim().replace(',', '.');
      if (!raw) {
        showToast('Bitte gib einen Zahlenwert ein.');
        return;
      }
      const val = parseFloat(raw);
      if (Number.isNaN(val)) {
        showToast('Ungültige Zahl.');
        return;
      }
      isCorrect = Math.abs(val - q.answer) <= q.tolerance;
      userAnswerText = `${raw.replace('.', ',')} ${q.unit}`.trim();
      correctAnswerText = `${String(q.answer).replace('.', ',')} ${q.unit}`.trim();
      document.getElementById('numeric-input').disabled = true;
    } else {
      if (session.selectedIndices.size === 0) {
        showToast('Bitte wähle mindestens eine Antwort aus.');
        return;
      }
      const correctIndices = q.renderedOptions
        .map((o, i) => (o.isCorrect ? i : -1))
        .filter((i) => i !== -1);

      isCorrect =
        session.selectedIndices.size === correctIndices.length &&
        correctIndices.every((i) => session.selectedIndices.has(i));

      userAnswerText = [...session.selectedIndices].map((i) => q.renderedOptions[i].text).join('; ');
      correctAnswerText = correctIndices.map((i) => q.renderedOptions[i].text).join('; ');

      if (session.mode !== 'exam') {
        document.querySelectorAll('#options-container .option-btn').forEach((btn, i) => {
          btn.disabled = true;
          const optCorrect = q.renderedOptions[i].isCorrect;
          const wasPicked = session.selectedIndices.has(i);
          if (optCorrect && wasPicked) btn.classList.add('correct');
          else if (!optCorrect && wasPicked) btn.classList.add('wrong');
          else if (optCorrect && !wasPicked) btn.classList.add('missed');
        });
      }
    }

    session.answeredCurrent = true;
    if (isCorrect) session.score += 1;
    recordQuestionResult(q.id, isCorrect);

    session.records.push({
      question: q,
      isCorrect,
      userAnswerText,
      correctAnswerText
    });

    if (session.mode === 'exam') {
      advanceQuestion();
      return;
    }

    document.getElementById('reveal-bar').classList.add('hidden');
    document.getElementById('btn-submit-answer').classList.add('hidden');
    const nextBtn = document.getElementById('btn-next-question');
    nextBtn.classList.remove('hidden');
    nextBtn.textContent =
      session.index + 1 >= session.questions.length ? 'Auswertung anzeigen' : 'Nächste Frage →';

    const fbBox = document.getElementById('feedback-box');
    const fbStatus = document.getElementById('feedback-status');
    const fbText = document.getElementById('feedback-explanation');

    fbBox.classList.remove('hidden', 'is-correct', 'is-wrong', 'is-info');
    fbBox.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
    fbStatus.innerHTML = isCorrect
      ? '✓ Richtig!'
      : `✕ Leider falsch`;
    fbText.innerHTML = formatRichText(q.explanation);

    renderMath(fbBox);
  }

  function advanceQuestion() {
    if (session.index + 1 < session.questions.length) {
      session.index += 1;
      renderCurrentQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      finishSession();
    }
  }

  function finishSession() {
    if (session.timerId) {
      clearInterval(session.timerId);
      session.timerId = null;
    }
    session.active = false;
    document.getElementById('exam-timer').classList.add('hidden');
    document.getElementById('bottom-nav').classList.remove('hidden');

    const total = session.questions.length;
    const answeredCount = session.records.length;
    const pct = total > 0 ? Math.round((session.score / total) * 100) : 0;
    const elapsedSec = Math.round((Date.now() - session.startTime) / 1000);
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;

    document.getElementById('res-score').textContent = `${session.score} / ${total}`;
    document.getElementById('res-percent').textContent = `${pct} %`;
    document.getElementById('res-time').textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    const badge = document.getElementById('result-badge');
    const title = document.getElementById('result-title');
    const sub = document.getElementById('result-subtitle');

    badge.className = 'result-pill';
    if (session.mode === 'exam') {
      const passed = pct >= session.passThreshold;
      badge.classList.add(passed ? 'passed' : 'failed');
      badge.textContent = passed
        ? `BESTANDEN (ab ${session.passThreshold} %)`
        : `NICHT BESTANDEN (Ziel: ${session.passThreshold} %)`;
      title.textContent = passed ? 'Prüfung erfolgreich!' : 'Noch nicht bestanden';
      sub.textContent = `${answeredCount} von ${total} Fragen beantwortet.`;
    } else {
      badge.textContent = 'Lernrunde abgeschlossen';
      title.textContent = pct >= 80 ? 'Stark gemacht!' : 'Guter Durchgang!';
      sub.textContent = 'Dein Leitner-Fortschritt wurde lokal gespeichert.';
    }

    const wrongCount = session.records.filter((r) => !r.isCorrect).length;
    document.getElementById('btn-retry-errors').classList.toggle('hidden', wrongCount === 0);

    const reviewSection = document.getElementById('exam-review-section');
    const reviewList = document.getElementById('exam-review-list');
    if (session.records.length > 0) {
      reviewSection.classList.remove('hidden');
      reviewList.innerHTML = session.records
        .map((rec, idx) => {
          const codeBlockHtml = rec.question.type === 'code' && rec.question.solutionCode
            ? `<pre class="code-block solution-code" style="margin-top:8px;"><code>${escapeHtml(rec.question.solutionCode)}</code></pre>`
            : '';
          return `
            <div class="review-item ${rec.isCorrect ? '' : 'wrong'}">
              <div style="font-weight:700; margin-bottom:4px;">
                ${rec.isCorrect ? '✓' : '✕'} Frage ${idx + 1}: ${formatRichText(rec.question.question)}
              </div>
              <div class="muted-text" style="margin-bottom:6px;">
                Deine Antwort: <strong>${formatRichText(rec.userAnswerText)}</strong><br/>
                ${rec.isCorrect || rec.question.type === 'code' ? '' : `Richtige Antwort: <strong>${formatRichText(rec.correctAnswerText)}</strong>`}
              </div>
              ${codeBlockHtml}
              <div style="font-size:0.88rem;">${formatRichText(rec.question.explanation)}</div>
            </div>
          `;
        })
        .join('');
      renderMath(reviewList);
    } else {
      reviewSection.classList.add('hidden');
    }

    updateDashboard();
    switchView('view-result');
  }

  // --- Statistik ---
  function renderStatsView() {
    const total = allQuestions.length;
    let mastered = 0, attempts = 0;

    allQuestions.forEach((q) => {
      const p = getProgress(q.id);
      if (p.box === 2) mastered++;
      attempts += p.attempts;
    });

    document.getElementById('stats-overview').innerHTML = `
      <div class="result-stats-grid" style="margin:0;">
        <div class="stat-box">
          <span class="stat-val">${total}</span>
          <span class="stat-lbl">Fragen gesamt</span>
        </div>
        <div class="stat-box">
          <span class="stat-val" style="color:var(--success);">${mastered}</span>
          <span class="stat-lbl">Gemeistert</span>
        </div>
        <div class="stat-box">
          <span class="stat-val">${attempts}</span>
          <span class="stat-lbl">Antworten</span>
        </div>
      </div>
    `;

    const grouped = new Map();
    allQuestions.forEach((q) => {
      const key = `${q.subject} — ${q.chapter}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(q);
    });

    const listEl = document.getElementById('chapter-stats-list');
    listEl.innerHTML = '';
    grouped.forEach((qs, label) => {
      const m = qs.filter((q) => getProgress(q.id).box === 2).length;
      const pct = Math.round((m / qs.length) * 100);
      const card = document.createElement('div');
      card.className = 'chapter-stat-card';
      card.innerHTML = `
        <div class="chapter-stat-head">
          <span>${escapeHtml(label)}</span>
          <span>${m}/${qs.length} (${pct} %)</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>
      `;
      listEl.appendChild(card);
    });
  }

  // --- Import & Fach-Export ---
  function handleJsonImport(rawText) {
    const msgEl = document.getElementById('import-feedback');
    msgEl.classList.remove('hidden', 'error');

    try {
      const parsed = JSON.parse(rawText);
      const inputSubject = document.getElementById('import-default-subject').value.trim();
      const wrapperSubject = !Array.isArray(parsed) && parsed.subject ? parsed.subject : inputSubject;
      const list = Array.isArray(parsed) ? parsed : parsed.questions;

      if (!Array.isArray(list) || list.length === 0) {
        throw new Error('JSON muss ein Fach-Objekt {"subject": "...", "questions": [...]} oder ein Fragen-Array sein.');
      }

      let customList = [];
      try {
        const existing = localStorage.getItem(STORAGE_KEYS.CUSTOM_QUESTIONS);
        if (existing) customList = JSON.parse(existing);
      } catch (_) {}

      const customMap = new Map(customList.map((q) => [q.id, q]));
      let added = 0, updated = 0;

      list.forEach((item, idx) => {
        if (!item.question) throw new Error(`Frage #${idx + 1} hat keinen Fragetext.`);
        const id = item.id || `imp_${Date.now()}_${idx}`;
        const normalized = normalizeQuestion({ ...item, id }, wrapperSubject || 'Allgemein');
        if (customMap.has(id) || allQuestions.some((q) => q.id === id)) updated++;
        else added++;
        customMap.set(id, normalized);
      });

      localStorage.setItem(STORAGE_KEYS.CUSTOM_QUESTIONS, JSON.stringify(Array.from(customMap.values())));
      loadAllSubjects().then(() => {
        populateFilters();
        updateDashboard();
      });

      msgEl.textContent = `✓ Import erfolgreich: ${added} neu, ${updated} aktualisiert.`;
      document.getElementById('json-textarea').value = '';
    } catch (err) {
      msgEl.classList.add('error');
      msgEl.textContent = `Fehler beim Import: ${err.message}`;
    }
  }

  function exportSingleSubjectFile(subjectName) {
    if (!subjectName) {
      showToast('Kein Fach zum Exportieren vorhanden.');
      return;
    }
    const questions = allQuestions
      .filter((q) => q.subject === subjectName)
      .map((q) => {
        const clean = {
          id: q.id,
          chapter: q.chapter,
          type: q.type,
          question: q.question
        };
        if (q.important) clean.important = true;
        if (q.code) clean.code = q.code;
        if (q.image) clean.image = q.image;
        if (q.type === 'code') {
          clean.solutionCode = q.solutionCode;
        } else if (q.type === 'single' || q.type === 'multiple') {
          clean.options = q.options;
          clean.correct = q.correct;
        } else if (q.type === 'boolean') {
          clean.answer = q.correct.includes(0);
        } else if (q.type === 'numeric') {
          clean.answer = q.answer;
          clean.tolerance = q.tolerance;
          if (q.unit) clean.unit = q.unit;
        }
        clean.explanation = q.explanation;
        return clean;
      });

    const slug = subjectName
      .toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');

    downloadJson(`${slug || 'fach'}.json`, { subject: subjectName, questions });
  }

  function downloadJson(filename, dataObj) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- Navigation & Events ---
  function switchView(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.getElementById(viewId).classList.add('active');

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.target === viewId);
    });

    if (viewId === 'view-stats') renderStatsView();
    if (viewId === 'view-home') updateDashboard();
  }

  function bindEvents() {
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.getElementById('brand-home').addEventListener('click', () => {
      if (!session.active) switchView('view-home');
    });

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.target));
    });

    document.getElementById('select-subject').addEventListener('change', (e) => {
      currentFilter.subject = e.target.value;
      populateChapterFilter();
      updateDashboard();
    });

    document.getElementById('select-chapter').addEventListener('change', (e) => {
      currentFilter.chapter = e.target.value;
      updateDashboard();
    });

    document.querySelectorAll('.mode-card[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => startSession(btn.dataset.mode));
    });

    // Prüfungs-Modal
    const examModal = document.getElementById('exam-modal');
    document.getElementById('open-exam-modal').addEventListener('click', () => {
      if (getFilteredQuestions().length === 0) {
        showToast('Keine Fragen in dieser Auswahl.');
        return;
      }
      examModal.classList.remove('hidden');
    });
    document.getElementById('btn-cancel-exam').addEventListener('click', () => examModal.classList.add('hidden'));
    document.getElementById('close-exam-backdrop').addEventListener('click', () => examModal.classList.add('hidden'));
    document.getElementById('btn-start-exam').addEventListener('click', () => {
      examModal.classList.add('hidden');
      startSession('exam', {
        count: parseInt(document.getElementById('exam-count').value, 10),
        minutes: parseInt(document.getElementById('exam-minutes').value, 10),
        passThreshold: parseInt(document.getElementById('exam-pass').value, 10)
      });
    });

    // Quiz-Steuerung
    document.getElementById('btn-submit-answer').addEventListener('click', evaluateCurrentQuestion);
    document.getElementById('btn-next-question').addEventListener('click', advanceQuestion);
    document.getElementById('btn-reveal-answer').addEventListener('click', handleRevealAnswer);
    document.getElementById('btn-code-correct').addEventListener('click', () => handleCodeSelfGrade(true));
    document.getElementById('btn-code-wrong').addEventListener('click', () => handleCodeSelfGrade(false));

    document.getElementById('numeric-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (!session.answeredCurrent) evaluateCurrentQuestion();
        else advanceQuestion();
      }
    });

    document.getElementById('quit-session').addEventListener('click', () => {
      if (session.records.length > 0) finishSession();
      else {
        if (session.timerId) clearInterval(session.timerId);
        session.active = false;
        document.getElementById('exam-timer').classList.add('hidden');
        document.getElementById('bottom-nav').classList.remove('hidden');
        switchView('view-home');
      }
    });

    document.getElementById('btn-back-home').addEventListener('click', () => switchView('view-home'));
    document.getElementById('btn-retry-errors').addEventListener('click', () => startSession('errors'));

    // Import & Backup
    document.getElementById('btn-import-json').addEventListener('click', () => {
      const txt = document.getElementById('json-textarea').value.trim();
      if (txt) handleJsonImport(txt);
    });

    document.getElementById('json-file-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => handleJsonImport(reader.result);
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('btn-export-subject').addEventListener('click', () => {
      const selected = document.getElementById('export-subject-select').value;
      exportSingleSubjectFile(selected);
    });

    document.getElementById('btn-export-progress').addEventListener('click', () => {
      downloadJson('lernstand_backup.json', progressMap);
    });

    document.getElementById('progress-file-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(reader.result);
          if (typeof data !== 'object' || Array.isArray(data)) throw new Error('Ungültiges Backup-Format');
          progressMap = data;
          saveLocalProgress();
          updateDashboard();
          showToast('Lernstand erfolgreich wiederhergestellt!');
        } catch (err) {
          showToast(`Fehler: ${err.message}`);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('btn-reset-progress').addEventListener('click', () => {
      if (confirm('Wirklich deinen gesamten Lernfortschritt zurücksetzen?')) {
        progressMap = {};
        saveLocalProgress();
        updateDashboard();
        showToast('Lernfortschritt zurückgesetzt.');
      }
    });
  }

  // --- Hilfsfunktionen ---
  function renderMath(container) {
    if (typeof renderMathInElement === 'function' && container) {
      renderMathInElement(container, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true }
        ],
        throwOnError: false
      });
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatRichText(str) {
    return escapeHtml(str)
      .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br/>');
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }
})();
