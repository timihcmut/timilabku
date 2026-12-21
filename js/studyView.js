(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});
  var OPTION_KEYS = ['A', 'B', 'C', 'D'];
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var renderToken = 0;
  var activeState = null;

  function createSvgIcon(type) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (type === 'flag') {
      var path1 = document.createElementNS(SVG_NS, 'path');
      path1.setAttribute('d', 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z');
      var line1 = document.createElementNS(SVG_NS, 'line');
      line1.setAttribute('x1', '4');
      line1.setAttribute('y1', '22');
      line1.setAttribute('x2', '4');
      line1.setAttribute('y2', '15');
      svg.appendChild(path1);
      svg.appendChild(line1);
    } else if (type === 'arrow-left') {
      var lPath = document.createElementNS(SVG_NS, 'path');
      lPath.setAttribute('d', 'M15 18l-6-6 6-6');
      svg.appendChild(lPath);
    } else if (type === 'arrow-right') {
      var rPath = document.createElementNS(SVG_NS, 'path');
      rPath.setAttribute('d', 'M9 18l6-6-6-6');
      svg.appendChild(rPath);
    } else if (type === 'rotate-ccw') {
      var p1 = document.createElementNS(SVG_NS, 'polyline');
      p1.setAttribute('points', '1 4 1 10 7 10');
      var p2 = document.createElementNS(SVG_NS, 'path');
      p2.setAttribute('d', 'M3.51 15a9 9 0 1 0 2.13-9.36L1 10');
      svg.appendChild(p1);
      svg.appendChild(p2);
    } else if (type === 'check') {
      var cPath = document.createElementNS(SVG_NS, 'polyline');
      cPath.setAttribute('points', '20 6 9 17 4 12');
      svg.appendChild(cPath);
    } else if (type === 'exam') {
      var eRect = document.createElementNS(SVG_NS, 'rect');
      eRect.setAttribute('x', '3');
      eRect.setAttribute('y', '4');
      eRect.setAttribute('width', '18');
      eRect.setAttribute('height', '16');
      eRect.setAttribute('rx', '2');
      var ePath = document.createElementNS(SVG_NS, 'path');
      ePath.setAttribute('d', 'M9 10l2 2 4-4');
      svg.appendChild(eRect);
      svg.appendChild(ePath);
    }

    return svg;
  }

  function navigateTo(viewName, subjectCode, options) {
    if (QuizApp.App && typeof QuizApp.App.navigate === 'function') {
      QuizApp.App.navigate(viewName, subjectCode, options);
    } else if (viewName === 'exam' && subjectCode) {
      var hash = '#exam/' + encodeURIComponent(subjectCode);
      if (options && options.mode) {
        hash += '?mode=' + encodeURIComponent(options.mode);
      }
      root.location.hash = hash;
    } else if (viewName === 'subject' && subjectCode) {
      root.location.hash = '#subject/' + encodeURIComponent(subjectCode);
    } else {
      root.location.hash = '#home';
    }
  }

  function syncUrlHash(state) {
    if (!state || !state.subjectMeta || !state.subjectMeta.code) return;
    try {
      var params = new URLSearchParams();
      if (state.scopeMode === 'chapter') {
        params.set('mode', 'chapter');
        if (state.selectedTopic) {
          params.set('topic', state.selectedTopic);
        }
      } else if (state.selectedTopic) {
        params.set('topic', state.selectedTopic);
      }
      var qs = params.toString();
      var targetHash = '#study/' + encodeURIComponent(state.subjectMeta.code) + (qs ? '?' + qs : '');
      if (root.location && root.location.hash !== targetHash && root.history && typeof root.history.replaceState === 'function') {
        root.history.replaceState(null, '', targetHash);
      }
    } catch (err) {
      // Ignore history errors
    }
  }

  function persistStudySession(state) {
    if (!state || !state.subjectMeta || !state.subjectMeta.code) return;
    var Storage = QuizApp.Storage;
    if (!Storage || typeof Storage.saveActiveStudySession !== 'function') return;

    var answersObj = {};
    state.sessionAnswers.forEach(function (val, qId) {
      if (val && val.selectedKey) {
        answersObj[qId] = {
          selectedKey: val.selectedKey,
          isCorrect: Boolean(val.isCorrect)
        };
      }
    });

    var currentQ = Array.isArray(state.displayedQuestions) && state.displayedQuestions[state.currentIndex]
      ? state.displayedQuestions[state.currentIndex]
      : null;

    Storage.saveActiveStudySession(state.subjectMeta.code, {
      version: 1,
      subjectCode: state.subjectMeta.code,
      scopeMode: state.scopeMode === 'chapter' ? 'chapter' : 'all',
      selectedTopic: state.selectedTopic || null,
      activeTab: state.activeTab || 'all',
      currentIndex: state.currentIndex || 0,
      currentQuestionId: currentQ ? currentQ.id : null,
      retryWrongIds: state.retryWrongIds ? Array.from(state.retryWrongIds) : null,
      sessionAnswers: answersObj
    });
  }

  function notifyToast(message, type) {
    if (QuizApp.App && typeof QuizApp.App.showToast === 'function') {
      QuizApp.App.showToast(message, type);
    }
  }

  function renderLoading(container, message) {
    container.textContent = '';
    var box = document.createElement('div');
    box.className = 'loading-state';

    var spinner = document.createElement('div');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');

    var text = document.createElement('p');
    text.className = 'text-secondary';
    text.textContent = message || 'Đang tải bộ câu hỏi...';

    box.appendChild(spinner);
    box.appendChild(text);
    container.appendChild(box);
  }

  function renderError(container, message, onRetry) {
    container.textContent = '';
    var box = document.createElement('div');
    box.className = 'error-banner';

    var title = document.createElement('h2');
    title.className = 'card-title';
    title.textContent = 'Không thể tải bộ câu hỏi';

    var msg = document.createElement('p');
    msg.className = 'text-secondary';
    msg.textContent =
      message ||
      'Đã xảy ra lỗi khi tải dữ liệu câu hỏi. Vui lòng thử lại hoặc quay về Trang chủ.';

    var actions = document.createElement('div');
    actions.className = 'row-wrap';

    if (typeof onRetry === 'function') {
      var retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-primary';
      retryBtn.textContent = 'Thử lại';
      retryBtn.addEventListener('click', onRetry);
      actions.appendChild(retryBtn);
    }

    var homeBtn = document.createElement('button');
    homeBtn.type = 'button';
    homeBtn.className = 'btn btn-outline';
    homeBtn.textContent = 'Quay lại Trang chủ';
    homeBtn.addEventListener('click', function () {
      navigateTo('home');
    });
    actions.appendChild(homeBtn);

    box.appendChild(title);
    box.appendChild(msg);
    box.appendChild(actions);
    container.appendChild(box);
  }

  function renderEmptyBank(container, subjectMeta) {
    container.textContent = '';
    var box = document.createElement('div');
    box.className = 'empty-state';

    var title = document.createElement('h2');
    title.className = 'card-title';
    title.textContent = 'Chưa có câu hỏi để học';

    var desc = document.createElement('p');
    desc.className = 'text-secondary';
    desc.textContent =
      'Môn học "' +
      (subjectMeta && subjectMeta.name ? subjectMeta.name : '') +
      '" hiện chưa có câu hỏi nào trong ngân hàng đề.';

    var homeBtn = document.createElement('button');
    homeBtn.type = 'button';
    homeBtn.className = 'btn btn-primary';
    homeBtn.textContent = 'Quay lại Trang chủ';
    homeBtn.addEventListener('click', function () {
      navigateTo('home');
    });

    box.appendChild(title);
    box.appendChild(desc);
    box.appendChild(homeBtn);
    container.appendChild(box);
  }

  function collectDistinctTopics(questions) {
    var seen = new Set();
    var topics = [];
    for (var i = 0; i < questions.length; i += 1) {
      var topic = questions[i] && questions[i].topic ? questions[i].topic : 'Kiến thức chung';
      if (!seen.has(topic)) {
        seen.add(topic);
        topics.push(topic);
      }
    }
    return topics;
  }

  function computeCounts(state) {
    var wrongSet = new Set(state.progress.wrongQuestions || []);
    var flaggedSet = new Set(state.progress.flaggedQuestions || []);
    var studiedSet = new Set(state.progress.studiedIds || []);

    var wrongCount = 0;
    var flaggedCount = 0;
    var studiedCount = 0;

    for (var i = 0; i < state.questions.length; i += 1) {
      var qId = state.questions[i].id;
      if (wrongSet.has(qId)) {
        wrongCount += 1;
      }
      if (flaggedSet.has(qId)) {
        flaggedCount += 1;
      }
      if (studiedSet.has(qId)) {
        studiedCount += 1;
      }
    }

    return {
      all: state.questions.length,
      wrong: wrongCount,
      flagged: flaggedCount,
      studied: studiedCount
    };
  }

  function computeFilteredQuestions(state) {
    if (state.retryWrongIds && state.retryWrongIds.size > 0) {
      return state.questions.filter(function (q) {
        return state.retryWrongIds.has(q.id);
      });
    }
    var wrongSet = new Set(state.progress.wrongQuestions || []);
    var flaggedSet = new Set(state.progress.flaggedQuestions || []);
    var topicFilter = state.selectedTopic;

    return state.questions.filter(function (q) {
      if (state.activeTab === 'wrong' && !wrongSet.has(q.id)) {
        return false;
      }
      if (state.activeTab === 'flagged' && !flaggedSet.has(q.id)) {
        return false;
      }
      if (topicFilter && q.topic !== topicFilter) {
        return false;
      }
      return true;
    });
  }

  function getSessionStats(state) {
    var correct = 0;
    var wrongIds = [];
    var scopeIds = null;
    if (state.retryWrongIds && state.retryWrongIds.size > 0) {
      scopeIds = state.retryWrongIds;
    }
    state.sessionAnswers.forEach(function (val, qId) {
      if (scopeIds && !scopeIds.has(qId)) return;
      if (val && val.isCorrect) {
        correct += 1;
      } else {
        wrongIds.push(qId);
      }
    });
    return { correct: correct, wrongIds: wrongIds };
  }

  function startSessionRetryWrong(state, wrongIds) {
    if (!Array.isArray(wrongIds) || wrongIds.length === 0) return;
    state.retryWrongIds = new Set(wrongIds);
    for (var i = 0; i < wrongIds.length; i += 1) {
      state.sessionAnswers.delete(wrongIds[i]);
    }
    state.currentIndex = 0;
    refreshDisplayedQuestions(state);
    renderSessionBanner(state);
    renderQuestionArea(state);
    renderNavigatorStrip(state);
    persistStudySession(state);
    notifyToast('Bắt đầu làm lại ' + wrongIds.length + ' câu làm sai trong lượt này.', 'info');
  }

  function renderSessionBanner(state) {
    var host = state.refs.sessionBannerHost;
    if (!host) return;
    host.textContent = '';

    var stats = getSessionStats(state);
    var inRetry = Boolean(state.retryWrongIds && state.retryWrongIds.size > 0);
    if (!inRetry && stats.wrongIds.length === 0) {
      host.classList.add('hidden');
      return;
    }
    host.classList.remove('hidden');

    var bar = document.createElement('div');
    bar.className = 'card study-session-banner';

    var info = document.createElement('div');
    info.className = 'row-wrap';

    if (inRetry) {
      var retryBadge = document.createElement('span');
      retryBadge.className = 'badge badge-warning';
      retryBadge.textContent = 'Đang làm lại câu sai';
      info.appendChild(retryBadge);

      var progTxt = document.createElement('span');
      progTxt.className = 'text-sm font-semibold';
      var answeredInRetry = stats.correct + stats.wrongIds.length;
      progTxt.textContent = 'Đã trả lời ' + answeredInRetry + '/' + state.retryWrongIds.size + ' câu (Đúng: ' + stats.correct + ' · Sai: ' + stats.wrongIds.length + ')';
      info.appendChild(progTxt);
    } else {
      var sTxt = document.createElement('span');
      sTxt.className = 'text-sm font-semibold';
      sTxt.textContent = 'Lượt hiện tại: Đúng ' + stats.correct + ' câu · Sai ' + stats.wrongIds.length + ' câu';
      info.appendChild(sTxt);
    }

    var actions = document.createElement('div');
    actions.className = 'row-wrap';

    if (stats.wrongIds.length > 0) {
      var retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-warning btn-sm';
      retryBtn.textContent = inRetry
        ? 'Làm lại ' + stats.wrongIds.length + ' câu vẫn sai'
        : 'Làm lại ' + stats.wrongIds.length + ' câu sai lượt này';
      retryBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        startSessionRetryWrong(state, stats.wrongIds);
      });
      actions.appendChild(retryBtn);
    }

    if (inRetry) {
      var exitBtn = document.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = 'btn btn-outline btn-sm';
      exitBtn.textContent = 'Thoát làm lại';
      exitBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        state.retryWrongIds = null;
        state.currentIndex = 0;
        refreshDisplayedQuestions(state);
        renderSessionBanner(state);
        renderQuestionArea(state);
        renderNavigatorStrip(state);
        persistStudySession(state);
      });
      actions.appendChild(exitBtn);
    }

    bar.appendChild(info);
    bar.appendChild(actions);
    host.appendChild(bar);
  }

  function refreshDisplayedQuestions(state, targetQuestionId) {
    state.displayedQuestions = computeFilteredQuestions(state);
    if (state.displayedQuestions.length === 0) {
      state.currentIndex = 0;
      return;
    }
    if (targetQuestionId) {
      var foundIndex = state.displayedQuestions.findIndex(function (q) {
        return q.id === targetQuestionId;
      });
      if (foundIndex !== -1) {
        state.currentIndex = foundIndex;
        return;
      }
    }
    if (state.currentIndex >= state.displayedQuestions.length) {
      state.currentIndex = state.displayedQuestions.length - 1;
    }
    if (state.currentIndex < 0) {
      state.currentIndex = 0;
    }
  }

  function updateSummaryAndTabCounts(state) {
    var counts = computeCounts(state);
    if (state.refs.studiedBadge) {
      state.refs.studiedBadge.textContent = 'Đã ôn ' + counts.studied + '/' + counts.all + ' câu';
    }
    if (state.refs.tabCountAll) {
      state.refs.tabCountAll.textContent = String(counts.all);
    }
    if (state.refs.tabCountWrong) {
      state.refs.tabCountWrong.textContent = String(counts.wrong);
    }
    if (state.refs.tabCountFlagged) {
      state.refs.tabCountFlagged.textContent = String(counts.flagged);
    }

    var tabKeys = ['all', 'wrong', 'flagged'];
    for (var i = 0; i < tabKeys.length; i += 1) {
      var key = tabKeys[i];
      var btn = state.refs.tabButtons[key];
      if (btn) {
        var isActive = state.activeTab === key;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', String(isActive));
      }
    }
  }

  function renderStudyProgressBar(state) {
    var host = state.refs.progressHost;
    if (!host) return;
    host.textContent = '';

    var isChapter = state.scopeMode === 'chapter' && Boolean(state.selectedTopic);
    var scoped = isChapter
      ? state.questions.filter(function (q) { return q.topic === state.selectedTopic; })
      : state.questions;

    var studiedSet = new Set(state.progress.studiedIds || []);
    var wrongSet = new Set(state.progress.wrongQuestions || []);
    var flaggedSet = new Set(state.progress.flaggedQuestions || []);
    var studyAnswers = state.progress.studyAnswers && typeof state.progress.studyAnswers === 'object'
      ? state.progress.studyAnswers
      : {};

    var total = scoped.length;
    var studied = 0;
    var correct = 0;
    var wrong = 0;
    var flagged = 0;

    for (var i = 0; i < total; i += 1) {
      var qId = scoped[i].id;
      var isStudied = studiedSet.has(qId);
      var isWrong = wrongSet.has(qId);
      if (isStudied) {
        studied += 1;
        var ans = studyAnswers[qId];
        if ((ans && ans.isCorrect) || (!ans && !isWrong)) {
          correct += 1;
        }
      }
      if (isWrong) wrong += 1;
      if (flaggedSet.has(qId)) flagged += 1;
    }

    var studiedPct = total > 0 ? Math.min(100, Math.round((studied / total) * 100)) : 0;
    var correctPct = total > 0 ? Math.min(100, Math.round((correct / total) * 100)) : 0;
    var remaining = Math.max(0, total - studied);

    var card = document.createElement('div');
    card.className = 'card study-progress-card stack-sm';

    var header = document.createElement('div');
    header.className = 'study-progress-header';

    var labelEl = document.createElement('span');
    labelEl.className = 'text-sm font-bold wrap-anywhere';
    labelEl.textContent = isChapter ? 'Tiến độ chương: ' + state.selectedTopic : 'Tiến độ ôn tập toàn môn';

    var pctEl = document.createElement('span');
    pctEl.className = 'badge ' + (correctPct === 100 ? 'badge-success' : 'badge-primary');
    pctEl.textContent = 'Đã ôn ' + studied + '/' + total + ' câu (' + studiedPct + '%)';

    header.appendChild(labelEl);
    header.appendChild(pctEl);

    var hasSecondary = studiedPct > correctPct;
    var track = document.createElement('div');
    track.className = hasSecondary ? 'progress-track is-dual' : 'progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(studiedPct));
    track.setAttribute('aria-label', labelEl.textContent);

    if (hasSecondary) {
      var studiedFill = document.createElement('div');
      studiedFill.className = 'progress-fill-secondary';
      studiedFill.style.width = studiedPct + '%';
      track.appendChild(studiedFill);
    }

    var correctFill = document.createElement('div');
    correctFill.className = 'progress-fill is-success';
    correctFill.style.width = correctPct + '%';
    track.appendChild(correctFill);

    var statsRow = document.createElement('div');
    statsRow.className = 'subject-metrics';

    var statsItems = [
      'Làm đúng: ' + correct + ' (' + correctPct + '%)',
      'Cần ôn lại (sai): ' + wrong,
      'Chưa làm: ' + remaining,
      'Đánh dấu: ' + flagged
    ];
    for (var s = 0; s < statsItems.length; s += 1) {
      var pill = document.createElement('span');
      pill.className = 'subject-metric-pill';
      pill.textContent = statsItems[s];
      statsRow.appendChild(pill);
    }

    card.appendChild(header);
    card.appendChild(track);
    card.appendChild(statsRow);
    host.appendChild(card);
  }

  function renderNavigatorStrip(state) {
    var host = state.refs.navStripHost;
    host.textContent = '';

    var list = state.displayedQuestions;
    if (!list || list.length === 0) {
      host.classList.add('hidden');
      return;
    }
    host.classList.remove('hidden');

    var card = document.createElement('div');
    card.className = 'card study-nav-strip';

    var header = document.createElement('div');
    header.className = 'card-header';

    var title = document.createElement('h3');
    title.className = 'card-title';
    title.textContent = 'Danh sách câu hỏi (' + list.length + ')';

    var hint = document.createElement('span');
    hint.className = 'text-xs text-muted';
    hint.textContent = 'Chấm cam: Đánh dấu cần ôn lại';

    header.appendChild(title);
    header.appendChild(hint);

    var grid = document.createElement('div');
    grid.className = 'navigator-grid';

    var flaggedSet = new Set(state.progress.flaggedQuestions || []);

    for (var i = 0; i < list.length; i += 1) {
      (function (idx, q) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'nav-q-btn';
        btn.textContent = String(idx + 1);
        btn.setAttribute('aria-label', 'Chuyển đến câu ' + (idx + 1));

        var sessionAns = state.sessionAnswers.get(q.id);
        if (sessionAns) {
          btn.classList.add(sessionAns.isCorrect ? 'is-correct' : 'is-wrong');
        }
        if (flaggedSet.has(q.id)) {
          btn.classList.add('is-marked');
        }
        if (idx === state.currentIndex) {
          btn.classList.add('is-current');
          btn.setAttribute('aria-current', 'step');
        }

        btn.addEventListener('click', function () {
          if (state !== activeState || idx === state.currentIndex) return;
          var targetId = q.id;
          refreshDisplayedQuestions(state, targetId);
          renderQuestionArea(state);
          renderNavigatorStrip(state);
          persistStudySession(state);
        });

        grid.appendChild(btn);
      })(i, list[i]);
    }

    card.appendChild(header);
    card.appendChild(grid);
    host.appendChild(card);
  }

  function renderEmptyFilteredState(state, host) {
    var box = document.createElement('div');
    box.className = 'empty-state';

    var title = document.createElement('h3');
    title.className = 'card-title';

    var msg = document.createElement('p');
    msg.className = 'text-secondary';

    if (state.activeTab === 'wrong') {
      title.textContent = 'Không có câu làm sai';
      msg.textContent = state.selectedTopic
        ? 'Không có câu làm sai nào thuộc chủ đề "' + state.selectedTopic + '".'
        : 'Bạn hiện không có câu nào trong danh sách câu làm sai.';
    } else if (state.activeTab === 'flagged') {
      title.textContent = 'Chưa có câu đánh dấu';
      msg.textContent = state.selectedTopic
        ? 'Không có câu khó / cần ôn lại nào thuộc chủ đề "' + state.selectedTopic + '".'
        : 'Bạn chưa đánh dấu câu nào là "Câu khó / Cần ôn lại".';
    } else {
      title.textContent = 'Không tìm thấy câu hỏi';
      msg.textContent = 'Không có câu hỏi nào phù hợp với bộ lọc hiện tại.';
    }

    var resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-outline';
    resetBtn.textContent = 'Xem tất cả câu hỏi';
    resetBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.activeTab = 'all';
      state.scopeMode = 'all';
      state.selectedTopic = '';
      if (state.refs.topicSelect) {
        state.refs.topicSelect.value = '';
      }
      refreshDisplayedQuestions(state);
      syncScopeControls(state);
      syncUrlHash(state);
      updateSummaryAndTabCounts(state);
      renderStudyProgressBar(state);
      renderQuestionArea(state);
      renderNavigatorStrip(state);
      renderStudyMaterialsPanel(state);
      persistStudySession(state);
    });

    box.appendChild(title);
    box.appendChild(msg);
    box.appendChild(resetBtn);
    host.appendChild(box);
  }

  function renderQuestionArea(state) {
    var host = state.refs.questionHost;
    host.textContent = '';

    var list = state.displayedQuestions;
    if (!list || list.length === 0) {
      renderEmptyFilteredState(state, host);
      return;
    }

    if (state.currentIndex >= list.length) {
      state.currentIndex = list.length - 1;
    }
    if (state.currentIndex < 0) {
      state.currentIndex = 0;
    }

    var q = list[state.currentIndex];
    var sessionAns = state.sessionAnswers.get(q.id) || null;
    var isFlagged = (state.progress.flaggedQuestions || []).indexOf(q.id) !== -1;

    var card = document.createElement('article');
    card.className = 'card question-card';

    // Meta row: Câu X / Y, topic badge, flag toggle button
    var metaRow = document.createElement('div');
    metaRow.className = 'question-meta';

    var metaLeft = document.createElement('div');
    metaLeft.className = 'question-meta-left';

    var numberEl = document.createElement('span');
    numberEl.className = 'question-number';
    numberEl.textContent = 'Câu ' + (state.currentIndex + 1) + ' / ' + list.length;

    var topicEl = document.createElement('span');
    topicEl.className = 'question-topic';
    topicEl.textContent = q.topic || 'Kiến thức chung';

    metaLeft.appendChild(numberEl);
    metaLeft.appendChild(topicEl);

    var flagBtn = document.createElement('button');
    flagBtn.type = 'button';
    flagBtn.className = 'flag-btn' + (isFlagged ? ' is-flagged' : '');
    flagBtn.setAttribute('aria-pressed', String(isFlagged));
    flagBtn.appendChild(createSvgIcon('flag'));
    var flagLabel = document.createElement('span');
    flagLabel.textContent = isFlagged ? 'Đã đánh dấu ôn lại' : 'Câu khó / Cần ôn lại';
    flagBtn.appendChild(flagLabel);

    flagBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      var result = QuizApp.Storage.toggleFlaggedQuestion(state.subjectMeta.code, q.id);
      state.progress = result.progress;

      flagBtn.classList.toggle('is-flagged', result.flagged);
      flagBtn.setAttribute('aria-pressed', String(result.flagged));
      flagLabel.textContent = result.flagged ? 'Đã đánh dấu ôn lại' : 'Câu khó / Cần ôn lại';

      updateSummaryAndTabCounts(state);
      renderStudyProgressBar(state);
      renderNavigatorStrip(state);
    });

    metaRow.appendChild(metaLeft);
    metaRow.appendChild(flagBtn);
    card.appendChild(metaRow);

    // Question stem
    var stem = document.createElement('p');
    stem.className = 'question-stem';
    stem.textContent = q.question;
    card.appendChild(stem);

    // Options A/B/C/D
    var optionsList = document.createElement('div');
    optionsList.className = 'options-list';

    for (var i = 0; i < OPTION_KEYS.length; i += 1) {
      (function (optKey) {
        var optBtn = document.createElement('button');
        optBtn.type = 'button';
        optBtn.className = 'option-btn';

        if (sessionAns) {
          optBtn.disabled = true;
          if (optKey === sessionAns.selectedKey) {
            optBtn.classList.add('is-selected');
            optBtn.classList.add(sessionAns.isCorrect ? 'is-correct' : 'is-wrong');
          } else if (optKey === q.answer) {
            optBtn.classList.add('is-correct');
          } else {
            optBtn.classList.add('is-dimmed');
          }
        }

        var keyBadge = document.createElement('span');
        keyBadge.className = 'option-key';
        keyBadge.textContent = optKey;

        var textSpan = document.createElement('span');
        textSpan.className = 'option-text';
        textSpan.textContent = q.options && q.options[optKey] ? q.options[optKey] : '';

        optBtn.appendChild(keyBadge);
        optBtn.appendChild(textSpan);

        optBtn.addEventListener('click', function () {
          if (state !== activeState || state.sessionAnswers.has(q.id)) {
            return;
          }
          var isCorrect = optKey === q.answer;
          state.sessionAnswers.set(q.id, {
            selectedKey: optKey,
            isCorrect: isCorrect
          });
          state.progress = QuizApp.Storage.saveStudyAnswer(
            state.subjectMeta.code,
            q.id,
            optKey,
            isCorrect
          );

          // Update counts immediately; intentionally keep displayedQuestions intact
          // so the current card & feedback remain visible until user navigates or switches filter.
          updateSummaryAndTabCounts(state);
          syncScopeControls(state);
          renderStudyProgressBar(state);
          renderSessionBanner(state);
          renderQuestionArea(state);
          renderNavigatorStrip(state);
          persistStudySession(state);
        });

        optionsList.appendChild(optBtn);
      })(OPTION_KEYS[i]);
    }

    card.appendChild(optionsList);

    // Immediate feedback banner & explanation box (revealed once answered in current session)
    if (sessionAns) {
      var banner = document.createElement('div');
      banner.className = 'feedback-banner ' + (sessionAns.isCorrect ? 'is-correct' : 'is-wrong');
      banner.setAttribute('role', 'status');
      banner.textContent = sessionAns.isCorrect
        ? 'Chính xác!'
        : 'Chưa chính xác! Đáp án đúng là ' + q.answer;
      card.appendChild(banner);

      var explanationBox = document.createElement('div');
      explanationBox.className = 'explanation-box';

      var expTitle = document.createElement('strong');
      expTitle.className = 'explanation-title';
      expTitle.textContent = 'Giải thích:';

      var expBody = document.createElement('span');
      expBody.className = 'wrap-anywhere';
      expBody.textContent = q.explanation
        ? q.explanation
        : 'Chưa có giải thích chi tiết cho câu hỏi này.';

      explanationBox.appendChild(expTitle);
      explanationBox.appendChild(expBody);
      card.appendChild(explanationBox);
    }

    // Card footer actions
    var actionsRow = document.createElement('div');
    actionsRow.className = 'question-actions';

    var actionsLeft = document.createElement('div');
    actionsLeft.className = 'question-actions-left';

    var retryCardBtn = document.createElement('button');
    retryCardBtn.type = 'button';
    retryCardBtn.className = 'btn btn-outline btn-sm';
    retryCardBtn.disabled = !sessionAns;
    retryCardBtn.appendChild(createSvgIcon('rotate-ccw'));
    var retryText = document.createElement('span');
    retryText.textContent = 'Làm lại câu này';
    retryCardBtn.appendChild(retryText);
    retryCardBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.sessionAnswers.delete(q.id);
      renderQuestionArea(state);
      renderNavigatorStrip(state);
      persistStudySession(state);
    });
    actionsLeft.appendChild(retryCardBtn);

    if (state.activeTab === 'wrong') {
      var dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'btn btn-success btn-sm';
      dismissBtn.appendChild(createSvgIcon('check'));
      var dismissText = document.createElement('span');
      dismissText.textContent = 'Đã hiểu / Bỏ khỏi câu sai';
      dismissBtn.appendChild(dismissText);

      dismissBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        state.progress = QuizApp.Storage.removeWrongQuestion(state.subjectMeta.code, q.id);
        refreshDisplayedQuestions(state);
        updateSummaryAndTabCounts(state);
        renderStudyProgressBar(state);
        renderQuestionArea(state);
        renderNavigatorStrip(state);
        notifyToast('Đã bỏ câu hỏi khỏi danh sách câu làm sai.', 'success');
      });

      actionsLeft.appendChild(dismissBtn);
    }

    var actionsRight = document.createElement('div');
    actionsRight.className = 'question-actions-right';

    var prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-outline btn-sm';
    prevBtn.disabled = state.currentIndex <= 0;
    prevBtn.appendChild(createSvgIcon('arrow-left'));
    var prevText = document.createElement('span');
    prevText.textContent = 'Câu trước';
    prevBtn.appendChild(prevText);
    prevBtn.addEventListener('click', function () {
      if (state !== activeState || state.currentIndex <= 0) return;
      var prevQuestion = state.displayedQuestions[state.currentIndex - 1];
      refreshDisplayedQuestions(state, prevQuestion ? prevQuestion.id : null);
      renderQuestionArea(state);
      renderNavigatorStrip(state);
      persistStudySession(state);
    });

    var nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-primary btn-sm';
    nextBtn.disabled = state.currentIndex >= list.length - 1;
    var nextText = document.createElement('span');
    nextText.textContent = 'Câu tiếp';
    nextBtn.appendChild(nextText);
    nextBtn.appendChild(createSvgIcon('arrow-right'));
    nextBtn.addEventListener('click', function () {
      if (state !== activeState || state.currentIndex >= state.displayedQuestions.length - 1) return;
      var nextQuestion = state.displayedQuestions[state.currentIndex + 1];
      refreshDisplayedQuestions(state, nextQuestion ? nextQuestion.id : null);
      renderQuestionArea(state);
      renderNavigatorStrip(state);
      persistStudySession(state);
    });

    actionsRight.appendChild(prevBtn);
    actionsRight.appendChild(nextBtn);

    var footerStats = getSessionStats(state);
    if (sessionAns && state.currentIndex >= list.length - 1 && footerStats.wrongIds.length > 0) {
      var footerRetryBtn = document.createElement('button');
      footerRetryBtn.type = 'button';
      footerRetryBtn.className = 'btn btn-warning btn-sm';
      footerRetryBtn.textContent = 'Làm lại ' + footerStats.wrongIds.length + ' câu sai';
      footerRetryBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        startSessionRetryWrong(state, footerStats.wrongIds);
      });
      actionsRight.appendChild(footerRetryBtn);
    }

    actionsRow.appendChild(actionsLeft);
    actionsRow.appendChild(actionsRight);
    card.appendChild(actionsRow);

    host.appendChild(card);
  }

  function buildStudyShell(container, state) {
    container.textContent = '';

    // Header bar
    var headerBar = document.createElement('div');
    headerBar.className = 'view-header-bar';

    var titleWrap = document.createElement('div');
    titleWrap.className = 'stack-sm';

    var title = document.createElement('h1');
    title.className = 'view-title';
    title.textContent = 'Học tập: ' + state.subjectMeta.name;

    var badgesRow = document.createElement('div');
    badgesRow.className = 'row-wrap';

    var codeBadge = document.createElement('span');
    codeBadge.className = 'badge badge-code';
    codeBadge.textContent = state.subjectMeta.code;

    var studiedBadge = document.createElement('span');
    studiedBadge.className = 'badge badge-primary';
    state.refs.studiedBadge = studiedBadge;

    var untimedBadge = document.createElement('span');
    untimedBadge.className = 'badge badge-neutral';
    untimedBadge.textContent = 'Không giới hạn thời gian';

    badgesRow.appendChild(codeBadge);
    badgesRow.appendChild(studiedBadge);
    badgesRow.appendChild(untimedBadge);

    titleWrap.appendChild(title);
    titleWrap.appendChild(badgesRow);

    var headerActions = document.createElement('div');
    headerActions.className = 'row-wrap';

    var backSubjectBtn = document.createElement('button');
    backSubjectBtn.type = 'button';
    backSubjectBtn.className = 'btn btn-outline btn-sm';
    backSubjectBtn.appendChild(createSvgIcon('arrow-left'));
    var backSubjectText = document.createElement('span');
    backSubjectText.textContent = '← Về trang môn';
    backSubjectBtn.appendChild(backSubjectText);
    backSubjectBtn.addEventListener('click', function () {
      navigateTo('subject', state.subjectMeta.code);
    });
    headerActions.appendChild(backSubjectBtn);

    var goTheoryBtn = document.createElement('button');
    goTheoryBtn.type = 'button';
    goTheoryBtn.className = 'btn btn-outline btn-sm';
    goTheoryBtn.textContent = 'Học lý thuyết theo chương';
    goTheoryBtn.addEventListener('click', function () {
      var navOpts = state.selectedTopic ? { topic: state.selectedTopic } : null;
      navigateTo('theory', state.subjectMeta.code, navOpts);
    });
    headerActions.appendChild(goTheoryBtn);

    if (state.studyMaterials && state.studyMaterials.length > 0) {
      var toggleMatBtn = document.createElement('button');
      toggleMatBtn.type = 'button';
      toggleMatBtn.className = 'btn btn-outline btn-sm';
      toggleMatBtn.setAttribute('aria-expanded', String(state.showMaterials));
      toggleMatBtn.textContent = state.showMaterials ? 'Ẩn tài liệu học' : 'Tài liệu học (' + state.studyMaterials.length + ' chương)';
      state.refs.toggleMaterialsBtn = toggleMatBtn;
      toggleMatBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        state.showMaterials = !state.showMaterials;
        toggleMatBtn.setAttribute('aria-expanded', String(state.showMaterials));
        toggleMatBtn.textContent = state.showMaterials ? 'Ẩn tài liệu học' : 'Tài liệu học (' + state.studyMaterials.length + ' chương)';
        renderStudyMaterialsPanel(state);
      });
      headerActions.appendChild(toggleMatBtn);
    }

    var resetSessionBtn = document.createElement('button');
    resetSessionBtn.type = 'button';
    resetSessionBtn.className = 'btn btn-outline btn-sm';
    resetSessionBtn.appendChild(createSvgIcon('rotate-ccw'));
    var resetSessionText = document.createElement('span');
    resetSessionText.textContent = 'Làm mới lượt luyện';
    resetSessionBtn.appendChild(resetSessionText);
    resetSessionBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.sessionAnswers.clear();
      state.retryWrongIds = null;
      state.currentIndex = 0;
      if (QuizApp.Storage && typeof QuizApp.Storage.clearActiveStudySession === 'function') {
        QuizApp.Storage.clearActiveStudySession(state.subjectMeta.code);
      }
      refreshDisplayedQuestions(state);
      renderSessionBanner(state);
      renderQuestionArea(state);
      renderNavigatorStrip(state);
      notifyToast('Đã làm mới lượt luyện tập hiện tại.', 'info');
    });
    headerActions.appendChild(resetSessionBtn);

    var goSetsBtn = document.createElement('button');
    goSetsBtn.type = 'button';
    goSetsBtn.className = 'btn btn-secondary btn-sm';
    goSetsBtn.appendChild(createSvgIcon('exam'));
    var goSetsText = document.createElement('span');
    goSetsText.textContent = 'Luyện đề';
    goSetsBtn.appendChild(goSetsText);
    goSetsBtn.addEventListener('click', function () {
      navigateTo('exam', state.subjectMeta.code, { mode: 'sets' });
    });
    headerActions.appendChild(goSetsBtn);

    var goMockBtn = document.createElement('button');
    goMockBtn.type = 'button';
    goMockBtn.className = 'btn btn-outline btn-sm';
    goMockBtn.textContent = 'Thi thử';
    goMockBtn.addEventListener('click', function () {
      navigateTo('exam', state.subjectMeta.code, { mode: 'mock' });
    });
    headerActions.appendChild(goMockBtn);

    headerBar.appendChild(titleWrap);
    headerBar.appendChild(headerActions);
    container.appendChild(headerBar);

    // Study Materials Collapsible Host
    var materialsHost = document.createElement('div');
    state.refs.materialsHost = materialsHost;
    container.appendChild(materialsHost);

    // Study Progress Bar Host
    var progressHost = document.createElement('div');
    state.refs.progressHost = progressHost;
    container.appendChild(progressHost);

    // Controls card (Scope mode + Chapter selector + Filter tabs + Topic select)
    var controlsCard = document.createElement('div');
    controlsCard.className = 'card study-controls-card stack-md';

    var topics = collectDistinctTopics(state.questions);
    if (topics.length > 1) {
      var scopeBar = document.createElement('div');
      scopeBar.className = 'scope-bar';

      var scopeSwitch = document.createElement('div');
      scopeSwitch.className = 'tabs';
      scopeSwitch.setAttribute('role', 'group');
      scopeSwitch.setAttribute('aria-label', 'Phạm vi học tập');

      var btnScopeAll = document.createElement('button');
      btnScopeAll.type = 'button';
      btnScopeAll.className = 'tab-btn';
      btnScopeAll.textContent = 'Học tất cả (' + state.questions.length + ' câu)';

      var btnScopeChap = document.createElement('button');
      btnScopeChap.type = 'button';
      btnScopeChap.className = 'tab-btn';
      btnScopeChap.textContent = 'Học theo chương (' + topics.length + ')';

      scopeSwitch.appendChild(btnScopeAll);
      scopeSwitch.appendChild(btnScopeChap);
      scopeBar.appendChild(scopeSwitch);

      var chapterPillsHost = document.createElement('div');
      chapterPillsHost.className = 'chapter-pills-grid';
      state.refs.chapterPillsHost = chapterPillsHost;
      state.refs.btnScopeAll = btnScopeAll;
      state.refs.btnScopeChap = btnScopeChap;

      btnScopeAll.addEventListener('click', function () {
        if (state !== activeState) return;
        state.retryWrongIds = null;
        state.scopeMode = 'all';
        state.selectedTopic = '';
        state.currentIndex = 0;
        if (state.refs.topicSelect) {
          state.refs.topicSelect.value = '';
        }
        refreshDisplayedQuestions(state);
        syncScopeControls(state);
        syncUrlHash(state);
        updateSummaryAndTabCounts(state);
        renderStudyProgressBar(state);
        renderSessionBanner(state);
        renderQuestionArea(state);
        renderNavigatorStrip(state);
        renderStudyMaterialsPanel(state);
        persistStudySession(state);
      });

      btnScopeChap.addEventListener('click', function () {
        if (state !== activeState) return;
        state.retryWrongIds = null;
        state.scopeMode = 'chapter';
        if (!state.selectedTopic && topics.length > 0) {
          state.selectedTopic = topics[0];
        }
        state.currentIndex = 0;
        if (state.refs.topicSelect) {
          state.refs.topicSelect.value = state.selectedTopic;
        }
        refreshDisplayedQuestions(state);
        syncScopeControls(state);
        syncUrlHash(state);
        updateSummaryAndTabCounts(state);
        renderStudyProgressBar(state);
        renderSessionBanner(state);
        renderQuestionArea(state);
        renderNavigatorStrip(state);
        renderStudyMaterialsPanel(state);
        persistStudySession(state);
      });

      controlsCard.appendChild(scopeBar);
      controlsCard.appendChild(chapterPillsHost);
    }

    var filtersRow = document.createElement('div');
    filtersRow.className = 'study-filters-row';

    var tabs = document.createElement('div');
    tabs.className = 'tabs';
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Bộ lọc câu hỏi');

    var tabDefs = [
      { key: 'all', label: 'Tất cả', countRef: 'tabCountAll' },
      { key: 'wrong', label: 'Câu làm sai', countRef: 'tabCountWrong' },
      { key: 'flagged', label: 'Câu khó / Cần ôn lại', countRef: 'tabCountFlagged' }
    ];

    for (var i = 0; i < tabDefs.length; i += 1) {
      (function (def) {
        var tabBtn = document.createElement('button');
        tabBtn.type = 'button';
        tabBtn.className = 'tab-btn';

        var labelSpan = document.createElement('span');
        labelSpan.textContent = def.label;

        var countSpan = document.createElement('span');
        countSpan.className = 'tab-count';
        countSpan.textContent = '0';

        tabBtn.appendChild(labelSpan);
        tabBtn.appendChild(countSpan);

        tabBtn.addEventListener('click', function () {
          if (state !== activeState || state.activeTab === def.key) return;
          state.retryWrongIds = null;
          state.activeTab = def.key;
          state.currentIndex = 0;
          refreshDisplayedQuestions(state);
          updateSummaryAndTabCounts(state);
          syncScopeControls(state);
          renderStudyProgressBar(state);
          renderSessionBanner(state);
          renderQuestionArea(state);
          renderNavigatorStrip(state);
          persistStudySession(state);
        });

        state.refs.tabButtons[def.key] = tabBtn;
        state.refs[def.countRef] = countSpan;
        tabs.appendChild(tabBtn);
      })(tabDefs[i]);
    }

    var topicWrap = document.createElement('div');
    topicWrap.className = 'topic-select-wrap';

    var topicLabel = document.createElement('label');
    topicLabel.className = 'sr-only';
    topicLabel.setAttribute('for', 'study-topic-filter');
    topicLabel.textContent = 'Lọc theo chủ đề';

    var topicSelect = document.createElement('select');
    topicSelect.id = 'study-topic-filter';
    topicSelect.className = 'select';
    topicSelect.setAttribute('aria-label', 'Lọc theo chủ đề');

    var allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'Tất cả chủ đề';
    topicSelect.appendChild(allOpt);

    for (var t = 0; t < topics.length; t += 1) {
      var opt = document.createElement('option');
      opt.value = topics[t];
      opt.textContent = topics[t];
      topicSelect.appendChild(opt);
    }
    topicSelect.value = state.selectedTopic || '';

    topicSelect.addEventListener('change', function () {
      if (state !== activeState) return;
      state.retryWrongIds = null;
      state.selectedTopic = topicSelect.value;
      state.scopeMode = state.selectedTopic ? 'chapter' : 'all';
      state.currentIndex = 0;
      refreshDisplayedQuestions(state);
      syncScopeControls(state);
      syncUrlHash(state);
      renderStudyProgressBar(state);
      renderSessionBanner(state);
      renderQuestionArea(state);
      renderNavigatorStrip(state);
      renderStudyMaterialsPanel(state);
      persistStudySession(state);
    });

    state.refs.topicSelect = topicSelect;
    topicWrap.appendChild(topicLabel);
    topicWrap.appendChild(topicSelect);

    filtersRow.appendChild(tabs);
    filtersRow.appendChild(topicWrap);
    controlsCard.appendChild(filtersRow);
    container.appendChild(controlsCard);

    // Session Retry-Wrong Banner Host
    var sessionBannerHost = document.createElement('div');
    state.refs.sessionBannerHost = sessionBannerHost;
    container.appendChild(sessionBannerHost);

    // Question card host
    var questionHost = document.createElement('div');
    state.refs.questionHost = questionHost;
    container.appendChild(questionHost);

    // Navigator strip host
    var navStripHost = document.createElement('div');
    state.refs.navStripHost = navStripHost;
    container.appendChild(navStripHost);
  }

  function syncScopeControls(state) {
    var isChapter = state.scopeMode === 'chapter' && Boolean(state.selectedTopic);
    if (state.refs.btnScopeAll) {
      state.refs.btnScopeAll.classList.toggle('is-active', !isChapter);
      state.refs.btnScopeAll.setAttribute('aria-pressed', String(!isChapter));
    }
    if (state.refs.btnScopeChap) {
      state.refs.btnScopeChap.classList.toggle('is-active', isChapter);
      state.refs.btnScopeChap.setAttribute('aria-pressed', String(isChapter));
    }
    if (state.refs.switchExamText) {
      state.refs.switchExamText.textContent = isChapter ? 'Kiểm tra chương này' : 'Chuyển sang Ôn thi';
    }
    if (state.refs.chapterQuizBtn) {
      if (isChapter) {
        state.refs.chapterQuizBtn.classList.remove('hidden');
      } else {
        state.refs.chapterQuizBtn.classList.add('hidden');
      }
    }

    var pillsHost = state.refs.chapterPillsHost;
    if (!pillsHost) return;
    pillsHost.textContent = '';

    if (state.scopeMode !== 'chapter') {
      pillsHost.classList.add('hidden');
      return;
    }
    pillsHost.classList.remove('hidden');

    var studiedSet = new Set(state.progress.studiedIds || []);
    var topics = collectDistinctTopics(state.questions);
    var topicCounts = new Map();
    for (var i = 0; i < state.questions.length; i += 1) {
      var q = state.questions[i];
      var t = q.topic || 'Kiến thức chung';
      if (!topicCounts.has(t)) {
        topicCounts.set(t, { total: 0, studied: 0 });
      }
      var bucket = topicCounts.get(t);
      bucket.total += 1;
      if (studiedSet.has(q.id)) {
        bucket.studied += 1;
      }
    }

    for (var j = 0; j < topics.length; j += 1) {
      (function (topicName) {
        var stats = topicCounts.get(topicName) || { total: 0, studied: 0 };
        var pill = document.createElement('button');
        pill.type = 'button';
        var selected = state.selectedTopic === topicName;
        pill.className = 'chapter-pill-btn' + (selected ? ' is-selected' : '');
        pill.setAttribute('aria-pressed', String(selected));

        var topRow = document.createElement('span');
        topRow.className = 'chapter-pill-top';

        var titleEl = document.createElement('span');
        titleEl.className = 'chapter-pill-title';
        titleEl.textContent = topicName;

        var metaEl = document.createElement('span');
        metaEl.className = 'chapter-pill-meta';
        metaEl.textContent = stats.studied + '/' + stats.total + ' câu';

        topRow.appendChild(titleEl);
        topRow.appendChild(metaEl);
        pill.appendChild(topRow);

        var pillPct = stats.total > 0 ? Math.min(100, Math.round((stats.studied / stats.total) * 100)) : 0;
        var pillTrack = document.createElement('span');
        pillTrack.className = 'chapter-pill-progress';
        var pillFill = document.createElement('span');
        pillFill.className = 'chapter-pill-progress-fill' + (pillPct === 100 ? ' is-success' : '');
        pillFill.style.width = pillPct + '%';
        pillTrack.appendChild(pillFill);
        pill.appendChild(pillTrack);

        pill.addEventListener('click', function () {
          if (state !== activeState) return;
          state.retryWrongIds = null;
          state.scopeMode = 'chapter';
          state.selectedTopic = topicName;
          state.currentIndex = 0;
          if (state.refs.topicSelect) {
            state.refs.topicSelect.value = topicName;
          }
          refreshDisplayedQuestions(state);
          syncScopeControls(state);
          syncUrlHash(state);
          renderStudyProgressBar(state);
          renderSessionBanner(state);
          renderQuestionArea(state);
          renderNavigatorStrip(state);
          renderStudyMaterialsPanel(state);
          persistStudySession(state);
        });

        pillsHost.appendChild(pill);
      })(topics[j]);
    }
  }

  function renderStudyMaterialsPanel(state) {
    var host = state.refs.materialsHost;
    if (!host) return;
    host.textContent = '';

    var materials = state.studyMaterials || [];
    if (!state.showMaterials || materials.length === 0) {
      host.classList.add('hidden');
      return;
    }
    host.classList.remove('hidden');

    var activeMaterials = materials;
    if (state.selectedTopic) {
      var matched = materials.filter(function (m) {
        return m.topic === state.selectedTopic;
      });
      if (matched.length > 0) {
        activeMaterials = matched;
      }
    }

    var card = document.createElement('section');
    card.className = 'card materials-panel stack-md';

    var header = document.createElement('div');
    header.className = 'card-header';
    var hTitle = document.createElement('h2');
    hTitle.className = 'card-title';
    hTitle.textContent = state.selectedTopic
      ? 'Tài liệu học: ' + state.selectedTopic
      : 'Tài liệu học & Tóm tắt ' + materials.length + ' chương';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-outline btn-sm';
    closeBtn.textContent = 'Thu gọn';
    closeBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.showMaterials = false;
      if (state.refs.toggleMaterialsBtn) {
        state.refs.toggleMaterialsBtn.setAttribute('aria-expanded', 'false');
        state.refs.toggleMaterialsBtn.textContent = 'Tài liệu học (' + materials.length + ' chương)';
      }
      renderStudyMaterialsPanel(state);
    });
    header.appendChild(hTitle);
    header.appendChild(closeBtn);
    card.appendChild(header);

    var listWrap = document.createElement('div');
    listWrap.className = 'materials-chapters-list';

    for (var i = 0; i < activeMaterials.length; i += 1) {
      var mat = activeMaterials[i];
      var details = document.createElement('details');
      details.className = 'material-chapter-item';
      if (activeMaterials.length === 1 || i === 0) {
        details.open = true;
      }

      var summary = document.createElement('summary');
      summary.className = 'material-chapter-summary';
      summary.textContent = mat.topic || mat.title;
      details.appendChild(summary);

      var body = document.createElement('div');
      body.className = 'material-chapter-body stack-sm';

      if (mat.summary) {
        var sumP = document.createElement('p');
        sumP.className = 'text-sm text-secondary';
        sumP.textContent = mat.summary;
        body.appendChild(sumP);
      }

      if (Array.isArray(mat.keyPoints) && mat.keyPoints.length > 0) {
        var kpBox = document.createElement('div');
        kpBox.className = 'theory-keypoints-box stack-sm';
        var kpTitle = document.createElement('div');
        kpTitle.className = 'theory-keypoints-title';
        kpTitle.textContent = 'Ghi nhớ trọng tâm';
        var kpUl = document.createElement('ul');
        kpUl.className = 'material-points-list';
        for (var kp = 0; kp < mat.keyPoints.length; kp += 1) {
          var kpLi = document.createElement('li');
          kpLi.textContent = mat.keyPoints[kp];
          kpUl.appendChild(kpLi);
        }
        kpBox.appendChild(kpTitle);
        kpBox.appendChild(kpUl);
        body.appendChild(kpBox);
      }

      if (Array.isArray(mat.sections) && mat.sections.length > 0) {
        for (var s = 0; s < mat.sections.length; s += 1) {
          var sec = mat.sections[s];
          var secBox = document.createElement('div');
          secBox.className = 'material-section';
          if (sec.heading) {
            var secHead = document.createElement('div');
            secHead.className = 'material-section-heading';
            secHead.textContent = sec.heading;
            secBox.appendChild(secHead);
          }
          if (sec.intro) {
            var secIntro = document.createElement('p');
            secIntro.className = 'text-sm text-secondary';
            secIntro.textContent = sec.intro;
            secBox.appendChild(secIntro);
          }
          if (Array.isArray(sec.points) && sec.points.length > 0) {
            var ul = document.createElement('ul');
            ul.className = 'material-points-list';
            for (var p = 0; p < sec.points.length; p += 1) {
              var li = document.createElement('li');
              li.textContent = sec.points[p];
              ul.appendChild(li);
            }
            secBox.appendChild(ul);
          }
          if (sec.note) {
            var secNote = document.createElement('div');
            secNote.className = 'theory-section-note';
            secNote.textContent = sec.note;
            secBox.appendChild(secNote);
          }
          body.appendChild(secBox);
        }
      }

      if (Array.isArray(mat.referenceFiles) && mat.referenceFiles.length > 0) {
        var refsWrap = document.createElement('div');
        refsWrap.className = 'material-refs';
        var refLabel = document.createElement('span');
        refLabel.className = 'text-xs text-muted font-semibold';
        refLabel.textContent = 'Tệp gốc tham khảo:';
        refsWrap.appendChild(refLabel);

        for (var r = 0; r < mat.referenceFiles.length; r += 1) {
          var rf = mat.referenceFiles[r];
          var a = document.createElement('a');
          a.className = 'material-ref-link';
          a.href = rf.path;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = rf.type ? rf.name + ' (' + rf.type + ')' : rf.name;
          refsWrap.appendChild(a);
        }
        body.appendChild(refsWrap);
      }

      details.appendChild(body);
      listWrap.appendChild(details);
    }

    card.appendChild(listWrap);
    host.appendChild(card);
  }

  async function render(container, subjectMeta, options) {
    if (!container) return;

    if (activeState && activeState.pagehideHandler) {
      root.removeEventListener('pagehide', activeState.pagehideHandler);
      activeState.pagehideHandler = null;
    }
    var token = ++renderToken;
    activeState = null;

    if (!subjectMeta || !subjectMeta.code) {
      renderError(container, 'Không tìm thấy thông tin môn học hợp lệ.');
      return;
    }

    if (!QuizApp.DataLoader || typeof QuizApp.DataLoader.loadSubjectQuestions !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu câu hỏi chưa sẵn sàng.');
      return;
    }

    if (!QuizApp.Storage) {
      renderError(container, 'Mô-đun lưu trữ tiến độ chưa sẵn sàng.');
      return;
    }

    renderLoading(container, 'Đang tải bộ câu hỏi...');

    var bank;
    try {
      bank = await QuizApp.DataLoader.loadSubjectQuestions(subjectMeta);
    } catch (err) {
      if (token !== renderToken) return;
      renderError(
        container,
        err && err.message ? err.message : 'Không thể tải dữ liệu câu hỏi.',
        function () {
          render(container, subjectMeta, options);
        }
      );
      return;
    }

    if (token !== renderToken) return;

    var questions = bank && Array.isArray(bank.questions) ? bank.questions : [];
    if (questions.length === 0) {
      renderEmptyBank(container, subjectMeta);
      return;
    }

    var progress = QuizApp.Storage.getSubjectProgress(subjectMeta.code);
    var topics = collectDistinctTopics(questions);
    var validQuestionIds = new Set();
    for (var qIdx = 0; qIdx < questions.length; qIdx += 1) {
      if (questions[qIdx] && questions[qIdx].id) {
        validQuestionIds.add(questions[qIdx].id);
      }
    }

    var saved = typeof QuizApp.Storage.getActiveStudySession === 'function'
      ? QuizApp.Storage.getActiveStudySession(subjectMeta.code)
      : null;

    var requestedTopic = '';
    if (options && typeof options.topic === 'string' && options.topic.trim()) {
      var candidate = options.topic.trim();
      if (topics.indexOf(candidate) !== -1) {
        requestedTopic = candidate;
      }
    }
    var forcedChapterMode = Boolean(options && options.mode === 'chapter');

    var initialScopeMode = 'all';
    var initialTopic = '';
    var initialTab = 'all';
    var initialIndex = 0;
    var initialTargetId = null;
    var initialRetryWrongIds = null;
    var initialSessionAnswers = new Map();

    var canRestoreFromSaved = Boolean(saved) && (!requestedTopic || saved.selectedTopic === requestedTopic);

    if (canRestoreFromSaved) {
      var savedTopic = saved.selectedTopic && topics.indexOf(saved.selectedTopic) !== -1
        ? saved.selectedTopic
        : '';

      if (forcedChapterMode) {
        initialScopeMode = 'chapter';
        initialTopic = requestedTopic || savedTopic || (topics.length > 0 ? topics[0] : '');
      } else if (requestedTopic) {
        initialScopeMode = 'chapter';
        initialTopic = requestedTopic;
      } else {
        initialScopeMode = saved.scopeMode === 'chapter' && savedTopic ? 'chapter' : 'all';
        initialTopic = initialScopeMode === 'chapter' ? savedTopic : '';
      }

      if (saved.activeTab === 'wrong' || saved.activeTab === 'flagged' || saved.activeTab === 'all') {
        initialTab = saved.activeTab;
      }
      initialIndex = Math.max(0, Number(saved.currentIndex) || 0);
      initialTargetId = saved.currentQuestionId && validQuestionIds.has(saved.currentQuestionId)
        ? saved.currentQuestionId
        : null;

      if (Array.isArray(saved.retryWrongIds)) {
        var validRetry = saved.retryWrongIds.filter(function (id) { return validQuestionIds.has(id); });
        if (validRetry.length > 0) {
          initialRetryWrongIds = new Set(validRetry);
        }
      }

      if (saved.sessionAnswers && typeof saved.sessionAnswers === 'object') {
        Object.keys(saved.sessionAnswers).forEach(function (qId) {
          if (validQuestionIds.has(qId)) {
            var entry = saved.sessionAnswers[qId];
            if (entry && entry.selectedKey) {
              initialSessionAnswers.set(qId, {
                selectedKey: entry.selectedKey,
                isCorrect: Boolean(entry.isCorrect)
              });
            }
          }
        });
      }
    } else {
      if (requestedTopic) {
        initialScopeMode = 'chapter';
        initialTopic = requestedTopic;
      } else if (forcedChapterMode) {
        initialScopeMode = 'chapter';
        initialTopic = topics.length > 0 ? topics[0] : '';
      }
    }

    var state = {
      subjectMeta: subjectMeta,
      questions: questions,
      studyMaterials: Array.isArray(bank.studyMaterials) ? bank.studyMaterials : [],
      progress: progress,
      scopeMode: initialScopeMode,
      showMaterials: false,
      activeTab: initialTab,
      selectedTopic: initialTopic,
      displayedQuestions: [],
      currentIndex: initialIndex,
      sessionAnswers: initialSessionAnswers,
      retryWrongIds: initialRetryWrongIds,
      pagehideHandler: null,
      refs: {
        studiedBadge: null,
        toggleMaterialsBtn: null,
        materialsHost: null,
        progressHost: null,
        sessionBannerHost: null,
        switchExamText: null,
        btnScopeAll: null,
        btnScopeChap: null,
        chapterQuizBtn: null,
        chapterPillsHost: null,
        tabButtons: {},
        tabCountAll: null,
        tabCountWrong: null,
        tabCountFlagged: null,
        topicSelect: null,
        questionHost: null,
        navStripHost: null
      }
    };

    if (activeState && activeState.pagehideHandler) {
      root.removeEventListener('pagehide', activeState.pagehideHandler);
    }
    state.pagehideHandler = function () {
      if (activeState === state) {
        persistStudySession(state);
      }
    };
    root.addEventListener('pagehide', state.pagehideHandler);

    activeState = state;
    refreshDisplayedQuestions(state, initialTargetId);
    buildStudyShell(container, state);
    syncScopeControls(state);
    syncUrlHash(state);
    updateSummaryAndTabCounts(state);
    renderStudyProgressBar(state);
    renderSessionBanner(state);
    renderStudyMaterialsPanel(state);
    renderQuestionArea(state);
    renderNavigatorStrip(state);
    if (canRestoreFromSaved || initialSessionAnswers.size > 0 || forcedChapterMode) {
      persistStudySession(state);
    }
  }

  function cleanup() {
    renderToken += 1;
    if (activeState) {
      if (activeState.pagehideHandler) {
        root.removeEventListener('pagehide', activeState.pagehideHandler);
        activeState.pagehideHandler = null;
      }
      persistStudySession(activeState);
    }
    activeState = null;
  }

  QuizApp.StudyView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
