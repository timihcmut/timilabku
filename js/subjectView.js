(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});
  var SVG_NS = 'http://www.w3.org/2000/svg';

  var renderToken = 0;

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

    function add(tag, attrs) {
      var shape = document.createElementNS(SVG_NS, tag);
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i += 1) {
        shape.setAttribute(keys[i], String(attrs[keys[i]]));
      }
      svg.appendChild(shape);
    }

    if (type === 'book') {
      add('path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' });
      add('path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' });
    } else if (type === 'layers') {
      add('polygon', { points: '12 2 2 7 12 12 22 7 12 2' });
      add('polyline', { points: '2 17 12 22 22 17' });
      add('polyline', { points: '2 12 12 17 22 12' });
    } else if (type === 'file-text') {
      add('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' });
      add('polyline', { points: '14 2 14 8 20 8' });
      add('line', { x1: 16, y1: 13, x2: 8, y2: 13 });
      add('line', { x1: 16, y1: 17, x2: 8, y2: 17 });
    } else if (type === 'clock') {
      add('circle', { cx: 12, cy: 12, r: 10 });
      add('polyline', { points: '12 6 12 12 16 14' });
    } else if (type === 'arrow-left') {
      add('path', { d: 'M19 12H5' });
      add('polyline', { points: '12 19 5 12 12 5' });
    } else if (type === 'play') {
      add('polygon', { points: '5 3 19 12 5 21 5 3' });
    }

    return svg;
  }

  function navigateTo(viewName, subjectCode, options) {
    if (QuizApp.App && typeof QuizApp.App.navigate === 'function') {
      QuizApp.App.navigate(viewName, subjectCode, options);
    }
  }

  function renderLoading(container, message) {
    container.textContent = '';
    var box = el('div', 'loading-state');
    var spinner = el('div', 'spinner');
    spinner.setAttribute('aria-hidden', 'true');
    box.appendChild(spinner);
    box.appendChild(el('p', 'text-secondary', message || 'Đang tải thông tin môn học...'));
    container.appendChild(box);
  }

  function renderError(container, message, onRetry) {
    container.textContent = '';
    var box = el('div', 'error-banner');
    box.appendChild(el('h2', 'card-title', 'Không thể tải thông tin môn học'));
    box.appendChild(
      el(
        'p',
        'text-secondary',
        message || 'Đã xảy ra lỗi khi tải dữ liệu môn học. Vui lòng thử lại.'
      )
    );
    var actions = el('div', 'row-wrap');
    if (typeof onRetry === 'function') {
      var retryBtn = el('button', 'btn btn-primary', 'Thử lại');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', onRetry);
      actions.appendChild(retryBtn);
    }
    var homeBtn = el('button', 'btn btn-outline', 'Về Danh sách môn');
    homeBtn.type = 'button';
    homeBtn.addEventListener('click', function () {
      navigateTo('home');
    });
    actions.appendChild(homeBtn);
    box.appendChild(actions);
    container.appendChild(box);
  }

  function createProgressRow(labelLeft, labelRight, primaryPct, secondaryPct, ariaLabel) {
    var block = el('div', 'subject-progress-block');
    var labelRow = el('div', 'subject-progress-label');
    labelRow.appendChild(el('span', '', labelLeft));
    labelRow.appendChild(el('span', '', labelRight));

    var hasSecondary = typeof secondaryPct === 'number' && secondaryPct > primaryPct;
    var track = el('div', hasSecondary ? 'progress-track is-dual' : 'progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(primaryPct));
    track.setAttribute('aria-label', ariaLabel);

    if (hasSecondary) {
      var secFill = el('div', 'progress-fill-secondary');
      secFill.style.width = Math.max(0, Math.min(100, secondaryPct)) + '%';
      track.appendChild(secFill);
    }

    var fill = el('div', primaryPct === 100 ? 'progress-fill is-success' : 'progress-fill');
    fill.style.width = Math.max(0, Math.min(100, primaryPct)) + '%';
    track.appendChild(fill);

    block.appendChild(labelRow);
    block.appendChild(track);
    return block;
  }

  function countDistinctChapters(subjectMeta, bank) {
    var materials = Array.isArray(bank && bank.studyMaterials) ? bank.studyMaterials : [];
    var questions = Array.isArray(bank && bank.questions) ? bank.questions : [];
    var seen = new Set();
    for (var i = 0; i < materials.length; i += 1) {
      var m = materials[i];
      if (m && (m.topic || m.title)) {
        seen.add(m.topic || m.title);
      }
    }
    for (var j = 0; j < questions.length; j += 1) {
      var q = questions[j];
      if (q && q.topic) {
        seen.add(q.topic);
      }
    }
    if (seen.size > 0) {
      return seen.size;
    }
    var metaChapters = Number(subjectMeta && subjectMeta.chapterCount);
    return Number.isFinite(metaChapters) && metaChapters > 0 ? Math.floor(metaChapters) : 0;
  }

  function computeMetrics(subjectMeta, bank, progress) {
    var questions = Array.isArray(bank && bank.questions) ? bank.questions : [];
    var totalQuestions = questions.length > 0
      ? questions.length
      : Math.max(0, Math.floor(Number(subjectMeta && subjectMeta.questionCount) || 0));
    var chapterCount = countDistinctChapters(subjectMeta, bank);

    var validIdSet = new Set();
    for (var i = 0; i < questions.length; i += 1) {
      if (questions[i] && questions[i].id) {
        validIdSet.add(questions[i].id);
      }
    }

    var studiedIds = Array.isArray(progress.studiedIds) ? progress.studiedIds : [];
    var wrongList = Array.isArray(progress.wrongQuestions) ? progress.wrongQuestions : [];
    var flaggedList = Array.isArray(progress.flaggedQuestions) ? progress.flaggedQuestions : [];
    var history = Array.isArray(progress.history) ? progress.history : [];

    var studiedCount = questions.length > 0
      ? studiedIds.filter(function (id) { return validIdSet.has(id); }).length
      : Math.min(studiedIds.length, totalQuestions);
    var wrongCount = questions.length > 0
      ? wrongList.filter(function (id) { return validIdSet.has(id); }).length
      : Math.min(wrongList.length, totalQuestions);
    var flaggedCount = questions.length > 0
      ? flaggedList.filter(function (id) { return validIdSet.has(id); }).length
      : Math.min(flaggedList.length, totalQuestions);

    var questionPct = totalQuestions > 0
      ? Math.max(0, Math.min(100, Math.round((studiedCount / totalQuestions) * 100)))
      : 0;

    var chapMap = progress.chapterProgress && typeof progress.chapterProgress === 'object'
      ? progress.chapterProgress
      : {};
    var readChapters = 0;
    var completedChapters = 0;
    Object.keys(chapMap).forEach(function (topic) {
      var cp = chapMap[topic];
      if (cp && cp.theoryRead) {
        readChapters += 1;
        if (cp.exerciseAttempts > 0 && cp.bestAccuracy >= 70) {
          completedChapters += 1;
        }
      }
    });
    if (chapterCount > 0) {
      readChapters = Math.min(readChapters, chapterCount);
      completedChapters = Math.min(completedChapters, chapterCount);
    }

    var chapterReadPct = chapterCount > 0
      ? Math.max(0, Math.min(100, Math.round((readChapters / chapterCount) * 100)))
      : 0;
    var chapterCompletedPct = chapterCount > 0
      ? Math.max(0, Math.min(100, Math.round((completedChapters / chapterCount) * 100)))
      : 0;

    var examSets = Array.isArray(bank && bank.examSets) ? bank.examSets : [];

    return {
      totalQuestions: totalQuestions,
      chapterCount: chapterCount,
      examSetCount: examSets.length,
      studiedCount: studiedCount,
      wrongCount: wrongCount,
      flaggedCount: flaggedCount,
      historyCount: history.length,
      history: history,
      questionPct: questionPct,
      readChapters: readChapters,
      completedChapters: completedChapters,
      chapterReadPct: chapterReadPct,
      chapterCompletedPct: chapterCompletedPct
    };
  }

  function hasInProgressStudy(studySession) {
    if (!studySession || typeof studySession !== 'object') {
      return false;
    }
    var answeredCount = studySession.sessionAnswers && typeof studySession.sessionAnswers === 'object'
      ? Object.keys(studySession.sessionAnswers).length
      : 0;
    var hasRetry = Array.isArray(studySession.retryWrongIds) && studySession.retryWrongIds.length > 0;
    return answeredCount > 0 || (Number(studySession.currentIndex) || 0) > 0 || hasRetry;
  }

  function buildResumeBanner(subjectMeta, activeExam, activeStudy) {
    var Engine = QuizApp.Engine;
    var banner = el('section', 'subject-resume-banner');
    banner.setAttribute('aria-label', 'Tiếp tục phiên đang làm dở');

    var left = el('div', 'stack-sm');
    var headingRow = el('div', 'row-wrap');
    headingRow.appendChild(el('span', 'badge badge-primary', 'Tiếp tục phiên đang làm dở'));
    headingRow.appendChild(
      el('strong', 'text-sm', 'Bạn đang có lượt làm bài chưa hoàn thành cho môn ' + subjectMeta.code)
    );
    left.appendChild(headingRow);

    var details = [];
    if (activeExam) {
      var modeTitle = activeExam.subMode === 'mock' ? 'Thi thử' : 'Luyện đề';
      var timeLeftText = Engine && typeof Engine.formatTime === 'function'
        ? Engine.formatTime(activeExam.remainingSec)
        : String(activeExam.remainingSec) + 's';
      var examText = modeTitle + (activeExam.scopeLabel ? ' (' + activeExam.scopeLabel + ')' : '') +
        ': Đã làm ' + activeExam.answeredCount + '/' + activeExam.totalCount + ' câu · Còn ' + timeLeftText;
      details.push(examText);
    }
    if (activeStudy) {
      var studyCount = activeStudy.sessionAnswers ? Object.keys(activeStudy.sessionAnswers).length : 0;
      var scopeText = activeStudy.scopeMode === 'chapter' && activeStudy.selectedTopic
        ? activeStudy.selectedTopic
        : 'Toàn môn';
      details.push(
        'Luyện tập (' + scopeText + '): Đã trả lời ' + studyCount + ' câu trong lượt hiện tại'
      );
    }
    left.appendChild(el('p', 'text-xs text-secondary', details.join(' | ')));

    var actions = el('div', 'row-wrap');
    if (activeExam) {
      var resumeExamBtn = el('button', 'btn btn-primary btn-sm');
      resumeExamBtn.type = 'button';
      resumeExamBtn.appendChild(createSvgIcon('play'));
      resumeExamBtn.appendChild(
        el('span', '', activeExam.subMode === 'mock' ? 'Tiếp tục Thi thử' : 'Tiếp tục Luyện đề')
      );
      resumeExamBtn.addEventListener('click', function () {
        var targetMode = activeExam.subMode === 'mock' ? 'mock' : 'sets';
        navigateTo('exam', subjectMeta.code, { mode: targetMode });
      });
      actions.appendChild(resumeExamBtn);
    }
    if (activeStudy) {
      var resumeStudyBtn = el('button', activeExam ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm');
      resumeStudyBtn.type = 'button';
      resumeStudyBtn.appendChild(createSvgIcon('play'));
      resumeStudyBtn.appendChild(el('span', '', 'Tiếp tục Luyện tập'));
      resumeStudyBtn.addEventListener('click', function () {
        var opts = {};
        if (activeStudy.scopeMode === 'chapter') {
          opts.mode = 'chapter';
          if (activeStudy.selectedTopic) {
            opts.topic = activeStudy.selectedTopic;
          }
        }
        navigateTo('study', subjectMeta.code, Object.keys(opts).length > 0 ? opts : null);
      });
      actions.appendChild(resumeStudyBtn);
    }

    banner.appendChild(left);
    banner.appendChild(actions);
    return banner;
  }

  function createModeCard(cfg) {
    var btn = el('button', 'mode-card' + (cfg.variant ? ' ' + cfg.variant : ''));
    btn.type = 'button';
    btn.setAttribute('aria-label', cfg.title);

    var top = el('div', 'stack-sm');
    var headRow = el('div', 'row-wrap');
    headRow.style.justifyContent = 'space-between';

    var iconWrap = el('span', 'mode-card-icon');
    iconWrap.appendChild(createSvgIcon(cfg.icon));
    headRow.appendChild(iconWrap);

    if (cfg.badgeText) {
      headRow.appendChild(el('span', 'badge ' + (cfg.badgeClass || 'badge-neutral'), cfg.badgeText));
    }

    top.appendChild(headRow);
    top.appendChild(el('h2', 'mode-card-title', cfg.title));
    top.appendChild(el('p', 'mode-card-desc', cfg.desc));

    var footer = el('div', 'mode-card-footer');
    footer.appendChild(el('span', '', cfg.ctaText || 'Mở chế độ →'));

    btn.appendChild(top);
    btn.appendChild(footer);
    btn.addEventListener('click', cfg.onClick);
    return btn;
  }

  function renderHub(container, subjectMeta, bank) {
    var Storage = QuizApp.Storage;
    var progress = Storage && typeof Storage.getSubjectProgress === 'function'
      ? Storage.getSubjectProgress(subjectMeta.code)
      : { studiedIds: [], wrongQuestions: [], flaggedQuestions: [], history: [], chapterProgress: {} };
    var metrics = computeMetrics(subjectMeta, bank, progress);

    var activeExam = Storage && typeof Storage.hasAnyActiveExamSession === 'function'
      ? Storage.hasAnyActiveExamSession(subjectMeta.code)
      : null;
    var rawActiveStudy = Storage && typeof Storage.getActiveStudySession === 'function'
      ? Storage.getActiveStudySession(subjectMeta.code)
      : null;
    var activeStudy = hasInProgressStudy(rawActiveStudy) ? rawActiveStudy : null;

    container.textContent = '';
    var wrap = el('div', 'stack-lg');

    // Top navigation bar
    var topBar = el('div', 'view-header-bar');
    var backTitle = el('div', 'row-wrap');
    var backHomeBtn = el('button', 'btn btn-outline btn-sm');
    backHomeBtn.type = 'button';
    backHomeBtn.appendChild(createSvgIcon('arrow-left'));
    backHomeBtn.appendChild(el('span', '', 'Danh sách môn học'));
    backHomeBtn.addEventListener('click', function () {
      navigateTo('home');
    });
    backTitle.appendChild(backHomeBtn);
    topBar.appendChild(backTitle);
    wrap.appendChild(topBar);

    // Subject summary hero card
    var heroCard = el('section', 'card subject-hub-hero stack-md');
    var heroTop = el('div', 'row-wrap');
    heroTop.appendChild(el('span', 'badge badge-code', subjectMeta.code));
    heroTop.appendChild(el('span', 'badge badge-neutral', metrics.totalQuestions + ' câu hỏi'));
    if (metrics.chapterCount > 0) {
      heroTop.appendChild(el('span', 'badge badge-primary', metrics.chapterCount + ' chương'));
    }
    heroTop.appendChild(el('span', 'badge badge-neutral', metrics.historyCount + ' lượt thi'));
    heroCard.appendChild(heroTop);

    var title = el('h1', 'view-title wrap-anywhere', subjectMeta.name);
    heroCard.appendChild(title);

    var desc = el(
      'p',
      'text-secondary text-sm wrap-anywhere',
      subjectMeta.description || 'Chọn chế độ học lý thuyết, luyện tập theo chương, luyện đề cố định hoặc thi thử tính giờ.'
    );
    heroCard.appendChild(desc);

    var barsGrid = el('div', 'home-overview-bars');
    if (metrics.chapterCount > 0) {
      var chapLabel = metrics.completedChapters === 0 && metrics.readChapters > 0
        ? 'Đã đọc ' + metrics.readChapters + '/' + metrics.chapterCount + ' chương'
        : metrics.completedChapters + '/' + metrics.chapterCount + ' chương (' + metrics.chapterCompletedPct + '%)';
      barsGrid.appendChild(
        createProgressRow(
          'Lộ trình chương',
          chapLabel,
          metrics.chapterCompletedPct,
          metrics.chapterReadPct,
          'Tiến độ học theo chương môn ' + subjectMeta.name
        )
      );
    }
    barsGrid.appendChild(
      createProgressRow(
        'Câu hỏi đã ôn',
        metrics.studiedCount + '/' + metrics.totalQuestions + ' (' + metrics.questionPct + '%)',
        metrics.questionPct,
        null,
        'Tiến độ ôn câu hỏi môn ' + subjectMeta.name
      )
    );
    heroCard.appendChild(barsGrid);

    var pillsRow = el('div', 'subject-metrics');
    pillsRow.appendChild(el('span', 'subject-metric-pill', 'Câu sai cần ôn: ' + metrics.wrongCount));
    pillsRow.appendChild(el('span', 'subject-metric-pill', 'Đánh dấu: ' + metrics.flaggedCount));
    pillsRow.appendChild(el('span', 'subject-metric-pill', 'Lịch sử thi: ' + metrics.historyCount + ' lần'));
    if (metrics.history.length > 0 && typeof metrics.history[0].score !== 'undefined') {
      pillsRow.appendChild(
        el('span', 'subject-metric-pill', 'Điểm gần nhất: ' + Number(metrics.history[0].score).toFixed(2) + '/10')
      );
    }
    heroCard.appendChild(pillsRow);

    wrap.appendChild(heroCard);

    // Quick-resume banner if in-progress exam or study session exists
    if (activeExam || activeStudy) {
      wrap.appendChild(buildResumeBanner(subjectMeta, activeExam, activeStudy));
    }

    // 4 Mode Cards Grid
    var modesSection = el('section', 'stack-md');
    var modesHeader = el('div', 'row-wrap subject-modes-header');
    modesHeader.appendChild(el('h2', 'card-title', 'Chọn chế độ học & thi'));
    modesSection.appendChild(modesHeader);

    var modesGrid = el('div', 'subject-modes-grid');

    modesGrid.appendChild(
      createModeCard({
        variant: '',
        icon: 'book',
        title: 'Học lý thuyết (theo chương)',
        badgeText: metrics.chapterCount > 0 ? metrics.chapterCount + ' chương' : 'Tài liệu & Flashcard',
        badgeClass: 'badge-primary',
        desc: 'Đọc trọng tâm cần nhớ, cẩm nang chi tiết, tự ôn flashcard lật thẻ và tải bài giảng tạo bộ thẻ.',
        ctaText: 'Vào học lý thuyết →',
        onClick: function () {
          navigateTo('theory', subjectMeta.code);
        }
      })
    );

    modesGrid.appendChild(
      createModeCard({
        variant: 'is-study',
        icon: 'layers',
        title: 'Luyện theo chương',
        badgeText: metrics.totalQuestions + ' câu',
        badgeClass: 'badge-primary',
        desc: 'Luyện tập từng chương hoặc lọc câu sai/câu khó, xem đáp án và giải thích ngay lập tức.',
        ctaText: 'Vào luyện theo chương →',
        onClick: function () {
          navigateTo('study', subjectMeta.code, { mode: 'chapter' });
        }
      })
    );

    var setsBadge = metrics.examSetCount > 0
      ? metrics.examSetCount + ' bộ đề cố định'
      : 'Đề chuẩn cố định';
    modesGrid.appendChild(
      createModeCard({
        variant: 'is-sets',
        icon: 'file-text',
        title: 'Luyện đề',
        badgeText: setsBadge,
        badgeClass: 'badge-success',
        desc: 'Làm nguyên bộ đề cố định theo thứ tự chuẩn, giữ nguyên câu hỏi và đáp án A/B/C/D không xáo trộn.',
        ctaText: 'Vào luyện đề →',
        onClick: function () {
          navigateTo('exam', subjectMeta.code, { mode: 'sets' });
        }
      })
    );

    var mockCfg = QuizApp.ExamView && typeof QuizApp.ExamView.getMockConfig === 'function'
      ? QuizApp.ExamView.getMockConfig(subjectMeta)
      : { questionCount: 40, durationMinutes: 30 };
    var mockEffectiveCount = Math.min(mockCfg.questionCount, metrics.totalQuestions);
    modesGrid.appendChild(
      createModeCard({
        variant: 'is-mock',
        icon: 'clock',
        title: 'Thi thử',
        badgeText: mockEffectiveCount + ' câu · ' + mockCfg.durationMinutes + ' phút',
        badgeClass: 'badge-warning',
        desc: 'Thi thử bấm giờ với cấu trúc cố định (' + mockEffectiveCount + ' câu / ' + mockCfg.durationMinutes + ' phút), xáo trộn ngẫu nhiên câu hỏi và đáp án.',
        ctaText: 'Vào thi thử →',
        onClick: function () {
          navigateTo('exam', subjectMeta.code, { mode: 'mock' });
        }
      })
    );

    modesSection.appendChild(modesGrid);
    wrap.appendChild(modesSection);

    container.appendChild(wrap);
  }

  async function render(container, subjectMeta) {
    if (!container) return;
    var token = ++renderToken;

    if (!subjectMeta || !subjectMeta.code) {
      renderError(container, 'Không tìm thấy thông tin môn học hợp lệ.');
      return;
    }

    var DataLoader = QuizApp.DataLoader;
    if (!DataLoader || typeof DataLoader.loadSubjectQuestions !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu chưa sẵn sàng.');
      return;
    }

    renderLoading(container, 'Đang tải trang môn ' + (subjectMeta.name || subjectMeta.code) + '...');

    var bank;
    try {
      bank = await DataLoader.loadSubjectQuestions(subjectMeta);
    } catch (err) {
      if (token !== renderToken) return;
      renderError(
        container,
        err && err.message ? err.message : 'Không thể tải dữ liệu môn học.',
        function () {
          render(container, subjectMeta);
        }
      );
      return;
    }

    if (token !== renderToken) return;
    renderHub(container, subjectMeta, bank);
  }

  function cleanup() {
    renderToken += 1;
  }

  QuizApp.SubjectView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
