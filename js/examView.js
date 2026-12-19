(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});

  var QUESTION_PRESETS = [10, 20, 40, 50];
  var TIME_PRESETS = [15, 30, 45, 60];
  var DEFAULT_MINUTES = 30;
  var MIN_CUSTOM_MINUTES = 1;
  var MAX_CUSTOM_MINUTES = 180;

  var activeState = null;
  var renderToken = 0;

  function getModules() {
    return {
      Storage: QuizApp.Storage,
      DataLoader: QuizApp.DataLoader,
      Engine: QuizApp.Engine,
      App: QuizApp.App
    };
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function createIcon(type) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    function addPath(d) {
      var p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }

    function addCircle(cx, cy, r) {
      var c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', String(cx));
      c.setAttribute('cy', String(cy));
      c.setAttribute('r', String(r));
      svg.appendChild(c);
    }

    function addPolyline(points) {
      var pl = document.createElementNS(ns, 'polyline');
      pl.setAttribute('points', points);
      svg.appendChild(pl);
    }

    function addLine(x1, y1, x2, y2) {
      var l = document.createElementNS(ns, 'line');
      l.setAttribute('x1', String(x1));
      l.setAttribute('y1', String(y1));
      l.setAttribute('x2', String(x2));
      l.setAttribute('y2', String(y2));
      svg.appendChild(l);
    }

    if (type === 'clock') {
      addCircle(12, 12, 10);
      addPolyline('12 6 12 12 16 14');
    } else if (type === 'grid') {
      addPath('M3 3h7v7H3z');
      addPath('M14 3h7v7h-7z');
      addPath('M14 14h7v7h-7z');
      addPath('M3 14h7v7H3z');
    } else if (type === 'close') {
      addLine(18, 6, 6, 18);
      addLine(6, 6, 18, 18);
    } else if (type === 'flag') {
      addPath('M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z');
      addLine(4, 22, 4, 15);
    } else if (type === 'bookmark') {
      addPath('M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z');
    } else if (type === 'prev') {
      addLine(19, 12, 5, 12);
      addPolyline('12 19 5 12 12 5');
    } else if (type === 'next') {
      addLine(5, 12, 19, 12);
      addPolyline('12 5 19 12 12 19');
    }

    return svg;
  }

  function clearTimer() {
    if (activeState && activeState.timerId !== null) {
      clearInterval(activeState.timerId);
      activeState.timerId = null;
    }
  }

  function detachGlobalListeners() {
    if (activeState && activeState.keydownHandler) {
      document.removeEventListener('keydown', activeState.keydownHandler);
      activeState.keydownHandler = null;
    }
  }

  function cleanup() {
    renderToken += 1;
    clearTimer();
    detachGlobalListeners();
    var App = getModules().App;
    if (App && typeof App.dismissConfirm === 'function') {
      App.dismissConfirm();
    }
    activeState = null;
  }

  function formatDateTime(isoString) {
    if (!isoString) return '';
    try {
      var date = new Date(isoString);
      if (isNaN(date.getTime())) return String(isoString);
      var dd = String(date.getDate()).padStart(2, '0');
      var mm = String(date.getMonth() + 1).padStart(2, '0');
      var yyyy = date.getFullYear();
      var hh = String(date.getHours()).padStart(2, '0');
      var min = String(date.getMinutes()).padStart(2, '0');
      return dd + '/' + mm + '/' + yyyy + ' ' + hh + ':' + min;
    } catch (e) {
      return String(isoString);
    }
  }

  function clampCustomMinutes(rawValue) {
    if (rawValue === null || rawValue === undefined) {
      return DEFAULT_MINUTES;
    }
    var trimmed = String(rawValue).trim();
    if (!trimmed) {
      return DEFAULT_MINUTES;
    }
    var parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return DEFAULT_MINUTES;
    }
    var intVal = Math.round(parsed);
    if (intVal < MIN_CUSTOM_MINUTES) return MIN_CUSTOM_MINUTES;
    if (intVal > MAX_CUSTOM_MINUTES) return MAX_CUSTOM_MINUTES;
    return intVal;
  }

  function renderLoading(container, message) {
    container.textContent = '';
    var box = el('div', 'loading-state');
    var spinner = el('div', 'spinner');
    spinner.setAttribute('aria-hidden', 'true');
    var text = el('p', 'text-secondary', message || 'Đang tải bộ câu hỏi ôn thi...');
    box.appendChild(spinner);
    box.appendChild(text);
    container.appendChild(box);
  }

  function renderError(container, message, onRetry) {
    var App = getModules().App;
    container.textContent = '';
    var box = el('div', 'error-banner');
    var title = el('h2', 'card-title', 'Không thể tải dữ liệu ôn thi');
    var msg = el(
      'p',
      'text-secondary',
      message || 'Đã xảy ra lỗi khi tải ngân hàng câu hỏi.'
    );
    var actions = el('div', 'row-wrap');

    if (typeof onRetry === 'function') {
      var retryBtn = el('button', 'btn btn-primary', 'Thử lại');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', onRetry);
      actions.appendChild(retryBtn);
    }

    var homeBtn = el('button', 'btn btn-outline', 'Về Trang chủ');
    homeBtn.type = 'button';
    homeBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('home');
      }
    });
    actions.appendChild(homeBtn);

    box.appendChild(title);
    box.appendChild(msg);
    box.appendChild(actions);
    container.appendChild(box);
  }

  function collectTopicGroups(questions) {
    var groups = [];
    var byTopic = new Map();
    for (var i = 0; i < questions.length; i += 1) {
      var topic = (questions[i] && questions[i].topic) ? questions[i].topic : 'Kiến thức chung';
      if (!byTopic.has(topic)) {
        var entry = { topic: topic, count: 0 };
        byTopic.set(topic, entry);
        groups.push(entry);
      }
      byTopic.get(topic).count += 1;
    }
    return groups;
  }

  function getScopedQuestions(state, allQuestions) {
    if (state.scopeMode !== 'chapter') {
      return allQuestions;
    }
    var selected = state.selectedTopics;
    if (!selected || selected.size === 0) {
      return [];
    }
    return allQuestions.filter(function (q) {
      var t = (q && q.topic) ? q.topic : 'Kiến thức chung';
      return selected.has(t);
    });
  }

  function buildScopeLabel(state) {
    if (state.scopeMode !== 'chapter') {
      return 'Thi tất cả';
    }
    var selected = state.selectedTopics ? Array.from(state.selectedTopics) : [];
    if (selected.length === 1) {
      return selected[0];
    }
    if (selected.length > 1) {
      return selected.length + ' chương đã chọn';
    }
    return 'Kiểm tra theo chương';
  }

  function startCustomExamSession(state, sourceQuestions, durationMinutes, scopeLabel) {
    var modules = getModules();
    var Engine = modules.Engine;
    var App = modules.App;

    if (!Array.isArray(sourceQuestions) || sourceQuestions.length === 0) {
      if (App && typeof App.showToast === 'function') {
        App.showToast('Không có câu hỏi để bắt đầu bài thi.', 'error');
      }
      return;
    }

    if (!Engine || typeof Engine.prepareExamQuestions !== 'function') {
      if (App && typeof App.showToast === 'function') {
        App.showToast('Mô-đun tạo đề thi chưa sẵn sàng.', 'error');
      }
      return;
    }

    var examQuestions = Engine.prepareExamQuestions(sourceQuestions, sourceQuestions.length);
    if (!Array.isArray(examQuestions) || examQuestions.length === 0) {
      if (App && typeof App.showToast === 'function') {
        App.showToast('Không thể khởi tạo danh sách câu hỏi cho bài thi.', 'error');
      }
      return;
    }

    var mins = clampCustomMinutes(durationMinutes);
    var limitSec = mins * 60;
    var now = Date.now();

    state.phase = 'active';
    state.isHistoryDetail = false;
    state.historyEntryDate = '';
    state.scopeLabel = scopeLabel || '';
    state.examQuestions = examQuestions;
    state.userAnswers = {};
    state.markedIndices = new Set();
    state.currentIndex = 0;
    state.durationLimitSec = limitSec;
    state.startTime = now;
    state.endTime = now + limitSec * 1000;
    state.isSubmitted = false;
    state.isDrawerOpen = false;
    state.result = null;
    state.reviewFilter = 'all';

    renderActiveExamView(state);
  }

  function buildSourceQuestionsFromReviewItems(reviewItems, bank) {
    var items = Array.isArray(reviewItems) ? reviewItems : [];
    var bankMap = new Map();
    if (bank) {
      var allQs = Array.isArray(bank.questions) ? bank.questions : [];
      for (var b = 0; b < allQs.length; b += 1) {
        if (allQs[b] && allQs[b].id) bankMap.set(allQs[b].id, allQs[b]);
      }
      var sets = Array.isArray(bank.examSets) ? bank.examSets : [];
      for (var s = 0; s < sets.length; s += 1) {
        var sqs = Array.isArray(sets[s] && sets[s].questions) ? sets[s].questions : [];
        for (var j = 0; j < sqs.length; j += 1) {
          if (sqs[j] && sqs[j].id) bankMap.set(sqs[j].id, sqs[j]);
        }
      }
    }

    var seen = new Set();
    var out = [];
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (!item || item.isCorrect) continue;
      var qId = item.questionId || ('retry_' + i);
      if (seen.has(qId)) continue;
      seen.add(qId);

      if (item.questionId && bankMap.has(item.questionId)) {
        out.push(bankMap.get(item.questionId));
        continue;
      }

      if (Array.isArray(item.shuffledOptions) && item.shuffledOptions.length === 4) {
        var opts = {};
        var origAns = 'A';
        for (var o = 0; o < item.shuffledOptions.length; o += 1) {
          var so = item.shuffledOptions[o];
          var origKey = so.originalKey || so.key;
          opts[origKey] = so.text;
          if (so.key === item.correctDisplayKey) {
            origAns = origKey;
          }
        }
        if (opts.A && opts.B && opts.C && opts.D) {
          out.push({
            id: qId,
            question: item.question,
            options: opts,
            answer: origAns,
            explanation: item.explanation || '',
            topic: item.topic || 'Kiến thức chung'
          });
        }
      }
    }
    return out;
  }

  function buildTopicAnalysisFromStats(topicStats) {
    var stats = Array.isArray(topicStats) ? topicStats : [];
    var strengths = [];
    var mediums = [];
    var weaknesses = [];
    stats.forEach(function (st) {
      if (st.accuracy >= 80) strengths.push(st);
      else if (st.accuracy >= 50) mediums.push(st);
      else weaknesses.push(st);
    });
    var recs = [];
    if (weaknesses.length > 0) {
      recs.push('Cần ôn kỹ lại các chủ đề dưới 50% để cải thiện điểm số.');
    }
    if (mediums.length > 0) {
      recs.push('Củng cố thêm nhóm chủ đề 50%–79% để nâng lên mức Điểm mạnh.');
    }
    if (weaknesses.length === 0 && mediums.length === 0 && strengths.length > 0) {
      recs.push('Xuất sắc! Tất cả chủ đề trong lần thi này đều đạt từ 80% trở lên.');
    }
    return {
      topicStats: stats,
      strengths: strengths,
      mediums: mediums,
      weaknesses: weaknesses,
      recommendations: recs
    };
  }

  function openHistoryDetail(state, entry) {
    if (!entry) return;
    var Engine = getModules().Engine;
    var reviewItems = Array.isArray(entry.reviewItems) ? entry.reviewItems : [];
    var topicAnalysis = reviewItems.length > 0 && Engine && typeof Engine.analyzeTopics === 'function'
      ? Engine.analyzeTopics(reviewItems)
      : buildTopicAnalysisFromStats(entry.topicStats);

    state.result = {
      historyEntry: entry,
      totalQuestions: entry.totalQuestions || 0,
      correctCount: entry.correctCount || 0,
      wrongCount: entry.wrongCount || 0,
      unansweredCount: entry.unansweredCount || 0,
      score: entry.score || 0,
      percentage: entry.percentage || 0,
      durationLimitSec: entry.durationLimitSec || 0,
      elapsedSec: entry.elapsedSec || 0,
      timedOut: Boolean(entry.timedOut),
      scopeLabel: entry.scopeLabel || '',
      reviewItems: reviewItems,
      topicAnalysis: topicAnalysis,
      wrongQuestionIds: []
    };
    state.isHistoryDetail = true;
    state.historyEntryDate = entry.date || '';
    state.reviewFilter = 'all';
    state.phase = 'result';
    renderResultsView(state);
  }

  /* ========================================================================
     Sub-view 1: Exam Setup
     ======================================================================== */

  function renderSetupView(state) {
    clearTimer();
    detachGlobalListeners();

    var modules = getModules();
    var Storage = modules.Storage;
    var Engine = modules.Engine;
    var App = modules.App;

    var container = state.container;
    var subjectMeta = state.subjectMeta;
    var bank = state.bank;
    var questions = Array.isArray(bank && bank.questions) ? bank.questions : [];
    var totalAvailable = questions.length;
    var isEmptyBank = totalAvailable === 0;
    var topicGroups = collectTopicGroups(questions);
    var hasMultipleTopics = topicGroups.length > 1;

    if (!hasMultipleTopics) {
      state.scopeMode = 'all';
    } else if (state.scopeMode === 'chapter' && (!state.selectedTopics || state.selectedTopics.size === 0)) {
      state.selectedTopics = new Set([topicGroups[0].topic]);
    }

    var progress = Storage && typeof Storage.getSubjectProgress === 'function'
      ? Storage.getSubjectProgress(subjectMeta.code)
      : { history: [], flaggedQuestions: [] };
    var history = Array.isArray(progress.history) ? progress.history : [];

    var initialScoped = getScopedQuestions(state, questions);
    var initialScopedCount = initialScoped.length;

    // Auto-select "all" when fewer than 20 questions exist in current scope
    if (initialScopedCount === 0 || initialScopedCount < 20) {
      state.selectedCountMode = 'all';
    } else if (
      state.selectedCountMode !== 'all' &&
      (typeof state.selectedCountMode !== 'number' || state.selectedCountMode > initialScopedCount)
    ) {
      state.selectedCountMode = 20;
    }

    if (!state.selectedMinutes || state.selectedMinutes < MIN_CUSTOM_MINUTES || state.selectedMinutes > MAX_CUSTOM_MINUTES) {
      state.selectedMinutes = DEFAULT_MINUTES;
    }

    container.textContent = '';

    var rootWrap = el('div', 'stack-lg');

    // Header Bar
    var headerBar = el('div', 'view-header-bar');
    var headerLeft = el('div', 'stack-sm');
    var titleRow = el('div', 'row-wrap');
    titleRow.appendChild(el('span', 'badge badge-code', subjectMeta.code));
    titleRow.appendChild(el('h1', 'view-title', 'Chế độ Ôn thi — ' + subjectMeta.name));
    headerLeft.appendChild(titleRow);
    headerLeft.appendChild(
      el(
        'p',
        'text-secondary text-sm',
        'Ngân hàng hiện có ' + totalAvailable + ' câu hỏi' + (hasMultipleTopics ? ' (' + topicGroups.length + ' chương/chủ đề)' : '') + '. Đề thi sẽ trộn ngẫu nhiên câu hỏi và thứ tự đáp án A/B/C/D.'
      )
    );
    headerBar.appendChild(headerLeft);

    var headerActions = el('div', 'row-wrap');
    var goTheoryBtn = el('button', 'btn btn-outline btn-sm', 'Học lý thuyết');
    goTheoryBtn.type = 'button';
    goTheoryBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        var theoryOpts = null;
        if (state.scopeMode === 'chapter' && state.selectedTopics && state.selectedTopics.size === 1) {
          theoryOpts = { topic: Array.from(state.selectedTopics)[0] };
        }
        App.navigate('theory', subjectMeta.code, theoryOpts);
      }
    });
    var goStudyBtn = el('button', 'btn btn-outline btn-sm', 'Chuyển sang Học tập');
    goStudyBtn.type = 'button';
    goStudyBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        var studyOpts = null;
        if (state.scopeMode === 'chapter' && state.selectedTopics && state.selectedTopics.size === 1) {
          studyOpts = { topic: Array.from(state.selectedTopics)[0] };
        }
        App.navigate('study', subjectMeta.code, studyOpts);
      }
    });
    var goHomeBtn = el('button', 'btn btn-ghost btn-sm', 'Về Trang chủ');
    goHomeBtn.type = 'button';
    goHomeBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('home');
      }
    });
    headerActions.appendChild(goTheoryBtn);
    headerActions.appendChild(goStudyBtn);
    headerActions.appendChild(goHomeBtn);
    headerBar.appendChild(headerActions);
    rootWrap.appendChild(headerBar);

    if (isEmptyBank) {
      var emptyBox = el('div', 'empty-state');
      emptyBox.appendChild(el('h2', 'card-title', 'Chưa có câu hỏi trong môn học này'));
      emptyBox.appendChild(
        el(
          'p',
          'text-secondary',
          'Ngân hàng câu hỏi của môn "' + subjectMeta.name + '" hiện đang trống (0 câu). Bạn chưa thể bắt đầu bài thi.'
        )
      );
      var emptyActions = el('div', 'row-wrap');
      var backHomeBtn = el('button', 'btn btn-primary', 'Về Trang chủ');
      backHomeBtn.type = 'button';
      backHomeBtn.addEventListener('click', function () {
        if (App && typeof App.navigate === 'function') {
          App.navigate('home');
        }
      });
      emptyActions.appendChild(backHomeBtn);
      emptyBox.appendChild(emptyActions);
      rootWrap.appendChild(emptyBox);
    }

    // Past-Semester Real Exam Sets Showcase (e.g., HK232, HK241)
    var examSets = Array.isArray(bank && bank.examSets) ? bank.examSets : [];
    if (examSets.length > 0) {
      var setsCard = el('section', 'card exam-sets-showcase stack-md');
      var setsHeader = el('div', 'card-header');
      setsHeader.style.marginBottom = '0';
      var setsTitleWrap = el('div', 'row-wrap');
      setsTitleWrap.appendChild(el('h2', 'card-title', 'Đề thi thật các kỳ trước'));
      setsTitleWrap.appendChild(el('span', 'badge badge-warning', examSets.length + ' bộ đề riêng'));
      setsHeader.appendChild(setsTitleWrap);
      setsHeader.appendChild(
        el('span', 'text-xs text-secondary', 'Làm riêng nguyên bộ đề thi thật đã được chuẩn hóa 4 đáp án A/B/C/D kèm giải thích.')
      );
      setsCard.appendChild(setsHeader);

      var setsGrid = el('div', 'exam-sets-grid');
      examSets.forEach(function (examSet) {
        var qsCount = Array.isArray(examSet.questions) ? examSet.questions.length : 0;
        var setCard = el('article', 'exam-set-card stack-sm');

        var badgeRow = el('div', 'row-wrap');
        if (examSet.semester) {
          badgeRow.appendChild(el('span', 'badge badge-code', examSet.semester));
        }
        badgeRow.appendChild(el('span', 'badge badge-primary', qsCount + ' câu'));
        badgeRow.appendChild(el('span', 'badge badge-neutral', (examSet.durationMinutes || 30) + ' phút'));
        setCard.appendChild(badgeRow);

        setCard.appendChild(el('h3', 'exam-set-title', examSet.title));
        if (examSet.description) {
          setCard.appendChild(el('p', 'text-xs text-secondary wrap-anywhere', examSet.description));
        }

        var setActions = el('div', 'row-wrap');
        var runSetBtn = el('button', 'btn btn-primary btn-sm', 'Làm đề thi này ngay');
        runSetBtn.type = 'button';
        runSetBtn.disabled = qsCount === 0;
        runSetBtn.addEventListener('click', function () {
          startCustomExamSession(
            state,
            examSet.questions,
            examSet.durationMinutes || 30,
            examSet.title
          );
        });
        setActions.appendChild(runSetBtn);

        if (examSet.sourceFile) {
          var pdfLink = el('a', 'btn btn-outline btn-sm', 'Xem đề gốc PDF');
          pdfLink.href = examSet.sourceFile;
          pdfLink.target = '_blank';
          pdfLink.rel = 'noopener noreferrer';
          setActions.appendChild(pdfLink);
        }

        setCard.appendChild(setActions);
        setsGrid.appendChild(setCard);
      });

      setsCard.appendChild(setsGrid);
      rootWrap.appendChild(setsCard);
    }

    var grid = el('div', 'exam-setup-grid');

    // Left Card: Exam Config
    var configCard = el('section', 'card stack-lg');
    var configHeader = el('div', 'card-header');
    configHeader.appendChild(el('h2', 'card-title', 'Thiết lập đề thi'));
    var availBadge = el('span', 'badge badge-primary', initialScopedCount + ' câu khả dụng');
    configHeader.appendChild(availBadge);
    configCard.appendChild(configHeader);

    // Scope Group: Thi tất cả vs Kiểm tra theo chương
    var countPresetsEl = el('div', 'preset-group');
    var startBtn = el('button', 'btn btn-primary btn-lg', 'Bắt đầu làm bài');

    function rebuildCountPresets() {
      var scoped = getScopedQuestions(state, questions);
      var scopedCount = scoped.length;
      availBadge.textContent = scopedCount + ' câu khả dụng';
      startBtn.disabled = isEmptyBank || scopedCount === 0;

      if (scopedCount === 0 || scopedCount < 10) {
        state.selectedCountMode = 'all';
      } else if (
        state.selectedCountMode !== 'all' &&
        (typeof state.selectedCountMode !== 'number' || state.selectedCountMode > scopedCount)
      ) {
        state.selectedCountMode = scopedCount >= 20 ? 20 : 10;
      }

      countPresetsEl.textContent = '';
      var countButtons = [];

      function syncCountButtons() {
        for (var i = 0; i < countButtons.length; i += 1) {
          var entry = countButtons[i];
          var isSelected = entry.mode === state.selectedCountMode;
          entry.btn.classList.toggle('is-selected', isSelected);
          entry.btn.setAttribute('aria-pressed', String(isSelected));
        }
      }

      QUESTION_PRESETS.forEach(function (presetCount) {
        var disabled = scopedCount === 0 || presetCount > scopedCount;
        var btn = el('button', 'preset-btn');
        btn.type = 'button';
        btn.disabled = disabled;
        btn.appendChild(el('span', '', presetCount + ' câu'));
        if (disabled) {
          btn.appendChild(el('span', 'preset-hint', '(Chỉ có ' + scopedCount + ' câu)'));
        }
        btn.addEventListener('click', function () {
          if (disabled) return;
          state.selectedCountMode = presetCount;
          syncCountButtons();
        });
        countButtons.push({ mode: presetCount, btn: btn });
        countPresetsEl.appendChild(btn);
      });

      var allBtn = el('button', 'preset-btn');
      allBtn.type = 'button';
      allBtn.disabled = scopedCount === 0;
      allBtn.appendChild(el('span', '', 'Tất cả (' + scopedCount + ' câu)'));
      allBtn.addEventListener('click', function () {
        if (scopedCount === 0) return;
        state.selectedCountMode = 'all';
        syncCountButtons();
      });
      countButtons.push({ mode: 'all', btn: allBtn });
      countPresetsEl.appendChild(allBtn);

      syncCountButtons();
    }

    if (hasMultipleTopics) {
      var scopeGroup = el('div', 'config-group');
      scopeGroup.appendChild(el('label', 'config-label', 'Phạm vi kiểm tra'));

      var scopeTabs = el('div', 'tabs');
      scopeTabs.setAttribute('role', 'group');
      scopeTabs.setAttribute('aria-label', 'Chọn phạm vi đề thi');

      var btnScopeAll = el('button', 'tab-btn', 'Thi tất cả (' + totalAvailable + ' câu)');
      btnScopeAll.type = 'button';

      var btnScopeChapter = el('button', 'tab-btn', 'Kiểm tra theo chương (' + topicGroups.length + ')');
      btnScopeChapter.type = 'button';

      scopeTabs.appendChild(btnScopeAll);
      scopeTabs.appendChild(btnScopeChapter);
      scopeGroup.appendChild(scopeTabs);

      var chapterPanel = el('div', 'exam-chapter-panel stack-sm');
      var chapterPanelBar = el('div', 'exam-chapter-bar');
      var chapterHintEl = el('span', 'text-xs text-secondary', 'Chọn 1 hoặc nhiều chương để tạo đề kiểm tra:');
      var quickActions = el('div', 'row-wrap');
      var selectAllChapBtn = el('button', 'btn btn-ghost btn-sm', 'Chọn tất cả');
      selectAllChapBtn.type = 'button';
      var clearChapBtn = el('button', 'btn btn-ghost btn-sm', 'Bỏ chọn');
      clearChapBtn.type = 'button';
      quickActions.appendChild(selectAllChapBtn);
      quickActions.appendChild(clearChapBtn);
      chapterPanelBar.appendChild(chapterHintEl);
      chapterPanelBar.appendChild(quickActions);
      chapterPanel.appendChild(chapterPanelBar);

      var chapterListEl = el('div', 'exam-chapter-grid');
      var chapterButtons = [];

      function syncScopeUI() {
        var isChapter = state.scopeMode === 'chapter';
        btnScopeAll.classList.toggle('is-active', !isChapter);
        btnScopeAll.setAttribute('aria-pressed', String(!isChapter));
        btnScopeChapter.classList.toggle('is-active', isChapter);
        btnScopeChapter.setAttribute('aria-pressed', String(isChapter));
        chapterPanel.classList.toggle('hidden', !isChapter);

        for (var i = 0; i < chapterButtons.length; i += 1) {
          var cb = chapterButtons[i];
          var active = state.selectedTopics.has(cb.topic);
          cb.btn.classList.toggle('is-selected', active);
          cb.btn.setAttribute('aria-pressed', String(active));
        }

        if (isChapter && state.selectedTopics.size === 0) {
          chapterHintEl.textContent = 'Vui lòng chọn ít nhất 1 chương để bắt đầu làm bài.';
          chapterHintEl.className = 'text-xs text-danger font-semibold';
        } else {
          chapterHintEl.textContent = 'Đã chọn ' + state.selectedTopics.size + '/' + topicGroups.length + ' chương.';
          chapterHintEl.className = 'text-xs text-secondary';
        }

        rebuildCountPresets();
      }

      topicGroups.forEach(function (grp) {
        var cBtn = el('button', 'chapter-pill-btn');
        cBtn.type = 'button';
        cBtn.appendChild(el('span', 'chapter-pill-title', grp.topic));
        cBtn.appendChild(el('span', 'chapter-pill-meta', grp.count + ' câu'));
        cBtn.addEventListener('click', function () {
          if (state.selectedTopics.has(grp.topic)) {
            state.selectedTopics.delete(grp.topic);
          } else {
            state.selectedTopics.add(grp.topic);
          }
          syncScopeUI();
        });
        chapterButtons.push({ topic: grp.topic, btn: cBtn });
        chapterListEl.appendChild(cBtn);
      });

      chapterPanel.appendChild(chapterListEl);
      scopeGroup.appendChild(chapterPanel);
      configCard.appendChild(scopeGroup);

      btnScopeAll.addEventListener('click', function () {
        state.scopeMode = 'all';
        syncScopeUI();
      });

      btnScopeChapter.addEventListener('click', function () {
        state.scopeMode = 'chapter';
        if (state.selectedTopics.size === 0 && topicGroups.length > 0) {
          state.selectedTopics.add(topicGroups[0].topic);
        }
        syncScopeUI();
      });

      selectAllChapBtn.addEventListener('click', function () {
        topicGroups.forEach(function (grp) {
          state.selectedTopics.add(grp.topic);
        });
        syncScopeUI();
      });

      clearChapBtn.addEventListener('click', function () {
        state.selectedTopics.clear();
        syncScopeUI();
      });

      syncScopeUI();
    } else {
      rebuildCountPresets();
    }

    // Question Count Group
    var countGroup = el('div', 'config-group');
    countGroup.appendChild(el('label', 'config-label', 'Số lượng câu hỏi'));
    countGroup.appendChild(countPresetsEl);
    configCard.appendChild(countGroup);

    // Time Limit Group
    var timeGroup = el('div', 'config-group');
    timeGroup.appendChild(el('label', 'config-label', 'Thời gian làm bài'));
    var timePresetsEl = el('div', 'preset-group');
    var timeButtons = [];
    var customInput = el('input', 'input');

    function syncTimeSelection() {
      for (var i = 0; i < timeButtons.length; i += 1) {
        var item = timeButtons[i];
        var active = !state.isCustomTime && state.selectedMinutes === item.minutes;
        item.btn.classList.toggle('is-selected', active);
        item.btn.setAttribute('aria-pressed', String(active));
      }
    }

    TIME_PRESETS.forEach(function (mins) {
      var btn = el('button', 'preset-btn');
      btn.type = 'button';
      btn.appendChild(el('span', '', mins + ' phút'));
      btn.addEventListener('click', function () {
        state.isCustomTime = false;
        state.selectedMinutes = mins;
        customInput.value = '';
        syncTimeSelection();
      });
      timeButtons.push({ minutes: mins, btn: btn });
      timePresetsEl.appendChild(btn);
    });

    timeGroup.appendChild(timePresetsEl);

    var customRow = el('div', 'custom-time-row');
    var customLabel = el('label', 'text-sm text-secondary font-semibold', 'Hoặc nhập số phút tùy chỉnh (1–180):');
    customLabel.setAttribute('for', 'exam-custom-minutes');

    customInput.id = 'exam-custom-minutes';
    customInput.type = 'number';
    customInput.min = String(MIN_CUSTOM_MINUTES);
    customInput.max = String(MAX_CUSTOM_MINUTES);
    customInput.step = '1';
    customInput.placeholder = 'VD: 25';
    if (state.isCustomTime) {
      customInput.value = String(state.selectedMinutes);
    }

    customInput.addEventListener('input', function () {
      var raw = customInput.value.trim();
      if (raw === '') {
        return;
      }
      state.isCustomTime = true;
      var parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= MIN_CUSTOM_MINUTES && parsed <= MAX_CUSTOM_MINUTES) {
        state.selectedMinutes = Math.round(parsed);
      }
      syncTimeSelection();
    });

    customInput.addEventListener('change', function () {
      var raw = customInput.value.trim();
      if (raw === '') {
        if (state.isCustomTime) {
          state.isCustomTime = false;
          state.selectedMinutes = DEFAULT_MINUTES;
          syncTimeSelection();
        }
        return;
      }
      state.isCustomTime = true;
      var clamped = clampCustomMinutes(raw);
      state.selectedMinutes = clamped;
      customInput.value = String(clamped);
      syncTimeSelection();
    });

    customInput.addEventListener('blur', function () {
      var raw = customInput.value.trim();
      if (raw === '') {
        if (state.isCustomTime) {
          state.isCustomTime = false;
          state.selectedMinutes = DEFAULT_MINUTES;
          syncTimeSelection();
        }
        return;
      }
      state.isCustomTime = true;
      var clamped = clampCustomMinutes(raw);
      state.selectedMinutes = clamped;
      customInput.value = String(clamped);
      syncTimeSelection();
    });

    customRow.appendChild(customLabel);
    customRow.appendChild(customInput);
    customRow.appendChild(el('span', 'text-xs text-muted', 'Mặc định 30 phút nếu bỏ trống/không hợp lệ.'));
    timeGroup.appendChild(customRow);

    syncTimeSelection();
    configCard.appendChild(timeGroup);

    // Start Button
    var startRow = el('div', 'row-wrap');
    startBtn.type = 'button';
    startBtn.addEventListener('click', function () {
      var scoped = getScopedQuestions(state, questions);
      var scopedCount = scoped.length;
      if (isEmptyBank || scopedCount === 0) {
        if (App && typeof App.showToast === 'function') {
          App.showToast('Vui lòng chọn ít nhất 1 chương có câu hỏi.', 'error');
        }
        return;
      }

      var finalMinutes = state.selectedMinutes;
      if (state.isCustomTime || customInput.value.trim() !== '') {
        finalMinutes = clampCustomMinutes(customInput.value);
        state.selectedMinutes = finalMinutes;
      } else {
        finalMinutes = clampCustomMinutes(state.selectedMinutes);
      }

      var requestedCount = state.selectedCountMode === 'all'
        ? scopedCount
        : Math.min(Number(state.selectedCountMode) || scopedCount, scopedCount);

      if (!Engine || typeof Engine.shuffleArray !== 'function') {
        startCustomExamSession(state, scoped.slice(0, requestedCount), finalMinutes, buildScopeLabel(state));
        return;
      }

      var picked = Engine.shuffleArray(scoped).slice(0, requestedCount);
      startCustomExamSession(state, picked, finalMinutes, buildScopeLabel(state));
    });
    startRow.appendChild(startBtn);
    configCard.appendChild(startRow);

    grid.appendChild(configCard);

    // Right Card: Recent Exam History
    var historyCard = el('section', 'card stack-md');
    var historyHeader = el('div', 'card-header');
    historyHeader.appendChild(el('h2', 'card-title', 'Lịch sử làm bài gần đây'));
    historyHeader.appendChild(el('span', 'badge badge-neutral', history.length + ' lần thi'));
    historyCard.appendChild(historyHeader);

    if (history.length === 0) {
      historyCard.appendChild(
        el('p', 'text-secondary text-sm', 'Bạn chưa có lượt thi nào cho môn học này. Hãy bắt đầu bài thi đầu tiên!')
      );
    } else {
      var listEl = el('div', 'history-list');
      var displayHistory = history.slice(0, 20);
      displayHistory.forEach(function (entry) {
        var item = el('div', 'history-item');
        var meta = el('div', 'history-meta');
        var dateLine = el('div', 'font-semibold text-sm', formatDateTime(entry.date));
        var elapsedText = Engine && typeof Engine.formatTime === 'function'
          ? Engine.formatTime(entry.elapsedSec)
          : String(entry.elapsedSec) + 's';
        var detailText =
          'Đúng ' + entry.correctCount + '/' + entry.totalQuestions +
          ' (' + entry.percentage + '%) • Thời gian: ' + elapsedText;
        if (entry.scopeLabel) {
          detailText += ' • ' + entry.scopeLabel;
        }
        if (entry.timedOut) {
          detailText += ' • Hết giờ';
        }
        var detailLine = el('div', 'text-xs text-secondary', detailText);
        meta.appendChild(dateLine);
        meta.appendChild(detailLine);

        var rightCol = el('div', 'history-right');
        rightCol.appendChild(el('div', 'history-score', Number(entry.score).toFixed(2) + '/10'));

        var viewBtn = el('button', 'btn btn-outline btn-sm', 'Xem chi tiết');
        viewBtn.type = 'button';
        viewBtn.addEventListener('click', function () {
          openHistoryDetail(state, entry);
        });
        rightCol.appendChild(viewBtn);

        item.appendChild(meta);
        item.appendChild(rightCol);
        listEl.appendChild(item);
      });
      historyCard.appendChild(listEl);
    }

    grid.appendChild(historyCard);
    rootWrap.appendChild(grid);
    container.appendChild(rootWrap);
  }

  /* ========================================================================
     Sub-view 2: Active Exam (Timer, Navigator, No Answer Leakage)
     ======================================================================== */

  function renderActiveExamView(state) {
    clearTimer();
    detachGlobalListeners();

    var modules = getModules();
    var Engine = modules.Engine;
    var Storage = modules.Storage;
    var App = modules.App;

    var container = state.container;
    var subjectMeta = state.subjectMeta;
    var examQuestions = state.examQuestions;
    var total = examQuestions.length;
    var activeToken = state.token;

    container.textContent = '';

    var rootWrap = el('div', 'stack-md');

    // Sticky Top Bar
    var topbar = el('div', 'exam-topbar');
    var topLeft = el('div', 'exam-topbar-left');

    var timerEl = el('div', 'exam-timer');
    timerEl.setAttribute('role', 'timer');
    timerEl.setAttribute('aria-live', 'off');
    timerEl.appendChild(createIcon('clock'));
    var timerTextEl = el('span', '');
    timerEl.appendChild(timerTextEl);

    var progressPillEl = el('span', 'exam-progress-pill');

    topLeft.appendChild(timerEl);
    topLeft.appendChild(progressPillEl);
    if (state.scopeLabel) {
      topLeft.appendChild(el('span', 'badge badge-neutral exam-scope-badge', state.scopeLabel));
    }

    var topRight = el('div', 'exam-topbar-right');
    var navToggleBtn = el('button', 'btn btn-outline btn-sm exam-nav-toggle-btn');
    navToggleBtn.type = 'button';
    navToggleBtn.setAttribute('aria-label', 'Mở danh sách câu hỏi');
    navToggleBtn.setAttribute('aria-controls', 'exam-navigator-sidebar');
    navToggleBtn.setAttribute('aria-expanded', 'false');
    navToggleBtn.appendChild(createIcon('grid'));
    navToggleBtn.appendChild(el('span', '', 'Danh sách câu'));

    var submitBtn = el('button', 'btn btn-primary btn-sm', 'Nộp bài');
    submitBtn.type = 'button';

    topRight.appendChild(navToggleBtn);
    topRight.appendChild(submitBtn);

    topbar.appendChild(topLeft);
    topbar.appendChild(topRight);
    rootWrap.appendChild(topbar);

    // 2-Column Exam Layout
    var layout = el('div', 'exam-layout');
    var mainCol = el('div', 'exam-main stack-md');
    var questionCard = el('article', 'card question-card');
    mainCol.appendChild(questionCard);

    // Compact Mobile Strip (< 900px)
    var mobileStrip = el('section', 'card exam-mobile-strip stack-sm');
    mobileStrip.appendChild(el('div', 'text-sm font-bold', 'Chuyển nhanh câu hỏi'));
    var mobileGrid = el('div', 'navigator-grid');
    mobileStrip.appendChild(mobileGrid);
    mainCol.appendChild(mobileStrip);

    // Drawer Backdrop (< 900px) & Sidebar (>= 900px sticky / < 900px slide-over drawer)
    var drawerBackdrop = el('div', 'exam-drawer-backdrop');
    var sidebar = el('aside', 'card exam-sidebar stack-md');
    sidebar.id = 'exam-navigator-sidebar';
    sidebar.setAttribute('aria-label', 'Bảng điều hướng câu hỏi');

    var sidebarHeader = el('div', 'card-header');
    sidebarHeader.appendChild(el('h2', 'card-title', 'Danh sách câu hỏi'));
    var drawerCloseBtn = el('button', 'btn btn-icon btn-sm exam-drawer-close-btn');
    drawerCloseBtn.type = 'button';
    drawerCloseBtn.setAttribute('aria-label', 'Đóng bảng câu hỏi');
    drawerCloseBtn.appendChild(createIcon('close'));
    sidebarHeader.appendChild(drawerCloseBtn);
    sidebar.appendChild(sidebarHeader);

    var sidebarGrid = el('div', 'navigator-grid');
    sidebar.appendChild(sidebarGrid);

    var legend = el('div', 'navigator-legend');
    function addLegendItem(swatchClass, label) {
      var item = el('span', 'legend-item');
      item.appendChild(el('span', 'legend-swatch ' + swatchClass));
      item.appendChild(el('span', '', label));
      legend.appendChild(item);
    }
    addLegendItem('is-current', 'Đang xem');
    addLegendItem('is-answered', 'Đã trả lời');
    addLegendItem('', 'Chưa trả lời');
    addLegendItem('is-marked', 'Xem lại');
    sidebar.appendChild(legend);

    layout.appendChild(mainCol);
    layout.appendChild(sidebar);

    rootWrap.appendChild(layout);
    rootWrap.appendChild(drawerBackdrop);
    container.appendChild(rootWrap);

    var sidebarButtons = [];
    var mobileButtons = [];

    function openDrawer() {
      state.isDrawerOpen = true;
      sidebar.classList.add('is-open');
      drawerBackdrop.classList.add('is-open');
      navToggleBtn.setAttribute('aria-expanded', 'true');
      if (typeof drawerCloseBtn.focus === 'function') {
        drawerCloseBtn.focus();
      }
    }

    function closeDrawer(restoreFocus) {
      state.isDrawerOpen = false;
      sidebar.classList.remove('is-open');
      drawerBackdrop.classList.remove('is-open');
      navToggleBtn.setAttribute('aria-expanded', 'false');
      if (restoreFocus === true && typeof navToggleBtn.focus === 'function') {
        navToggleBtn.focus();
      }
    }

    navToggleBtn.addEventListener('click', function () {
      if (state.isDrawerOpen) {
        closeDrawer(true);
      } else {
        openDrawer();
      }
    });
    drawerCloseBtn.addEventListener('click', function () {
      closeDrawer(true);
    });
    drawerBackdrop.addEventListener('click', function () {
      closeDrawer(true);
    });

    state.keydownHandler = function (e) {
      if (e.key === 'Escape' && state.isDrawerOpen) {
        e.preventDefault();
        closeDrawer(true);
      }
    };
    document.addEventListener('keydown', state.keydownHandler);

    function getAnsweredCount() {
      var count = 0;
      for (var i = 0; i < total; i += 1) {
        if (state.userAnswers[i]) {
          count += 1;
        }
      }
      return count;
    }

    function updateProgressAndNavigators() {
      var answeredCount = getAnsweredCount();
      progressPillEl.textContent = 'Đã làm ' + answeredCount + '/' + total;

      for (var i = 0; i < total; i += 1) {
        var isCurrent = i === state.currentIndex;
        var isAnswered = Boolean(state.userAnswers[i]);
        var isMarked = state.markedIndices.has(i);

        var btns = [sidebarButtons[i], mobileButtons[i]];
        for (var b = 0; b < btns.length; b += 1) {
          var btn = btns[b];
          if (!btn) continue;
          btn.classList.toggle('is-current', isCurrent);
          btn.classList.toggle('is-answered', isAnswered);
          btn.classList.toggle('is-marked', isMarked);
          if (isCurrent) {
            btn.setAttribute('aria-current', 'step');
          } else {
            btn.removeAttribute('aria-current');
          }
        }
      }
    }

    function buildNavigatorGrids() {
      sidebarGrid.textContent = '';
      mobileGrid.textContent = '';
      sidebarButtons = [];
      mobileButtons = [];

      for (var i = 0; i < total; i += 1) {
        (function (index) {
          function createNavBtn() {
            var btn = el('button', 'nav-q-btn', String(index + 1));
            btn.type = 'button';
            btn.setAttribute('aria-label', 'Chuyển đến câu ' + (index + 1));
            btn.addEventListener('click', function () {
              state.currentIndex = index;
              closeDrawer(false);
              renderCurrentQuestion();
            });
            return btn;
          }

          var sbBtn = createNavBtn();
          var mbBtn = createNavBtn();
          sidebarButtons.push(sbBtn);
          mobileButtons.push(mbBtn);
          sidebarGrid.appendChild(sbBtn);
          mobileGrid.appendChild(mbBtn);
        })(i);
      }
    }

    function renderCurrentQuestion() {
      if (state.isSubmitted) return;
      var idx = state.currentIndex;
      var q = examQuestions[idx];
      if (!q) return;

      // INVARIANT: Never expose q.correctDisplayKey, q.originalAnswer,
      // option.originalKey, or q.explanation in the DOM before submission.
      questionCard.textContent = '';

      var metaRow = el('div', 'question-meta');
      var metaLeft = el('div', 'question-meta-left');
      metaLeft.appendChild(el('span', 'question-number', 'Câu ' + (idx + 1) + ' / ' + total));
      metaLeft.appendChild(el('span', 'question-topic', q.topic || 'Kiến thức chung'));

      var isMarked = state.markedIndices.has(idx);
      var markBtn = el('button', 'mark-review-btn' + (isMarked ? ' is-marked' : ''));
      markBtn.type = 'button';
      markBtn.setAttribute('aria-pressed', String(isMarked));
      markBtn.appendChild(createIcon('bookmark'));
      markBtn.appendChild(el('span', '', isMarked ? 'Đã đánh dấu xem lại' : 'Đánh dấu xem lại'));
      markBtn.addEventListener('click', function () {
        if (state.isSubmitted) return;
        if (state.markedIndices.has(idx)) {
          state.markedIndices.delete(idx);
        } else {
          state.markedIndices.add(idx);
        }
        renderCurrentQuestion();
      });

      metaRow.appendChild(metaLeft);
      metaRow.appendChild(markBtn);
      questionCard.appendChild(metaRow);

      var stem = el('h2', 'question-stem', q.question);
      questionCard.appendChild(stem);

      var optionsList = el('div', 'options-list');
      var currentSelected = state.userAnswers[idx] || null;
      var optionButtons = [];

      q.shuffledOptions.forEach(function (opt) {
        var optBtn = el(
          'button',
          'option-btn' + (currentSelected === opt.key ? ' is-selected' : '')
        );
        optBtn.type = 'button';
        optBtn.setAttribute('aria-pressed', String(currentSelected === opt.key));

        optBtn.appendChild(el('span', 'option-key', opt.key));
        optBtn.appendChild(el('span', 'option-text', opt.text));

        optBtn.addEventListener('click', function () {
          if (state.isSubmitted) return;
          state.userAnswers[idx] = opt.key;
          for (var k = 0; k < optionButtons.length; k += 1) {
            var item = optionButtons[k];
            var selected = item.key === opt.key;
            item.btn.classList.toggle('is-selected', selected);
            item.btn.setAttribute('aria-pressed', String(selected));
          }
          updateProgressAndNavigators();
        });

        optionButtons.push({ key: opt.key, btn: optBtn });
        optionsList.appendChild(optBtn);
      });

      questionCard.appendChild(optionsList);

      // Navigation Actions
      var actionsRow = el('div', 'question-actions');
      var actionsLeft = el('div', 'question-actions-left');
      var prevBtn = el('button', 'btn btn-outline');
      prevBtn.type = 'button';
      prevBtn.disabled = idx === 0;
      prevBtn.appendChild(createIcon('prev'));
      prevBtn.appendChild(el('span', '', 'Câu trước'));
      prevBtn.addEventListener('click', function () {
        if (state.currentIndex > 0) {
          state.currentIndex -= 1;
          renderCurrentQuestion();
        }
      });
      actionsLeft.appendChild(prevBtn);

      var actionsRight = el('div', 'question-actions-right');
      if (idx < total - 1) {
        var nextBtn = el('button', 'btn btn-primary');
        nextBtn.type = 'button';
        nextBtn.appendChild(el('span', '', 'Câu tiếp'));
        nextBtn.appendChild(createIcon('next'));
        nextBtn.addEventListener('click', function () {
          if (state.currentIndex < total - 1) {
            state.currentIndex += 1;
            renderCurrentQuestion();
          }
        });
        actionsRight.appendChild(nextBtn);
      } else {
        var finishBtn = el('button', 'btn btn-success', 'Hoàn thành & Nộp bài');
        finishBtn.type = 'button';
        finishBtn.addEventListener('click', function () {
          requestManualSubmit();
        });
        actionsRight.appendChild(finishBtn);
      }

      actionsRow.appendChild(actionsLeft);
      actionsRow.appendChild(actionsRight);
      questionCard.appendChild(actionsRow);

      updateProgressAndNavigators();
    }

    function submitExam(timedOut) {
      if (state.isSubmitted || state.token !== renderToken || activeToken !== renderToken) {
        return;
      }
      state.isSubmitted = true;
      clearTimer();
      detachGlobalListeners();
      closeDrawer(false);
      if (App && typeof App.dismissConfirm === 'function') {
        App.dismissConfirm();
      }

      var isTimedOut = Boolean(timedOut);
      var durationLimitSec = state.durationLimitSec;
      var elapsedSec = isTimedOut
        ? durationLimitSec
        : Math.min(durationLimitSec, Math.max(0, Math.round((Date.now() - state.startTime) / 1000)));

      if (!Engine || typeof Engine.gradeExam !== 'function') {
        if (App && typeof App.showToast === 'function') {
          App.showToast('Không thể chấm điểm bài thi.', 'error');
        }
        return;
      }

      var result = Engine.gradeExam(
        state.examQuestions,
        state.userAnswers,
        durationLimitSec,
        elapsedSec,
        isTimedOut,
        state.scopeLabel
      );

      if (Storage && typeof Storage.addExamHistory === 'function') {
        Storage.addExamHistory(
          subjectMeta.code,
          result.historyEntry,
          result.wrongQuestionIds
        );
      }

      state.phase = 'results';
      state.result = result;
      state.reviewFilter = 'all';

      if (App && typeof App.showToast === 'function') {
        if (isTimedOut) {
          App.showToast('Hết giờ làm bài! Hệ thống đã tự động nộp bài.', 'info');
        } else {
          App.showToast('Đã nộp bài thành công!', 'success');
        }
      }

      renderResultsView(state);
    }

    function requestManualSubmit() {
      if (state.isSubmitted || state.token !== renderToken) {
        return;
      }
      var answered = getAnsweredCount();
      var unanswered = total - answered;

      if (unanswered > 0 && App && typeof App.showConfirm === 'function') {
        closeDrawer(false);
        App.showConfirm({
          title: 'Xác nhận nộp bài',
          message:
            'Bạn còn ' + unanswered + '/' + total +
            ' câu chưa trả lời. Bạn có chắc chắn muốn nộp bài ngay bây giờ?',
          confirmText: 'Nộp bài',
          cancelText: 'Tiếp tục làm'
        }).then(function (confirmed) {
          if (state.token !== renderToken || state.isSubmitted || state.phase !== 'active') {
            return;
          }
          if (confirmed) {
            submitExam(false);
          }
        });
      } else {
        submitExam(false);
      }
    }

    submitBtn.addEventListener('click', requestManualSubmit);

    function updateTimerTick() {
      if (state.isSubmitted || state.token !== renderToken) {
        clearTimer();
        return;
      }
      var remainingMs = state.endTime - Date.now();
      if (remainingMs <= 0) {
        timerTextEl.textContent = '00:00';
        timerEl.classList.add('is-warning');
        submitExam(true);
        return;
      }
      var remainingSec = Math.ceil(remainingMs / 1000);
      timerTextEl.textContent = Engine && typeof Engine.formatTime === 'function'
        ? Engine.formatTime(remainingSec)
        : String(remainingSec) + 's';
      timerEl.classList.toggle('is-warning', remainingSec < 60);
    }

    buildNavigatorGrids();
    renderCurrentQuestion();
    updateTimerTick();

    state.timerId = setInterval(updateTimerTick, 250);
  }

  /* ========================================================================
     Sub-view 3: Results, Topic Analytics & Detailed Review
     ======================================================================== */

  function renderResultsView(state) {
    clearTimer();
    detachGlobalListeners();

    var modules = getModules();
    var Storage = modules.Storage;
    var Engine = modules.Engine;
    var App = modules.App;

    var container = state.container;
    var subjectMeta = state.subjectMeta;
    var result = state.result;

    if (!result) {
      renderSetupView(state);
      return;
    }

    var progress = Storage && typeof Storage.getSubjectProgress === 'function'
      ? Storage.getSubjectProgress(subjectMeta.code)
      : { flaggedQuestions: [] };
    var flaggedSet = new Set(Array.isArray(progress.flaggedQuestions) ? progress.flaggedQuestions : []);

    container.textContent = '';

    var rootWrap = el('div', 'stack-lg');

    // Header Card
    var summaryCard = el('section', 'card stack-md');
    var summaryHeader = el('div', 'card-header');
    var titleWrap = el('div', 'row-wrap');
    titleWrap.appendChild(el('span', 'badge badge-code', subjectMeta.code));
    titleWrap.appendChild(
      el(
        'h1',
        'view-title',
        (state.isHistoryDetail ? 'Chi tiết lần thi cũ — ' : 'Kết quả bài thi — ') + subjectMeta.name
      )
    );
    if (state.isHistoryDetail && state.historyEntryDate) {
      titleWrap.appendChild(el('span', 'badge badge-neutral', formatDateTime(state.historyEntryDate)));
    }
    if (result.scopeLabel) {
      titleWrap.appendChild(el('span', 'badge badge-primary', result.scopeLabel));
    }
    if (result.timedOut) {
      titleWrap.appendChild(el('span', 'badge badge-warning', 'Hết giờ — Tự động nộp bài'));
    }
    summaryHeader.appendChild(titleWrap);
    summaryCard.appendChild(summaryHeader);

    // KPI Cards
    var kpiGrid = el('div', 'kpi-grid');
    function addKpi(valueText, labelText, colorClass) {
      var kpi = el('div', 'kpi-card');
      kpi.appendChild(el('div', 'kpi-value' + (colorClass ? ' ' + colorClass : ''), valueText));
      kpi.appendChild(el('div', 'kpi-label', labelText));
      kpiGrid.appendChild(kpi);
    }

    var formattedElapsed = Engine && typeof Engine.formatTime === 'function'
      ? Engine.formatTime(result.elapsedSec)
      : String(result.elapsedSec) + 's';

    addKpi(Number(result.score).toFixed(2) + '/10', 'Điểm số', 'is-primary');
    addKpi(result.percentage + '%', 'Tỷ lệ đúng', 'is-primary');
    addKpi(String(result.correctCount), 'Số câu đúng', 'is-success');
    addKpi(String(result.wrongCount), 'Số câu sai', 'is-danger');
    addKpi(String(result.unansweredCount), 'Chưa làm', 'is-warning');
    addKpi(formattedElapsed, 'Thời gian làm bài', '');

    summaryCard.appendChild(kpiGrid);

    // Action Buttons
    var actionRow = el('div', 'row-wrap');
    var missedQuestions = buildSourceQuestionsFromReviewItems(result.reviewItems, state.bank);

    if (state.isHistoryDetail) {
      var backSetupBtn = el('button', 'btn btn-outline', '← Quay lại thiết lập & lịch sử');
      backSetupBtn.type = 'button';
      backSetupBtn.addEventListener('click', function () {
        state.isHistoryDetail = false;
        state.historyEntryDate = '';
        state.phase = 'setup';
        state.result = null;
        renderSetupView(state);
      });
      actionRow.appendChild(backSetupBtn);
    }

    if (missedQuestions.length > 0) {
      var retryLabel = result.unansweredCount > 0
        ? 'Làm lại ' + missedQuestions.length + ' câu sai & chưa làm'
        : 'Làm lại ' + missedQuestions.length + ' câu sai';
      var retryWrongBtn = el('button', 'btn btn-warning', retryLabel);
      retryWrongBtn.type = 'button';
      retryWrongBtn.addEventListener('click', function () {
        var retryMinutes = Math.max(5, Math.ceil(missedQuestions.length * 1.2));
        var retryScope = 'Làm lại câu sai' + (result.scopeLabel ? ' — ' + result.scopeLabel : '');
        startCustomExamSession(state, missedQuestions, retryMinutes, retryScope);
      });
      actionRow.appendChild(retryWrongBtn);
    }

    var newExamBtn = el('button', 'btn btn-primary', 'Làm đề thi mới');
    newExamBtn.type = 'button';
    newExamBtn.addEventListener('click', function () {
      state.isHistoryDetail = false;
      state.historyEntryDate = '';
      state.phase = 'setup';
      state.result = null;
      state.examQuestions = [];
      state.userAnswers = {};
      state.markedIndices = new Set();
      renderSetupView(state);
    });

    var goStudyBtn = el('button', 'btn btn-secondary', 'Chuyển sang Học tập');
    goStudyBtn.type = 'button';
    goStudyBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('study', subjectMeta.code);
      }
    });

    var goHomeBtn = el('button', 'btn btn-outline', 'Về Trang chủ');
    goHomeBtn.type = 'button';
    goHomeBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('home');
      }
    });

    actionRow.appendChild(newExamBtn);
    actionRow.appendChild(goStudyBtn);
    actionRow.appendChild(goHomeBtn);
    summaryCard.appendChild(actionRow);

    rootWrap.appendChild(summaryCard);

    // Topic/Chapter Analytics & Recommendations
    var analysis = result.topicAnalysis || {
      topicStats: [],
      strengths: [],
      mediums: [],
      weaknesses: [],
      recommendations: []
    };

    var analyticsCard = el('section', 'card stack-md');
    var analyticsHeader = el('div', 'card-header');
    analyticsHeader.appendChild(el('h2', 'card-title', 'Phân tích theo chủ đề / chương'));
    analyticsHeader.appendChild(
      el('span', 'badge badge-neutral', analysis.topicStats.length + ' chủ đề')
    );
    analyticsCard.appendChild(analyticsHeader);

    // Categorized groups: Điểm mạnh >= 80%, Trung bình 50-79%, Điểm yếu < 50%
    var groupsRow = el('div', 'analytics-groups');

    function buildGroupCard(title, badgeClass, items, emptyText) {
      var groupCard = el('div', 'analytics-group-card');
      var head = el('div', 'row-wrap');
      head.appendChild(el('span', 'badge ' + badgeClass, title));
      head.appendChild(el('span', 'text-xs text-muted font-semibold', items.length + ' chủ đề'));
      groupCard.appendChild(head);

      if (items.length === 0) {
        groupCard.appendChild(el('p', 'text-xs text-muted', emptyText));
      } else {
        var ul = el('div', 'stack-sm');
        items.forEach(function (stat) {
          var row = el('div', 'text-sm');
          row.textContent =
            stat.topic + ' — ' + stat.accuracy + '% (' + stat.correct + '/' + stat.total + ')';
          ul.appendChild(row);
        });
        groupCard.appendChild(ul);
      }
      return groupCard;
    }

    groupsRow.appendChild(
      buildGroupCard('Điểm mạnh (>= 80%)', 'badge-success', analysis.strengths, 'Chưa có chủ đề đạt từ 80% trở lên.')
    );
    groupsRow.appendChild(
      buildGroupCard('Trung bình (50%–79%)', 'badge-warning', analysis.mediums, 'Không có chủ đề ở mức trung bình.')
    );
    groupsRow.appendChild(
      buildGroupCard('Điểm yếu (< 50%)', 'badge-danger', analysis.weaknesses, 'Không có chủ đề nào dưới 50%.')
    );
    analyticsCard.appendChild(groupsRow);

    // Horizontal Accuracy Bars for all topics
    if (analysis.topicStats.length > 0) {
      var barsList = el('div', 'topic-bars-list');
      analysis.topicStats.forEach(function (stat) {
        var row = el('div', 'topic-bar-row');
        var barHeader = el('div', 'topic-bar-header');
        barHeader.appendChild(el('span', 'wrap-anywhere', stat.topic));

        var tierLabel;
        var tierBadgeClass;
        var fillClass;
        if (stat.accuracy >= 80) {
          tierLabel = 'Điểm mạnh';
          tierBadgeClass = 'badge-success';
          fillClass = 'is-strength';
        } else if (stat.accuracy >= 50) {
          tierLabel = 'Trung bình';
          tierBadgeClass = 'badge-warning';
          fillClass = 'is-medium';
        } else {
          tierLabel = 'Điểm yếu';
          tierBadgeClass = 'badge-danger';
          fillClass = 'is-weakness';
        }

        var rightMeta = el('div', 'row-wrap');
        rightMeta.appendChild(
          el('span', 'text-xs text-secondary', stat.correct + '/' + stat.total + ' đúng (' + stat.accuracy + '%)')
        );
        rightMeta.appendChild(el('span', 'badge ' + tierBadgeClass, tierLabel));
        barHeader.appendChild(rightMeta);

        var track = el('div', 'topic-bar-track');
        var fill = el('div', 'topic-bar-fill ' + fillClass);
        fill.style.width = Math.max(0, Math.min(100, stat.accuracy)) + '%';
        track.appendChild(fill);

        row.appendChild(barHeader);
        row.appendChild(track);
        barsList.appendChild(row);
      });
      analyticsCard.appendChild(barsList);
    }

    // Concrete Vietnamese Recommendations
    var recBox = el('div', 'recommendations-box');
    recBox.appendChild(el('div', 'font-bold', 'Gợi ý ôn tập cải thiện'));
    var recList = el('ul', 'recommendations-list');
    var recs = Array.isArray(analysis.recommendations) ? analysis.recommendations : [];
    if (recs.length === 0) {
      recList.appendChild(el('li', '', 'Tiếp tục duy trì luyện tập đều đặn để củng cố kiến thức.'));
    } else {
      recs.forEach(function (recText) {
        recList.appendChild(el('li', 'wrap-anywhere', recText));
      });
    }
    recBox.appendChild(recList);
    analyticsCard.appendChild(recBox);

    rootWrap.appendChild(analyticsCard);

    // Detailed Review Section
    var reviewSection = el('section', 'stack-md');
    var reviewCardHeader = el('div', 'card stack-md');
    var headerTop = el('div', 'card-header');
    headerTop.appendChild(el('h2', 'card-title', 'Xem lại chi tiết từng câu'));
    reviewCardHeader.appendChild(headerTop);

    var filterTabsEl = el('div', 'tabs');
    var reviewListEl = el('div', 'review-list');

    var filterDefs = [
      { key: 'all', label: 'Tất cả', count: result.reviewItems.length },
      { key: 'wrong', label: 'Câu sai', count: result.wrongCount },
      { key: 'correct', label: 'Câu đúng', count: result.correctCount },
      { key: 'unanswered', label: 'Chưa làm', count: result.unansweredCount }
    ];

    var tabButtons = [];

    function renderReviewItems() {
      reviewListEl.textContent = '';

      var filtered = result.reviewItems.filter(function (item) {
        if (state.reviewFilter === 'wrong') return !item.isUnanswered && !item.isCorrect;
        if (state.reviewFilter === 'correct') return item.isCorrect;
        if (state.reviewFilter === 'unanswered') return item.isUnanswered;
        return true;
      });

      if (filtered.length === 0) {
        var emptyFilter = el('div', 'empty-state');
        var emptyMsg = state.isHistoryDetail && result.reviewItems.length === 0
          ? 'Lần thi cũ này được lưu trước khi bật tính năng lưu chi tiết từng câu. Các lần thi mới từ bây giờ sẽ lưu đầy đủ câu hỏi, đáp án đã chọn và giải thích.'
          : 'Không có câu hỏi nào thuộc bộ lọc này.';
        emptyFilter.appendChild(el('p', 'text-secondary', emptyMsg));
        reviewListEl.appendChild(emptyFilter);
        return;
      }

      filtered.forEach(function (item) {
        var card = el('article', 'card review-card');

        var metaRow = el('div', 'question-meta');
        var metaLeft = el('div', 'question-meta-left');
        metaLeft.appendChild(el('span', 'question-number', 'Câu ' + (item.index + 1)));

        if (item.isUnanswered) {
          metaLeft.appendChild(el('span', 'badge badge-warning', 'Chưa làm'));
        } else if (item.isCorrect) {
          metaLeft.appendChild(el('span', 'badge badge-success', 'Đúng'));
        } else {
          metaLeft.appendChild(el('span', 'badge badge-danger', 'Sai'));
        }

        metaLeft.appendChild(el('span', 'question-topic', item.topic || 'Kiến thức chung'));

        var isFlagged = flaggedSet.has(item.questionId);
        var flagBtn = el('button', 'flag-btn' + (isFlagged ? ' is-flagged' : ''));
        flagBtn.type = 'button';
        flagBtn.setAttribute('aria-pressed', String(isFlagged));
        flagBtn.appendChild(createIcon('flag'));
        var flagLabelEl = el('span', '', isFlagged ? 'Đã đánh dấu ôn lại' : 'Câu khó / Cần ôn lại');
        flagBtn.appendChild(flagLabelEl);
        flagBtn.addEventListener('click', function () {
          if (!Storage || typeof Storage.toggleFlaggedQuestion !== 'function') return;
          var toggleRes = Storage.toggleFlaggedQuestion(subjectMeta.code, item.questionId);
          var nowFlagged = Boolean(toggleRes && toggleRes.flagged);
          if (nowFlagged) {
            flaggedSet.add(item.questionId);
          } else {
            flaggedSet.delete(item.questionId);
          }
          flagBtn.classList.toggle('is-flagged', nowFlagged);
          flagBtn.setAttribute('aria-pressed', String(nowFlagged));
          flagLabelEl.textContent = nowFlagged ? 'Đã đánh dấu ôn lại' : 'Câu khó / Cần ôn lại';
          if (App && typeof App.showToast === 'function') {
            App.showToast(
              nowFlagged ? 'Đã thêm vào danh sách Câu khó / Cần ôn lại.' : 'Đã bỏ đánh dấu câu hỏi.',
              'info'
            );
          }
        });

        metaRow.appendChild(metaLeft);
        metaRow.appendChild(flagBtn);
        card.appendChild(metaRow);

        card.appendChild(el('h3', 'question-stem', item.question));

        // Shuffled options as presented
        var optsList = el('div', 'options-list');
        item.shuffledOptions.forEach(function (opt) {
          var isCorrectOpt = opt.key === item.correctDisplayKey;
          var isUserChoice = opt.key === item.selectedKey;

          var cls = 'option-btn';
          if (isCorrectOpt) {
            cls += ' is-correct';
          } else if (isUserChoice && !item.isCorrect) {
            cls += ' is-wrong';
          } else {
            cls += ' is-dimmed';
          }

          var optBtn = el('button', cls);
          optBtn.type = 'button';
          optBtn.disabled = true;
          optBtn.appendChild(el('span', 'option-key', opt.key));
          optBtn.appendChild(el('span', 'option-text', opt.text));
          optsList.appendChild(optBtn);
        });
        card.appendChild(optsList);

        // Answer summary
        var ansSummary = el('div', 'review-answer-summary');
        var userChoiceSpan = el('span', 'font-semibold');
        userChoiceSpan.textContent = 'Bạn chọn: ' + (item.selectedKey ? item.selectedKey : 'Chưa chọn');
        var correctSpan = el('span', 'font-semibold');
        correctSpan.textContent = 'Đáp án đúng: ' + item.correctDisplayKey;
        ansSummary.appendChild(userChoiceSpan);
        ansSummary.appendChild(correctSpan);
        card.appendChild(ansSummary);

        // Explanation
        var expBox = el('div', 'explanation-box');
        expBox.appendChild(el('span', 'explanation-title', 'Giải thích chi tiết'));
        expBox.appendChild(
          el('span', '', item.explanation ? item.explanation : 'Chưa có giải thích chi tiết cho câu hỏi này.')
        );
        card.appendChild(expBox);

        reviewListEl.appendChild(card);
      });
    }

    function syncFilterTabs() {
      tabButtons.forEach(function (entry) {
        var active = entry.key === state.reviewFilter;
        entry.btn.classList.toggle('is-active', active);
        entry.btn.setAttribute('aria-pressed', String(active));
      });
    }

    filterDefs.forEach(function (def) {
      var btn = el('button', 'tab-btn');
      btn.type = 'button';
      btn.appendChild(el('span', '', def.label));
      btn.appendChild(el('span', 'tab-count', String(def.count)));
      btn.addEventListener('click', function () {
        state.reviewFilter = def.key;
        syncFilterTabs();
        renderReviewItems();
      });
      tabButtons.push({ key: def.key, btn: btn });
      filterTabsEl.appendChild(btn);
    });

    syncFilterTabs();
    reviewCardHeader.appendChild(filterTabsEl);
    reviewSection.appendChild(reviewCardHeader);
    reviewSection.appendChild(reviewListEl);
    renderReviewItems();

    rootWrap.appendChild(reviewSection);
    container.appendChild(rootWrap);
  }

  /* ========================================================================
     Public Mount Contract: render(container, subjectMeta) & cleanup()
     ======================================================================== */

  async function render(container, subjectMeta, options) {
    cleanup();

    if (!container) {
      return;
    }

    var token = renderToken;
    var DataLoader = getModules().DataLoader;

    if (!subjectMeta || !subjectMeta.code) {
      renderError(container, 'Thiếu thông tin môn học để mở Chế độ Ôn thi.');
      return;
    }

    if (!DataLoader || typeof DataLoader.loadSubjectQuestions !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu chưa sẵn sàng.');
      return;
    }

    renderLoading(container, 'Đang tải bộ câu hỏi môn ' + (subjectMeta.name || subjectMeta.code) + '...');

    var bank;
    try {
      bank = await DataLoader.loadSubjectQuestions(subjectMeta);
    } catch (err) {
      if (token !== renderToken) return;
      renderError(
        container,
        err && err.message ? err.message : 'Không thể tải danh sách câu hỏi cho môn học này.',
        function () {
          render(container, subjectMeta, options);
        }
      );
      return;
    }

    if (token !== renderToken) return;

    var questions = Array.isArray(bank && bank.questions) ? bank.questions : [];
    var topicGroups = collectTopicGroups(questions);
    var initialScopeMode = 'all';
    var initialSelectedTopics = new Set();
    if (options && typeof options.topic === 'string' && options.topic.trim()) {
      var candidateTopic = options.topic.trim();
      var exists = topicGroups.some(function (g) { return g.topic === candidateTopic; });
      if (exists) {
        initialScopeMode = 'chapter';
        initialSelectedTopics.add(candidateTopic);
      }
    }

    activeState = {
      token: token,
      container: container,
      subjectMeta: subjectMeta,
      bank: bank,
      phase: 'setup',
      scopeMode: initialScopeMode,
      selectedTopics: initialSelectedTopics,
      scopeLabel: '',
      selectedCountMode: 20,
      selectedMinutes: DEFAULT_MINUTES,
      isCustomTime: false,
      examQuestions: [],
      userAnswers: {},
      markedIndices: new Set(),
      currentIndex: 0,
      durationLimitSec: DEFAULT_MINUTES * 60,
      startTime: 0,
      endTime: 0,
      timerId: null,
      keydownHandler: null,
      isSubmitted: false,
      isDrawerOpen: false,
      result: null,
      isHistoryDetail: false,
      historyEntryDate: '',
      reviewFilter: 'all'
    };

    renderSetupView(activeState);
  }

  QuizApp.ExamView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
