(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});

  var renderToken = 0;
  var activeContainer = null;
  var currentQuery = '';
  var currentSubjects = [];

  function createSvgIcon(paths, className) {
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', className || 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    for (var i = 0; i < paths.length; i += 1) {
      var spec = paths[i];
      var shape = document.createElementNS(svgNS, spec.tag);
      var attrs = spec.attrs || {};
      var keys = Object.keys(attrs);
      for (var j = 0; j < keys.length; j += 1) {
        shape.setAttribute(keys[j], String(attrs[keys[j]]));
      }
      svg.appendChild(shape);
    }

    return svg;
  }

  function createSearchIcon() {
    return createSvgIcon(
      [
        { tag: 'circle', attrs: { cx: 11, cy: 11, r: 8 } },
        { tag: 'line', attrs: { x1: 21, y1: 21, x2: 16.65, y2: 16.65 } }
      ],
      'icon search-icon'
    );
  }

  function createClearIcon() {
    return createSvgIcon(
      [
        { tag: 'line', attrs: { x1: 18, y1: 6, x2: 6, y2: 18 } },
        { tag: 'line', attrs: { x1: 6, y1: 6, x2: 18, y2: 18 } }
      ],
      'icon'
    );
  }

  function getSafeProgress(subjectCode) {
    var Storage = QuizApp.Storage;
    if (Storage && typeof Storage.getSubjectProgress === 'function') {
      try {
        return Storage.getSubjectProgress(subjectCode);
      } catch (err) {
        // Fallback to empty progress object if subjectCode is malformed
      }
    }
    return {
      subjectCode: subjectCode,
      studiedIds: [],
      studyAnswers: {},
      wrongQuestions: [],
      flaggedQuestions: [],
      history: []
    };
  }

  function getSyncedTotalQuestions(subject) {
    var DataLoader = QuizApp.DataLoader;
    if (DataLoader && typeof DataLoader.getCachedSubjectData === 'function') {
      var cached = DataLoader.getCachedSubjectData(subject.code);
      if (cached && Array.isArray(cached.questions)) {
        return cached.questions.length;
      }
    }
    var count = Number(subject.questionCount);
    return Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
  }

  function formatScore(score) {
    var num = Number(score);
    if (!Number.isFinite(num)) {
      return '0';
    }
    return Number(num.toFixed(2)).toString();
  }

  function getBestScore(history) {
    if (!Array.isArray(history) || history.length === 0) {
      return null;
    }
    var best = null;
    for (var i = 0; i < history.length; i += 1) {
      var entry = history[i];
      if (!entry || typeof entry.score === 'undefined') {
        continue;
      }
      var val = Number(entry.score);
      if (Number.isFinite(val) && (best === null || val > best)) {
        best = val;
      }
    }
    return best;
  }

  function matchesSubject(subject, query) {
    var Engine = QuizApp.Engine;
    if (Engine && typeof Engine.matchesSearch === 'function') {
      return Engine.matchesSearch(subject, query);
    }
    var q = String(query || '').trim().toLowerCase();
    if (!q) {
      return true;
    }
    var haystack = [subject.name, subject.code, subject.description]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.indexOf(q) !== -1;
  }

  function navigateTo(viewName, subjectCode) {
    if (QuizApp.App && typeof QuizApp.App.navigate === 'function') {
      QuizApp.App.navigate(viewName, subjectCode);
    }
  }

  function renderLoading(container) {
    container.textContent = '';
    var box = document.createElement('div');
    box.className = 'loading-state';

    var spinner = document.createElement('div');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');

    var text = document.createElement('p');
    text.className = 'text-secondary';
    text.textContent = 'Đang tải danh sách môn học...';

    box.appendChild(spinner);
    box.appendChild(text);
    container.appendChild(box);
  }

  function renderError(container, message) {
    container.textContent = '';
    var banner = document.createElement('div');
    banner.className = 'error-banner';
    banner.setAttribute('role', 'alert');

    var title = document.createElement('h2');
    title.className = 'card-title';
    title.textContent = 'Không thể tải danh sách môn học';

    var desc = document.createElement('p');
    desc.className = 'text-secondary wrap-anywhere';
    desc.textContent =
      message ||
      'Đã xảy ra lỗi khi tải tệp data/subjects.json. Nếu bạn đang mở trực tiếp qua file://, hãy chạy ứng dụng qua máy chủ HTTP tĩnh.';

    var retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-primary';
    retryBtn.textContent = 'Thử lại';
    retryBtn.addEventListener('click', function () {
      render(container);
    });

    banner.appendChild(title);
    banner.appendChild(desc);
    banner.appendChild(retryBtn);
    container.appendChild(banner);
  }

  function computeSubjectMetrics(subject) {
    var progress = getSafeProgress(subject.code);
    var totalQuestions = getSyncedTotalQuestions(subject);
    var studiedIds = Array.isArray(progress.studiedIds) ? progress.studiedIds : [];
    var wrongList = Array.isArray(progress.wrongQuestions) ? progress.wrongQuestions : [];
    var flaggedList = Array.isArray(progress.flaggedQuestions) ? progress.flaggedQuestions : [];
    var history = Array.isArray(progress.history) ? progress.history : [];

    var studiedCount = studiedIds.length;
    var wrongCount = wrongList.length;
    var flaggedCount = flaggedList.length;

    var DataLoader = QuizApp.DataLoader;
    var cached = DataLoader && typeof DataLoader.getCachedSubjectData === 'function'
      ? DataLoader.getCachedSubjectData(subject.code)
      : null;

    if (cached && Array.isArray(cached.questions)) {
      var validIdSet = new Set();
      for (var qIdx = 0; qIdx < cached.questions.length; qIdx += 1) {
        validIdSet.add(cached.questions[qIdx].id);
      }
      studiedCount = studiedIds.filter(function (id) { return validIdSet.has(id); }).length;
      wrongCount = wrongList.filter(function (id) { return validIdSet.has(id); }).length;
      flaggedCount = flaggedList.filter(function (id) { return validIdSet.has(id); }).length;
    } else {
      studiedCount = totalQuestions > 0 ? Math.min(studiedCount, totalQuestions) : 0;
      wrongCount = totalQuestions > 0 ? Math.min(wrongCount, totalQuestions) : 0;
      flaggedCount = totalQuestions > 0 ? Math.min(flaggedCount, totalQuestions) : 0;
    }

    var questionPct = totalQuestions > 0
      ? Math.max(0, Math.min(100, Math.round((studiedCount / totalQuestions) * 100)))
      : 0;

    var chapterCount = Number(subject.chapterCount);
    if (!Number.isFinite(chapterCount) || chapterCount < 0) {
      chapterCount = 0;
    } else {
      chapterCount = Math.floor(chapterCount);
    }

    var chapMap = progress.chapterProgress && typeof progress.chapterProgress === 'object'
      ? progress.chapterProgress
      : {};
    var chapKeys = Object.keys(chapMap);
    var readChapters = 0;
    var completedChapters = 0;
    for (var c = 0; c < chapKeys.length; c += 1) {
      var cp = chapMap[chapKeys[c]];
      if (cp && cp.theoryRead) {
        readChapters += 1;
        if (cp.exerciseAttempts > 0 && cp.bestAccuracy >= 70) {
          completedChapters += 1;
        }
      }
    }
    if (chapterCount > 0) {
      readChapters = Math.min(readChapters, chapterCount);
      completedChapters = Math.min(completedChapters, chapterCount);
    }

    var chapterCompletedPct = chapterCount > 0
      ? Math.max(0, Math.min(100, Math.round((completedChapters / chapterCount) * 100)))
      : 0;
    var chapterReadPct = chapterCount > 0
      ? Math.max(0, Math.min(100, Math.round((readChapters / chapterCount) * 100)))
      : 0;

    return {
      progress: progress,
      totalQuestions: totalQuestions,
      studiedCount: studiedCount,
      wrongCount: wrongCount,
      flaggedCount: flaggedCount,
      history: history,
      questionPct: questionPct,
      chapterCount: chapterCount,
      readChapters: readChapters,
      completedChapters: completedChapters,
      chapterCompletedPct: chapterCompletedPct,
      chapterReadPct: chapterReadPct
    };
  }

  function createProgressRow(labelLeft, labelRight, primaryPct, secondaryPct, ariaLabel, forceSuccess) {
    var block = document.createElement('div');
    block.className = 'subject-progress-block';

    var labelRow = document.createElement('div');
    labelRow.className = 'subject-progress-label';

    var leftSpan = document.createElement('span');
    leftSpan.textContent = labelLeft;

    var rightSpan = document.createElement('span');
    rightSpan.textContent = labelRight;

    labelRow.appendChild(leftSpan);
    labelRow.appendChild(rightSpan);

    var hasSecondary = typeof secondaryPct === 'number' && secondaryPct > primaryPct;
    var track = document.createElement('div');
    track.className = hasSecondary ? 'progress-track is-dual' : 'progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(primaryPct));
    track.setAttribute('aria-label', ariaLabel);

    if (hasSecondary) {
      var secondaryFill = document.createElement('div');
      secondaryFill.className = 'progress-fill-secondary';
      secondaryFill.style.width = Math.max(0, Math.min(100, secondaryPct)) + '%';
      track.appendChild(secondaryFill);
    }

    var primaryFill = document.createElement('div');
    var useSuccess = forceSuccess || primaryPct === 100;
    primaryFill.className = useSuccess ? 'progress-fill is-success' : 'progress-fill';
    primaryFill.style.width = Math.max(0, Math.min(100, primaryPct)) + '%';
    track.appendChild(primaryFill);

    block.appendChild(labelRow);
    block.appendChild(track);
    return block;
  }

  function createOverallProgressCard(subjects) {
    var sumQuestions = 0;
    var sumStudied = 0;
    var sumChaps = 0;
    var sumReadChaps = 0;
    var sumCompletedChaps = 0;
    var sumExams = 0;

    for (var i = 0; i < subjects.length; i += 1) {
      var m = computeSubjectMetrics(subjects[i]);
      sumQuestions += m.totalQuestions;
      sumStudied += m.studiedCount;
      sumChaps += m.chapterCount;
      sumReadChaps += m.readChapters;
      sumCompletedChaps += m.completedChapters;
      sumExams += m.history.length;
    }

    var overallQPct = sumQuestions > 0 ? Math.min(100, Math.round((sumStudied / sumQuestions) * 100)) : 0;
    var overallChapPct = sumChaps > 0 ? Math.min(100, Math.round((sumCompletedChaps / sumChaps) * 100)) : 0;
    var overallReadPct = sumChaps > 0 ? Math.min(100, Math.round((sumReadChaps / sumChaps) * 100)) : 0;

    var overallPct = sumChaps > 0
      ? Math.round((overallChapPct + overallQPct) / 2)
      : overallQPct;

    var card = document.createElement('section');
    card.className = 'card home-progress-overview stack-md';

    var header = document.createElement('div');
    header.className = 'card-header';
    header.style.marginBottom = '0';

    var title = document.createElement('h2');
    title.className = 'card-title';
    title.textContent = 'Tiến độ học tập tổng thể';

    var pctBadge = document.createElement('span');
    pctBadge.className = overallPct === 100 ? 'badge badge-success' : 'badge badge-primary';
    pctBadge.textContent = 'Tổng quan: ' + overallPct + '%';

    header.appendChild(title);
    header.appendChild(pctBadge);
    card.appendChild(header);

    var barsGrid = document.createElement('div');
    barsGrid.className = 'home-overview-bars';

    if (sumChaps > 0) {
      var chapRight = sumCompletedChaps + '/' + sumChaps + ' chương xong (' + overallChapPct + '%)';
      barsGrid.appendChild(
        createProgressRow(
          'Hoàn thành lộ trình chương',
          chapRight,
          overallChapPct,
          overallReadPct,
          'Tiến độ hoàn thành lộ trình chương toàn hệ thống',
          overallChapPct > 0
        )
      );
    }

    barsGrid.appendChild(
      createProgressRow(
        'Tổng câu hỏi đã ôn',
        sumStudied + '/' + sumQuestions + ' câu (' + overallQPct + '%)',
        overallQPct,
        null,
        'Tổng số câu hỏi đã ôn tập trên toàn bộ các môn',
        false
      )
    );

    card.appendChild(barsGrid);

    var statsRow = document.createElement('div');
    statsRow.className = 'subject-metrics';

    var subjPill = document.createElement('span');
    subjPill.className = 'subject-metric-pill';
    subjPill.textContent = 'Môn học: ' + subjects.length;
    statsRow.appendChild(subjPill);

    if (sumChaps > 0) {
      var readPill = document.createElement('span');
      readPill.className = 'subject-metric-pill';
      readPill.textContent = 'Lý thuyết đã đọc: ' + sumReadChaps + '/' + sumChaps + ' chương';
      statsRow.appendChild(readPill);

      var compPill = document.createElement('span');
      compPill.className = 'subject-metric-pill';
      compPill.textContent = 'Chương hoàn thành: ' + sumCompletedChaps + '/' + sumChaps;
      statsRow.appendChild(compPill);
    }

    var examPill = document.createElement('span');
    examPill.className = 'subject-metric-pill';
    examPill.textContent = 'Lượt thi thử: ' + sumExams;
    statsRow.appendChild(examPill);

    card.appendChild(statsRow);
    return card;
  }

  function createSubjectCard(subject) {
    var metrics = computeSubjectMetrics(subject);
    var totalQuestions = metrics.totalQuestions;
    var studiedCount = metrics.studiedCount;
    var wrongCount = metrics.wrongCount;
    var flaggedCount = metrics.flaggedCount;
    var history = metrics.history;
    var percentage = metrics.questionPct;

    var card = document.createElement('article');
    card.className = 'subject-card is-clickable';
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-label', 'Mở môn ' + subject.name);

    function openSubjectHub() {
      navigateTo('subject', subject.code);
    }

    card.addEventListener('click', function () {
      openSubjectHub();
    });

    card.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openSubjectHub();
      }
    });

    // Top section: code badge, question count, title, description
    var headerBlock = document.createElement('div');

    var topRow = document.createElement('div');
    topRow.className = 'subject-card-top';

    var leftBadges = document.createElement('div');
    leftBadges.className = 'row-wrap';

    var codeBadge = document.createElement('span');
    codeBadge.className = 'badge badge-code';
    codeBadge.textContent = subject.code;
    leftBadges.appendChild(codeBadge);

    if (subject.hasStudyMaterials) {
      var docBadge = document.createElement('span');
      docBadge.className = 'badge badge-primary';
      docBadge.textContent = subject.chapterCount > 0 ? subject.chapterCount + ' chương · Tài liệu' : 'Có tài liệu học';
      leftBadges.appendChild(docBadge);
    }

    var countBadge = document.createElement('span');
    countBadge.className = 'badge badge-neutral';
    countBadge.textContent = totalQuestions + ' câu hỏi';

    topRow.appendChild(leftBadges);
    topRow.appendChild(countBadge);

    var title = document.createElement('h2');
    title.className = 'subject-card-title wrap-anywhere';
    title.textContent = subject.name;

    var desc = document.createElement('p');
    desc.className = 'subject-card-desc wrap-anywhere';
    desc.textContent = subject.description || 'Ngân hàng câu hỏi ôn tập trắc nghiệm.';

    headerBlock.appendChild(topRow);
    headerBlock.appendChild(title);
    headerBlock.appendChild(desc);

    // Middle section: dual progress bars + metric pills
    var statsBlock = document.createElement('div');
    statsBlock.className = 'stack-sm';

    var progressStack = document.createElement('div');
    progressStack.className = 'subject-progress-stack';

    if (metrics.chapterCount > 0) {
      var chapRightLabel = metrics.completedChapters === 0 && metrics.readChapters > 0
        ? 'Đọc lý thuyết ' + metrics.readChapters + '/' + metrics.chapterCount + ' chương'
        : metrics.completedChapters + '/' + metrics.chapterCount + ' chương (' + metrics.chapterCompletedPct + '%)';

      progressStack.appendChild(
        createProgressRow(
          'Lộ trình chương',
          chapRightLabel,
          metrics.chapterCompletedPct,
          metrics.chapterReadPct,
          'Tiến độ học lý thuyết và bài tập theo chương môn ' + subject.name,
          metrics.chapterCompletedPct > 0
        )
      );
    }

    progressStack.appendChild(
      createProgressRow(
        'Câu hỏi đã ôn',
        studiedCount + '/' + totalQuestions + ' (' + percentage + '%)',
        percentage,
        null,
        'Tiến độ ôn tập câu hỏi môn ' + subject.name,
        false
      )
    );

    var metricsRow = document.createElement('div');
    metricsRow.className = 'subject-metrics';

    var wrongPill = document.createElement('span');
    wrongPill.className = 'subject-metric-pill';
    wrongPill.textContent = 'Câu sai: ' + wrongCount;
    metricsRow.appendChild(wrongPill);

    var flaggedPill = document.createElement('span');
    flaggedPill.className = 'subject-metric-pill';
    flaggedPill.textContent = 'Đánh dấu: ' + flaggedCount;
    metricsRow.appendChild(flaggedPill);

    if (history.length > 0) {
      var latestEntry = history[0];
      var latestScore = latestEntry && typeof latestEntry.score !== 'undefined'
        ? formatScore(latestEntry.score)
        : null;
      var bestScoreVal = getBestScore(history);
      var bestScore = bestScoreVal !== null ? formatScore(bestScoreVal) : null;

      if (latestScore !== null) {
        var scorePill = document.createElement('span');
        scorePill.className = 'subject-metric-pill';
        if (bestScore !== null && history.length > 1 && bestScore !== latestScore) {
          scorePill.textContent = 'Thi gần nhất: ' + latestScore + '/10 · Cao nhất: ' + bestScore + '/10';
        } else {
          scorePill.textContent = 'Điểm thi gần nhất: ' + latestScore + '/10';
        }
        metricsRow.appendChild(scorePill);
      }
    }

    statsBlock.appendChild(progressStack);
    statsBlock.appendChild(metricsRow);

    // Subtle navigation cue (no inline mode buttons)
    var ctaCue = document.createElement('div');
    ctaCue.className = 'subject-card-cta';
    var ctaText = document.createElement('span');
    ctaText.textContent = 'Nhấp để chọn chế độ học & thi →';
    ctaCue.appendChild(ctaText);

    card.appendChild(headerBlock);
    card.appendChild(statsBlock);
    card.appendChild(ctaCue);

    return card;
  }

  function renderSubjectList(contentHost, summaryEl, searchInput, clearBtn) {
    var trimmedQuery = currentQuery.trim();
    var filtered = currentSubjects.filter(function (subject) {
      return matchesSubject(subject, currentQuery);
    });

    if (clearBtn) {
      if (currentQuery.length > 0) {
        clearBtn.classList.remove('hidden');
      } else {
        clearBtn.classList.add('hidden');
      }
    }

    if (summaryEl) {
      if (trimmedQuery.length > 0) {
        summaryEl.textContent = 'Hiển thị ' + filtered.length + ' / ' + currentSubjects.length + ' môn học';
      } else {
        summaryEl.textContent = 'Tổng cộng ' + currentSubjects.length + ' môn học';
      }
    }

    contentHost.textContent = '';

    if (currentSubjects.length === 0) {
      var emptyCatalog = document.createElement('div');
      emptyCatalog.className = 'empty-state';

      var emptyCatalogTitle = document.createElement('h2');
      emptyCatalogTitle.className = 'card-title';
      emptyCatalogTitle.textContent = 'Chưa có môn học nào';

      var emptyCatalogDesc = document.createElement('p');
      emptyCatalogDesc.className = 'text-secondary';
      emptyCatalogDesc.textContent = 'Danh mục môn học hiện đang trống. Vui lòng kiểm tra lại tệp data/subjects.json.';

      emptyCatalog.appendChild(emptyCatalogTitle);
      emptyCatalog.appendChild(emptyCatalogDesc);
      contentHost.appendChild(emptyCatalog);
      return;
    }

    if (filtered.length === 0) {
      var emptySearch = document.createElement('div');
      emptySearch.className = 'empty-state';

      var emptyTitle = document.createElement('h2');
      emptyTitle.className = 'card-title';
      emptyTitle.textContent = 'Không tìm thấy môn học phù hợp';

      var emptyDesc = document.createElement('p');
      emptyDesc.className = 'text-secondary wrap-anywhere';
      emptyDesc.textContent =
        'Không có môn học nào khớp với từ khóa "' + trimmedQuery + '". Hãy thử tìm theo tên môn học hoặc mã môn.';

      var resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn btn-outline';
      resetBtn.textContent = 'Xóa tìm kiếm';
      resetBtn.addEventListener('click', function () {
        currentQuery = '';
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        renderSubjectList(contentHost, summaryEl, searchInput, clearBtn);
      });

      emptySearch.appendChild(emptyTitle);
      emptySearch.appendChild(emptyDesc);
      emptySearch.appendChild(resetBtn);
      contentHost.appendChild(emptySearch);
      return;
    }

    var grid = document.createElement('div');
    grid.className = 'subject-grid';

    for (var i = 0; i < filtered.length; i += 1) {
      grid.appendChild(createSubjectCard(filtered[i]));
    }

    contentHost.appendChild(grid);
  }

  function buildHomeShell(container) {
    container.textContent = '';

    var hero = document.createElement('section');
    hero.className = 'home-hero';

    var title = document.createElement('h1');
    title.className = 'home-title';
    title.textContent = 'Ôn tập trắc nghiệm đa môn';

    var subtitle = document.createElement('p');
    subtitle.className = 'home-subtitle';
    subtitle.textContent =
      'Học lý thuyết từng chương kèm bài tập củng cố, luyện ngân hàng câu hỏi không giới hạn thời gian hoặc thi thử tính giờ.';

    hero.appendChild(title);
    hero.appendChild(subtitle);

    var toolbar = document.createElement('div');
    toolbar.className = 'home-toolbar';

    var searchBox = document.createElement('div');
    searchBox.className = 'search-box';

    var searchIcon = createSearchIcon();

    var searchInput = document.createElement('input');
    searchInput.id = 'subject-search';
    searchInput.type = 'text';
    searchInput.className = 'input search-input';
    searchInput.placeholder = 'Tìm kiếm môn học (tên, mã môn, mô tả)...';
    searchInput.setAttribute('aria-label', 'Tìm kiếm môn học');
    searchInput.autocomplete = 'off';
    searchInput.value = currentQuery;

    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = currentQuery.length > 0 ? 'search-clear-btn' : 'search-clear-btn hidden';
    clearBtn.setAttribute('aria-label', 'Xóa tìm kiếm');
    clearBtn.title = 'Xóa tìm kiếm';
    clearBtn.appendChild(createClearIcon());

    searchBox.appendChild(searchIcon);
    searchBox.appendChild(searchInput);
    searchBox.appendChild(clearBtn);

    var summaryEl = document.createElement('div');
    summaryEl.className = 'home-stats-summary';
    summaryEl.setAttribute('aria-live', 'polite');

    toolbar.appendChild(searchBox);
    toolbar.appendChild(summaryEl);

    var contentHost = document.createElement('div');

    searchInput.addEventListener('input', function (event) {
      currentQuery = event.target.value || '';
      renderSubjectList(contentHost, summaryEl, searchInput, clearBtn);
    });

    clearBtn.addEventListener('click', function () {
      currentQuery = '';
      searchInput.value = '';
      renderSubjectList(contentHost, summaryEl, searchInput, clearBtn);
      searchInput.focus();
    });

    container.appendChild(hero);
    if (currentSubjects.length > 0) {
      container.appendChild(createOverallProgressCard(currentSubjects));
    }
    container.appendChild(toolbar);
    container.appendChild(contentHost);

    renderSubjectList(contentHost, summaryEl, searchInput, clearBtn);
  }

  function render(container) {
    if (!container) {
      return Promise.resolve();
    }

    var token = ++renderToken;
    activeContainer = container;
    currentQuery = '';

    var DataLoader = QuizApp.DataLoader;
    if (!DataLoader || typeof DataLoader.loadSubjects !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu chưa sẵn sàng.');
      return Promise.resolve();
    }

    renderLoading(container);

    return DataLoader.loadSubjects().then(
      function (subjects) {
        if (token !== renderToken || activeContainer !== container) {
          return;
        }
        currentSubjects = Array.isArray(subjects) ? subjects : [];
        buildHomeShell(container);
      },
      function (err) {
        if (token !== renderToken || activeContainer !== container) {
          return;
        }
        currentSubjects = [];
        renderError(container, err && err.message ? err.message : '');
      }
    );
  }

  function cleanup() {
    renderToken += 1;
    activeContainer = null;
    currentSubjects = [];
  }

  QuizApp.HomeView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
