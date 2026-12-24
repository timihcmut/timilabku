(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});

  // === CHỈNH CẤU HÌNH THI THỬ CỐ ĐỊNH CHUNG CHO MỌI MÔN TẠI ĐÂY ===
  var MOCK_QUESTION_COUNT = 40;     // Số câu hỏi cố định mỗi lần Thi thử
  var MOCK_DURATION_MINUTES = 30;   // Thời gian làm bài cố định (phút)
  // (Hoặc thêm "mockQuestionCount" & "mockDurationMinutes" riêng từng môn trong data/subjects.json)

  function getMockConfig(subjectMeta) {
    var rawCount = subjectMeta && Number(subjectMeta.mockQuestionCount);
    var rawMinutes = subjectMeta && Number(subjectMeta.mockDurationMinutes);
    return {
      questionCount: Number.isFinite(rawCount) && rawCount >= 1
        ? Math.floor(rawCount)
        : MOCK_QUESTION_COUNT,
      durationMinutes: Number.isFinite(rawMinutes) && rawMinutes >= 1 && rawMinutes <= 180
        ? Math.floor(rawMinutes)
        : MOCK_DURATION_MINUTES
    };
  }
  var DEFAULT_MINUTES = 30;
  var MIN_CUSTOM_MINUTES = 1;
  var MAX_CUSTOM_MINUTES = 180;
  var OPTION_KEYS = ['A', 'B', 'C', 'D'];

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
    if (activeState && activeState.pagehideHandler) {
      root.removeEventListener('pagehide', activeState.pagehideHandler);
      activeState.pagehideHandler = null;
    }
  }

  function buildActiveSessionSnapshot(state, isPaused) {
    if (!state || !state.subjectMeta || !Array.isArray(state.examQuestions) || state.examQuestions.length === 0) {
      return null;
    }
    var now = Date.now();
    var remainingSec = Math.max(0, Math.ceil((state.endTime - now) / 1000));
    var elapsedSec = Math.max(0, Math.min(state.durationLimitSec, state.durationLimitSec - remainingSec));

    var questionRefs = [];
    var fallbackQuestions = [];
    var seenFallback = new Set();

    for (var i = 0; i < state.examQuestions.length; i += 1) {
      var q = state.examQuestions[i];
      var optOrder = Array.isArray(q.shuffledOptions) && q.shuffledOptions.length === 4
        ? q.shuffledOptions.map(function (o) { return o.originalKey || o.key; })
        : OPTION_KEYS.slice();

      var srcType = q.sourceType === 'examSet' || q.sourceType === 'fallback' ? q.sourceType : 'bank';
      questionRefs.push({
        id: q.id,
        sourceType: srcType,
        examSetId: q.examSetId || null,
        optOrder: optOrder
      });

      if (srcType === 'fallback' && !seenFallback.has(q.id)) {
        seenFallback.add(q.id);
        var origOpts = {};
        if (Array.isArray(q.shuffledOptions)) {
          for (var o = 0; o < q.shuffledOptions.length; o += 1) {
            var so = q.shuffledOptions[o];
            origOpts[so.originalKey || so.key] = so.text;
          }
        }
        fallbackQuestions.push({
          id: q.id,
          question: q.question,
          options: origOpts,
          answer: q.originalAnswer || 'A',
          explanation: q.explanation || '',
          topic: q.topic || 'Kiến thức chung'
        });
      }
    }

    return {
      version: 1,
      subjectCode: state.subjectMeta.code,
      subMode: state.subMode,
      examSetId: state.examSetId || null,
      scopeLabel: state.scopeLabel || '',
      durationLimitSec: state.durationLimitSec,
      remainingSec: remainingSec,
      elapsedSec: elapsedSec,
      lastSavedAtMs: now,
      isPaused: Boolean(isPaused),
      currentIndex: state.currentIndex || 0,
      markedIndices: Array.from(state.markedIndices || []),
      userAnswers: Object.assign({}, state.userAnswers || {}),
      questionRefs: questionRefs,
      fallbackQuestions: fallbackQuestions
    };
  }

  function persistActiveExamSession(state, isPaused) {
    if (!state || state.phase !== 'active' || state.isSubmitted) {
      return;
    }
    var Storage = getModules().Storage;
    if (!Storage || typeof Storage.saveActiveExamSession !== 'function') {
      return;
    }
    var snapshot = buildActiveSessionSnapshot(state, isPaused);
    if (snapshot) {
      Storage.saveActiveExamSession(state.subjectMeta.code, state.subMode, snapshot);
    }
  }

  function cleanup() {
    renderToken += 1;
    if (activeState && activeState.phase === 'active' && !activeState.isSubmitted) {
      persistActiveExamSession(activeState, true);
    }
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

  function resolveSubMode(options) {
    if (options && typeof options.mode === 'string') {
      var clean = options.mode.trim().toLowerCase();
      if (clean === 'mock') {
        return { subMode: 'mock', isModeLocked: true };
      }
      if (clean === 'sets') {
        return { subMode: 'sets', isModeLocked: true };
      }
    }
    return { subMode: 'sets', isModeLocked: false };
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

  function buildLookupMaps(bank) {
    var bankMap = new Map();
    var examSetMaps = new Map();
    var allExamSetMap = new Map();

    var allQs = Array.isArray(bank && bank.questions) ? bank.questions : [];
    for (var i = 0; i < allQs.length; i += 1) {
      if (allQs[i] && allQs[i].id) {
        bankMap.set(allQs[i].id, allQs[i]);
      }
    }

    var sets = Array.isArray(bank && bank.examSets) ? bank.examSets : [];
    for (var s = 0; s < sets.length; s += 1) {
      var setObj = sets[s];
      if (!setObj) continue;
      var sMap = new Map();
      var sqs = Array.isArray(setObj.questions) ? setObj.questions : [];
      for (var j = 0; j < sqs.length; j += 1) {
        if (sqs[j] && sqs[j].id) {
          sMap.set(sqs[j].id, sqs[j]);
          if (!allExamSetMap.has(sqs[j].id)) {
            allExamSetMap.set(sqs[j].id, sqs[j]);
          }
        }
      }
      if (setObj.id) {
        examSetMaps.set(setObj.id, sMap);
      }
    }

    return {
      bankMap: bankMap,
      examSetMaps: examSetMaps,
      allExamSetMap: allExamSetMap
    };
  }

  function reconstructSavedQuestions(saved, bank) {
    if (!saved || !Array.isArray(saved.questionRefs) || saved.questionRefs.length === 0) {
      return [];
    }
    var maps = buildLookupMaps(bank);
    var fallbackMap = new Map();
    var fbList = Array.isArray(saved.fallbackQuestions) ? saved.fallbackQuestions : [];
    for (var f = 0; f < fbList.length; f += 1) {
      if (fbList[f] && fbList[f].id) {
        fallbackMap.set(fbList[f].id, fbList[f]);
      }
    }

    var reconstructed = [];
    for (var i = 0; i < saved.questionRefs.length; i += 1) {
      var ref = saved.questionRefs[i];
      if (!ref || !ref.id) {
        return [];
      }
      var srcQ = null;
      if (ref.sourceType === 'examSet') {
        if (ref.examSetId && maps.examSetMaps.has(ref.examSetId)) {
          srcQ = maps.examSetMaps.get(ref.examSetId).get(ref.id) || null;
        }
        if (!srcQ) {
          srcQ = maps.allExamSetMap.get(ref.id) || maps.bankMap.get(ref.id) || null;
        }
      } else if (ref.sourceType === 'fallback') {
        srcQ = fallbackMap.get(ref.id) || maps.bankMap.get(ref.id) || maps.allExamSetMap.get(ref.id) || null;
      } else {
        srcQ = maps.bankMap.get(ref.id) || maps.allExamSetMap.get(ref.id) || fallbackMap.get(ref.id) || null;
      }

      if (!srcQ || typeof srcQ.question !== 'string') {
        return [];
      }

      var originalAnswer = typeof srcQ.answer === 'string' ? srcQ.answer.trim().toUpperCase() : 'A';
      var optOrder = Array.isArray(ref.optOrder) && ref.optOrder.length === 4
        ? ref.optOrder
        : OPTION_KEYS.slice();
      var correctDisplayKey = 'A';
      var shuffledOptions = optOrder.map(function (origKey, idx) {
        var displayKey = OPTION_KEYS[idx];
        if (origKey === originalAnswer) {
          correctDisplayKey = displayKey;
        }
        return {
          key: displayKey,
          originalKey: origKey,
          text: srcQ.options && typeof srcQ.options[origKey] === 'string' ? srcQ.options[origKey] : ''
        };
      });

      var topic = (typeof srcQ.topic === 'string' && srcQ.topic.trim())
        ? srcQ.topic.trim()
        : (typeof srcQ.chapter === 'string' && srcQ.chapter.trim() ? srcQ.chapter.trim() : 'Kiến thức chung');

      reconstructed.push({
        id: srcQ.id,
        question: srcQ.question,
        topic: topic,
        explanation: typeof srcQ.explanation === 'string' ? srcQ.explanation : '',
        originalAnswer: originalAnswer,
        shuffledOptions: shuffledOptions,
        correctDisplayKey: correctDisplayKey,
        sourceType: ref.sourceType,
        examSetId: ref.examSetId || null
      });
    }

    return reconstructed;
  }

  function tryRestoreActiveSession(state) {
    var modules = getModules();
    var Storage = modules.Storage;
    var App = modules.App;
    if (!Storage || typeof Storage.getActiveExamSession !== 'function') {
      return false;
    }
    var saved = Storage.getActiveExamSession(state.subjectMeta.code, state.subMode);
    if (!saved) {
      return false;
    }

    var reconstructed = reconstructSavedQuestions(saved, state.bank);
    if (reconstructed.length === 0 || reconstructed.length !== saved.questionRefs.length) {
      Storage.clearActiveExamSession(state.subjectMeta.code, state.subMode);
      if (App && typeof App.showToast === 'function') {
        App.showToast('Dữ liệu đề thi đã thay đổi, vui lòng bắt đầu lượt làm mới.', 'info');
      }
      return false;
    }

    var now = Date.now();
    var remainingSec = Math.max(0, Number(saved.remainingSec) || 0);
    var elapsedSec = Math.max(0, Number(saved.elapsedSec) || 0);

    if (!saved.isPaused) {
      var deltaSec = Math.max(0, Math.floor((now - (Number(saved.lastSavedAtMs) || now)) / 1000));
      if (deltaSec <= 30) {
        remainingSec = Math.max(0, remainingSec - deltaSec);
        elapsedSec = elapsedSec + deltaSec;
      }
    }

    state.phase = 'active';
    state.isHistoryDetail = false;
    state.historyEntryDate = '';
    state.examSetId = saved.examSetId || null;
    state.scopeLabel = saved.scopeLabel || '';
    state.examQuestions = reconstructed;
    state.userAnswers = Object.assign({}, saved.userAnswers || {});
    state.markedIndices = new Set(Array.isArray(saved.markedIndices) ? saved.markedIndices : []);
    state.currentIndex = Math.max(0, Math.min(reconstructed.length - 1, Number(saved.currentIndex) || 0));
    state.durationLimitSec = saved.durationLimitSec || (reconstructed.length * 60);
    state.startTime = now - elapsedSec * 1000;
    state.endTime = now + remainingSec * 1000;
    state.isSubmitted = false;
    state.isDrawerOpen = false;
    state.result = null;
    state.reviewFilter = 'all';

    renderActiveExamView(state);
    return true;
  }

  function startExamSession(state, sourceItems, durationMinutes, scopeLabel, engineOptions) {
    var modules = getModules();
    var Engine = modules.Engine;
    var App = modules.App;

    if (!Array.isArray(sourceItems) || sourceItems.length === 0) {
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

    var opts = engineOptions || {};
    var rawQuestions = sourceItems.map(function (item) {
      return item && item.questionObj ? item.questionObj : item;
    });

    var examQuestions = Engine.prepareExamQuestions(rawQuestions, rawQuestions.length, Math.random, {
      preserveQuestionOrder: Boolean(opts.preserveQuestionOrder),
      preserveOptionOrder: Boolean(opts.preserveOptionOrder)
    });

    if (!Array.isArray(examQuestions) || examQuestions.length === 0) {
      if (App && typeof App.showToast === 'function') {
        App.showToast('Không thể khởi tạo danh sách câu hỏi cho bài thi.', 'error');
      }
      return;
    }

    var sourceMetaById = new Map();
    for (var i = 0; i < sourceItems.length; i += 1) {
      var si = sourceItems[i];
      if (si && si.questionObj && si.questionObj.id) {
        sourceMetaById.set(si.questionObj.id, {
          sourceType: si.sourceType || 'bank',
          examSetId: si.examSetId || null
        });
      } else if (si && si.id) {
        sourceMetaById.set(si.id, {
          sourceType: opts.defaultSourceType || 'bank',
          examSetId: opts.examSetId || null
        });
      }
    }

    for (var j = 0; j < examQuestions.length; j += 1) {
      var eq = examQuestions[j];
      var meta = sourceMetaById.get(eq.id);
      eq.sourceType = meta ? meta.sourceType : (opts.defaultSourceType || 'bank');
      eq.examSetId = meta ? meta.examSetId : (opts.examSetId || null);
    }

    var mins = clampCustomMinutes(durationMinutes);
    var limitSec = mins * 60;
    var now = Date.now();

    state.phase = 'active';
    state.isHistoryDetail = false;
    state.historyEntryDate = '';
    state.examSetId = opts.examSetId || null;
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

    persistActiveExamSession(state, false);
    renderActiveExamView(state);
  }

  function buildSourceQuestionsFromReviewItems(reviewItems, bank) {
    var items = Array.isArray(reviewItems) ? reviewItems : [];
    var maps = buildLookupMaps(bank);
    var seen = new Set();
    var out = [];

    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (!item || item.isCorrect) continue;
      var qId = item.questionId || ('retry_' + i);
      if (seen.has(qId)) continue;
      seen.add(qId);

      if (item.questionId && maps.bankMap.has(item.questionId)) {
        out.push({
          questionObj: maps.bankMap.get(item.questionId),
          sourceType: 'bank',
          examSetId: null
        });
        continue;
      }
      if (item.questionId && maps.allExamSetMap.has(item.questionId)) {
        out.push({
          questionObj: maps.allExamSetMap.get(item.questionId),
          sourceType: 'examSet',
          examSetId: null
        });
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
            questionObj: {
              id: qId,
              question: item.question,
              options: opts,
              answer: origAns,
              explanation: item.explanation || '',
              topic: item.topic || 'Kiến thức chung'
            },
            sourceType: 'fallback',
            examSetId: null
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
    state.phase = 'results';
    renderResultsView(state);
  }

  function buildHistoryCard(state, history) {
    var Engine = getModules().Engine;
    var historyCard = el('section', 'card stack-md');
    var historyHeader = el('div', 'card-header');
    historyHeader.appendChild(el('h2', 'card-title', 'Lịch sử làm bài gần đây'));
    historyHeader.appendChild(el('span', 'badge badge-neutral', history.length + ' lần thi'));
    historyCard.appendChild(historyHeader);

    if (history.length === 0) {
      historyCard.appendChild(
        el('p', 'text-secondary text-sm', 'Bạn chưa có lượt thi nào cho môn học này. Hãy bắt đầu bài thi đầu tiên!')
      );
      return historyCard;
    }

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
    return historyCard;
  }

  /* ========================================================================
     Sub-view 1: Exam Setup (Luyện đề cố định vs Thi thử cố định)
     ======================================================================== */

  function renderSetupView(state) {
    clearTimer();
    detachGlobalListeners();

    var modules = getModules();
    var Storage = modules.Storage;
    var App = modules.App;

    var container = state.container;
    var subjectMeta = state.subjectMeta;
    var bank = state.bank;
    var questions = Array.isArray(bank && bank.questions) ? bank.questions : [];
    var totalAvailable = questions.length;
    var isEmptyBank = totalAvailable === 0;
    var isMock = state.subMode === 'mock';

    var progress = Storage && typeof Storage.getSubjectProgress === 'function'
      ? Storage.getSubjectProgress(subjectMeta.code)
      : { history: [], flaggedQuestions: [] };
    var history = Array.isArray(progress.history) ? progress.history : [];

    container.textContent = '';
    var rootWrap = el('div', 'stack-lg');

    // Header Bar
    var headerBar = el('div', 'view-header-bar');
    var headerLeft = el('div', 'stack-sm');
    var titleRow = el('div', 'row-wrap');
    titleRow.appendChild(el('span', 'badge badge-code', subjectMeta.code));
    titleRow.appendChild(
      el('h1', 'view-title', (isMock ? 'Thi thử — ' : 'Luyện đề — ') + subjectMeta.name)
    );
    headerLeft.appendChild(titleRow);

    var mockCfg = getMockConfig(subjectMeta);
    var effectiveMockPreview = Math.min(mockCfg.questionCount, totalAvailable);
    var subtitleText = isMock
      ? 'Ngân hàng hiện có ' + totalAvailable + ' câu hỏi. Chế độ Thi thử sử dụng cấu trúc cố định (' + effectiveMockPreview + ' câu / ' + mockCfg.durationMinutes + ' phút), xáo trộn câu hỏi và đáp án A/B/C/D.'
      : 'Ngân hàng hiện có ' + totalAvailable + ' câu hỏi. Chế độ Luyện đề chỉ gồm các bộ đề cố định, giữ nguyên thứ tự câu hỏi và đáp án A/B/C/D.';
    headerLeft.appendChild(el('p', 'text-secondary text-sm', subtitleText));
    headerBar.appendChild(headerLeft);

    var headerActions = el('div', 'row-wrap');
    var backSubjectBtn = el('button', 'btn btn-outline btn-sm', '← Về trang môn');
    backSubjectBtn.type = 'button';
    backSubjectBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('subject', subjectMeta.code);
      }
    });

    var goTheoryBtn = el('button', 'btn btn-outline btn-sm', 'Học lý thuyết');
    goTheoryBtn.type = 'button';
    goTheoryBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('theory', subjectMeta.code);
      }
    });

    var goStudyBtn = el('button', 'btn btn-outline btn-sm', 'Luyện theo chương');
    goStudyBtn.type = 'button';
    goStudyBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('study', subjectMeta.code, { mode: 'chapter' });
      }
    });

    var goHomeBtn = el('button', 'btn btn-ghost btn-sm', 'Về Trang chủ');
    goHomeBtn.type = 'button';
    goHomeBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('home');
      }
    });

    headerActions.appendChild(backSubjectBtn);
    headerActions.appendChild(goTheoryBtn);
    headerActions.appendChild(goStudyBtn);
    headerActions.appendChild(goHomeBtn);
    headerBar.appendChild(headerActions);
    rootWrap.appendChild(headerBar);

    // Optional Mode Switcher when entered via #exam/<code> without ?mode=
    if (!state.isModeLocked) {
      var switcherWrap = el('div', 'row-wrap');
      var switcher = el('div', 'exam-mode-switcher');
      switcher.setAttribute('role', 'group');
      switcher.setAttribute('aria-label', 'Chuyển đổi chế độ ôn thi');

      var setsTabBtn = el('button', 'tab-btn' + (!isMock ? ' is-active' : ''), 'Luyện đề (Đề cố định)');
      setsTabBtn.type = 'button';
      setsTabBtn.setAttribute('aria-pressed', String(!isMock));
      setsTabBtn.addEventListener('click', function () {
        if (state.subMode === 'sets') return;
        state.subMode = 'sets';
        if (!tryRestoreActiveSession(state)) {
          renderSetupView(state);
        }
      });

      var mockTabBtn = el('button', 'tab-btn' + (isMock ? ' is-active' : ''), 'Thi thử (' + effectiveMockPreview + ' câu · ' + mockCfg.durationMinutes + ' phút)');
      mockTabBtn.type = 'button';
      mockTabBtn.setAttribute('aria-pressed', String(isMock));
      mockTabBtn.addEventListener('click', function () {
        if (state.subMode === 'mock') return;
        state.subMode = 'mock';
        if (!tryRestoreActiveSession(state)) {
          renderSetupView(state);
        }
      });

      switcher.appendChild(setsTabBtn);
      switcher.appendChild(mockTabBtn);
      switcherWrap.appendChild(switcher);
      rootWrap.appendChild(switcherWrap);
    }

    if (!isMock) {
      // Luyện đề (sets): fixed examSets or deterministic standard set
      var rawSets = Array.isArray(bank && bank.examSets) ? bank.examSets : [];
      var effectiveSets = rawSets.slice();

      if (effectiveSets.length === 0 && !isEmptyBank) {
        effectiveSets = [{
          id: 'STANDARD-' + subjectMeta.code,
          semester: 'Đề chuẩn',
          title: 'Đề cố định chuẩn — ' + totalAvailable + ' câu',
          description: 'Bộ đề cố định theo thứ tự gốc từ ngân hàng câu hỏi (không xáo trộn câu hỏi và đáp án A/B/C/D).',
          durationMinutes: Math.max(15, Math.min(45, totalAvailable)),
          questions: questions,
          isStandardDerived: true
        }];
      }

      if (effectiveSets.length === 0) {
        var emptySetsBox = el('div', 'empty-state');
        emptySetsBox.appendChild(el('h2', 'card-title', 'Chưa có bộ đề trong môn học này'));
        emptySetsBox.appendChild(
          el(
            'p',
            'text-secondary',
            'Ngân hàng câu hỏi của môn "' + subjectMeta.name + '" hiện đang trống (0 câu). Bạn chưa thể bắt đầu luyện đề.'
          )
        );
        var emptyActions = el('div', 'row-wrap');
        var backToSubjectBtn = el('button', 'btn btn-primary', '← Về trang môn');
        backToSubjectBtn.type = 'button';
        backToSubjectBtn.addEventListener('click', function () {
          if (App && typeof App.navigate === 'function') {
            App.navigate('subject', subjectMeta.code);
          }
        });
        emptyActions.appendChild(backToSubjectBtn);
        emptySetsBox.appendChild(emptyActions);
        rootWrap.appendChild(emptySetsBox);
      } else {
        var setsCard = el('section', 'card exam-sets-showcase stack-md');
        var setsHeader = el('div', 'card-header');
        setsHeader.style.marginBottom = '0';
        var setsTitleWrap = el('div', 'row-wrap');
        setsTitleWrap.appendChild(
          el('h2', 'card-title', rawSets.length > 0 ? 'Bộ đề cố định' : 'Đề cố định chuẩn')
        );
        setsTitleWrap.appendChild(el('span', 'badge badge-warning', effectiveSets.length + ' bộ đề cố định'));
        setsHeader.appendChild(setsTitleWrap);
        setsHeader.appendChild(
          el('span', 'text-xs text-secondary', 'Giữ nguyên thứ tự câu hỏi và đáp án A/B/C/D chuẩn, không tùy chỉnh thông số.')
        );
        setsCard.appendChild(setsHeader);

        var setsGrid = el('div', 'exam-sets-grid');
        effectiveSets.forEach(function (examSet) {
          var qsList = Array.isArray(examSet.questions) ? examSet.questions : [];
          var qsCount = qsList.length;
          var durationMins = examSet.durationMinutes || 30;

          var setCard = el('article', 'exam-set-card stack-sm');

          var badgeRow = el('div', 'row-wrap');
          if (examSet.semester) {
            badgeRow.appendChild(el('span', 'badge badge-code', examSet.semester));
          }
          badgeRow.appendChild(el('span', 'badge badge-primary', qsCount + ' câu'));
          badgeRow.appendChild(el('span', 'badge badge-neutral', durationMins + ' phút'));
          badgeRow.appendChild(el('span', 'badge badge-success', 'Thứ tự cố định'));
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
            startExamSession(
              state,
              qsList,
              durationMins,
              examSet.title,
              {
                preserveQuestionOrder: true,
                preserveOptionOrder: true,
                defaultSourceType: examSet.isStandardDerived ? 'bank' : 'examSet',
                examSetId: examSet.isStandardDerived ? null : (examSet.id || null)
              }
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

      rootWrap.appendChild(buildHistoryCard(state, history));
      container.appendChild(rootWrap);
      return;
    }

    // Thi thử (mock): fixed count (<= mockCfg.questionCount), fixed duration, shuffled questions & options
    var effectiveMockCount = Math.min(mockCfg.questionCount, totalAvailable);
    var grid = el('div', 'exam-setup-grid');

    var mockCard = el('section', 'card stack-lg');
    var mockHeader = el('div', 'card-header');
    mockHeader.appendChild(el('h2', 'card-title', 'Thông tin bài Thi thử cố định'));
    mockHeader.appendChild(el('span', 'badge badge-warning', effectiveMockCount + ' câu · ' + mockCfg.durationMinutes + ' phút'));
    mockCard.appendChild(mockHeader);

    if (isEmptyBank) {
      var emptyMock = el('div', 'empty-state');
      emptyMock.appendChild(el('h3', 'card-title', 'Chưa có câu hỏi để thi thử'));
      emptyMock.appendChild(
        el(
          'p',
          'text-secondary',
          'Ngân hàng câu hỏi của môn "' + subjectMeta.name + '" hiện đang trống (0 câu).'
        )
      );
      mockCard.appendChild(emptyMock);
    } else {
      var rulesList = el('div', 'stack-sm');
      var ruleItems = [
        { label: 'Số lượng câu hỏi cố định', value: effectiveMockCount + ' câu (tối đa ' + mockCfg.questionCount + ' câu từ toàn bộ ngân hàng)' },
        { label: 'Thời gian làm bài cố định', value: mockCfg.durationMinutes + ' phút (tính giờ đếm ngược)' },
        { label: 'Chế độ xáo trộn', value: 'Xáo trộn ngẫu nhiên thứ tự câu hỏi và đáp án A/B/C/D' }
      ];
      ruleItems.forEach(function (rule) {
        var row = el('div', 'history-item');
        row.appendChild(el('span', 'font-semibold text-sm', rule.label));
        row.appendChild(el('span', 'text-sm text-secondary', rule.value));
        rulesList.appendChild(row);
      });
      mockCard.appendChild(rulesList);
    }

    var startRow = el('div', 'row-wrap');
    var startMockBtn = el('button', 'btn btn-primary btn-lg', 'Bắt đầu thi thử');
    startMockBtn.type = 'button';
    startMockBtn.disabled = isEmptyBank || effectiveMockCount === 0;
    startMockBtn.addEventListener('click', function () {
      if (isEmptyBank || effectiveMockCount === 0) {
        if (App && typeof App.showToast === 'function') {
          App.showToast('Môn học chưa có câu hỏi để bắt đầu thi thử.', 'error');
        }
        return;
      }
      var picked = QuizApp.Engine && typeof QuizApp.Engine.shuffleArray === 'function'
        ? QuizApp.Engine.shuffleArray(questions).slice(0, effectiveMockCount)
        : questions.slice(0, effectiveMockCount);
      startExamSession(
        state,
        picked,
        mockCfg.durationMinutes,
        'Thi thử (' + effectiveMockCount + ' câu)',
        {
          preserveQuestionOrder: false,
          preserveOptionOrder: false,
          defaultSourceType: 'bank',
          examSetId: null
        }
      );
    });
    startRow.appendChild(startMockBtn);
    mockCard.appendChild(startRow);

    grid.appendChild(mockCard);
    grid.appendChild(buildHistoryCard(state, history));
    rootWrap.appendChild(grid);
    container.appendChild(rootWrap);
  }

  /* ========================================================================
     Sub-view 2: Active Exam (Timer, Navigator, Anti-Reset Persistence)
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

    var cancelExamBtn = el('button', 'btn btn-outline btn-sm', 'Thoát / Hủy bài đang làm');
    cancelExamBtn.type = 'button';

    var submitBtn = el('button', 'btn btn-primary btn-sm', 'Nộp bài');
    submitBtn.type = 'button';

    topRight.appendChild(navToggleBtn);
    topRight.appendChild(cancelExamBtn);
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

    state.pagehideHandler = function () {
      if (state === activeState && state.phase === 'active' && !state.isSubmitted) {
        persistActiveExamSession(state, false);
      }
    };
    root.addEventListener('pagehide', state.pagehideHandler);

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
              persistActiveExamSession(state, false);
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
        persistActiveExamSession(state, false);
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
          persistActiveExamSession(state, false);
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
          persistActiveExamSession(state, false);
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
            persistActiveExamSession(state, false);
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

      if (Storage && typeof Storage.clearActiveExamSession === 'function') {
        Storage.clearActiveExamSession(subjectMeta.code, state.subMode);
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

    function requestCancelExam() {
      if (state.isSubmitted || state.token !== renderToken) {
        return;
      }
      if (!App || typeof App.showConfirm !== 'function') {
        if (Storage && typeof Storage.clearActiveExamSession === 'function') {
          Storage.clearActiveExamSession(subjectMeta.code, state.subMode);
        }
        state.phase = 'setup';
        state.examQuestions = [];
        state.userAnswers = {};
        state.markedIndices = new Set();
        renderSetupView(state);
        return;
      }
      closeDrawer(false);
      App.showConfirm({
        title: 'Hủy bài đang làm',
        message: 'Bạn có chắc chắn muốn thoát và hủy lượt làm bài hiện tại? Tiến độ chưa nộp của lượt này sẽ bị xóa.',
        confirmText: 'Hủy bài',
        cancelText: 'Tiếp tục làm',
        danger: true
      }).then(function (confirmed) {
        if (state.token !== renderToken || state.isSubmitted || state.phase !== 'active') {
          return;
        }
        if (confirmed) {
          clearTimer();
          detachGlobalListeners();
          if (Storage && typeof Storage.clearActiveExamSession === 'function') {
            Storage.clearActiveExamSession(subjectMeta.code, state.subMode);
          }
          state.phase = 'setup';
          state.examQuestions = [];
          state.userAnswers = {};
          state.markedIndices = new Set();
          state.examSetId = null;
          state.scopeLabel = '';
          renderSetupView(state);
        }
      });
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

    cancelExamBtn.addEventListener('click', requestCancelExam);
    submitBtn.addEventListener('click', requestManualSubmit);

    var lastSavedSecond = -1;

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

      if (remainingSec !== lastSavedSecond) {
        lastSavedSecond = remainingSec;
        persistActiveExamSession(state, false);
      }
    }

    buildNavigatorGrids();
    renderCurrentQuestion();
    updateTimerTick();

    if (!state.isSubmitted && state.phase === 'active') {
      state.timerId = setInterval(updateTimerTick, 250);
    }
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

    var backSubjectBtn = el('button', 'btn btn-outline', '← Về trang môn');
    backSubjectBtn.type = 'button';
    backSubjectBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('subject', subjectMeta.code);
      }
    });
    actionRow.appendChild(backSubjectBtn);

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
        var preserveOrder = state.subMode === 'sets';
        startExamSession(state, missedQuestions, retryMinutes, retryScope, {
          preserveQuestionOrder: preserveOrder,
          preserveOptionOrder: preserveOrder,
          defaultSourceType: 'bank',
          examSetId: null
        });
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

    var goStudyBtn = el('button', 'btn btn-secondary', 'Luyện theo chương');
    goStudyBtn.type = 'button';
    goStudyBtn.addEventListener('click', function () {
      if (App && typeof App.navigate === 'function') {
        App.navigate('study', subjectMeta.code, { mode: 'chapter' });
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

        var ansSummary = el('div', 'review-answer-summary');
        var userChoiceSpan = el('span', 'font-semibold');
        userChoiceSpan.textContent = 'Bạn chọn: ' + (item.selectedKey ? item.selectedKey : 'Chưa chọn');
        var correctSpan = el('span', 'font-semibold');
        correctSpan.textContent = 'Đáp án đúng: ' + item.correctDisplayKey;
        ansSummary.appendChild(userChoiceSpan);
        ansSummary.appendChild(correctSpan);
        card.appendChild(ansSummary);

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
     Public Mount Contract: render(container, subjectMeta, options) & cleanup()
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

    var modeResolution = resolveSubMode(options);

    activeState = {
      token: token,
      container: container,
      subjectMeta: subjectMeta,
      bank: bank,
      subMode: modeResolution.subMode,
      isModeLocked: modeResolution.isModeLocked,
      phase: 'setup',
      examSetId: null,
      scopeLabel: '',
      examQuestions: [],
      userAnswers: {},
      markedIndices: new Set(),
      currentIndex: 0,
      durationLimitSec: DEFAULT_MINUTES * 60,
      startTime: 0,
      endTime: 0,
      timerId: null,
      keydownHandler: null,
      pagehideHandler: null,
      isSubmitted: false,
      isDrawerOpen: false,
      result: null,
      isHistoryDetail: false,
      historyEntryDate: '',
      reviewFilter: 'all'
    };

    if (!tryRestoreActiveSession(activeState)) {
      renderSetupView(activeState);
    }
  }

  QuizApp.ExamView = {
    render: render,
    cleanup: cleanup,
    getMockConfig: getMockConfig
  };
})(typeof window !== 'undefined' ? window : globalThis);
