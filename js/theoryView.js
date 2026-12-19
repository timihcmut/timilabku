(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var EXERCISE_PRESETS = [5, 10, 15];
  var PASS_THRESHOLD = 70;

  var renderToken = 0;
  var activeState = null;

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

    if (type === 'check') {
      add('polyline', { points: '20 6 9 17 4 12' });
    } else if (type === 'book') {
      add('path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' });
      add('path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' });
    } else if (type === 'arrow-left') {
      add('path', { d: 'M15 18l-6-6 6-6' });
    } else if (type === 'arrow-right') {
      add('path', { d: 'M9 18l6-6-6-6' });
    } else if (type === 'flag') {
      add('path', { d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z' });
      add('line', { x1: 4, y1: 22, x2: 4, y2: 15 });
    } else if (type === 'rotate-ccw') {
      add('polyline', { points: '1 4 1 10 7 10' });
      add('path', { d: 'M3.51 15a9 9 0 1 0 2.13-9.36L1 10' });
    } else if (type === 'exam') {
      add('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 });
      add('path', { d: 'M9 10l2 2 4-4' });
    } else if (type === 'list') {
      add('line', { x1: 8, y1: 6, x2: 21, y2: 6 });
      add('line', { x1: 8, y1: 12, x2: 21, y2: 12 });
      add('line', { x1: 8, y1: 18, x2: 21, y2: 18 });
      add('line', { x1: 3, y1: 6, x2: '3.01', y2: 6 });
      add('line', { x1: 3, y1: 12, x2: '3.01', y2: 12 });
      add('line', { x1: 3, y1: 18, x2: '3.01', y2: 18 });
    }

    return svg;
  }

  function navigateTo(viewName, subjectCode, options) {
    if (QuizApp.App && typeof QuizApp.App.navigate === 'function') {
      QuizApp.App.navigate(viewName, subjectCode, options);
    }
  }

  function notifyToast(message, type) {
    if (QuizApp.App && typeof QuizApp.App.showToast === 'function') {
      QuizApp.App.showToast(message, type);
    }
  }

  function syncUrlHash(state) {
    if (!state || !state.subjectMeta || !state.chapters.length) return;
    var chapter = state.chapters[state.currentChapterIndex];
    if (!chapter) return;
    try {
      var params = new URLSearchParams();
      params.set('topic', chapter.topic);
      if (state.activeStep === 'exercise') {
        params.set('step', 'exercise');
      }
      var targetHash = '#theory/' + encodeURIComponent(state.subjectMeta.code) + '?' + params.toString();
      if (root.location && root.location.hash !== targetHash && root.history && typeof root.history.replaceState === 'function') {
        root.history.replaceState(null, '', targetHash);
      }
    } catch (err) {
      // Ignore history errors
    }
  }

  function scrollToMainTop(state) {
    try {
      if (state && state.refs && state.refs.mainEl && typeof state.refs.mainEl.scrollIntoView === 'function') {
        var rect = state.refs.mainEl.getBoundingClientRect();
        if (rect.top < 0 || rect.top > 180) {
          root.scrollTo({ top: Math.max(0, root.scrollY + rect.top - 80), behavior: 'smooth' });
        }
      }
    } catch (err) {
      // Ignore smooth scroll errors
    }
  }

  function renderLoading(container, message) {
    container.textContent = '';
    var box = el('div', 'loading-state');
    var spinner = el('div', 'spinner');
    spinner.setAttribute('aria-hidden', 'true');
    box.appendChild(spinner);
    box.appendChild(el('p', 'text-secondary', message || 'Đang tải lý thuyết và bài tập...'));
    container.appendChild(box);
  }

  function renderError(container, message, onRetry) {
    container.textContent = '';
    var box = el('div', 'error-banner');
    box.appendChild(el('h2', 'card-title', 'Không thể tải dữ liệu học tập'));
    box.appendChild(
      el(
        'p',
        'text-secondary',
        message || 'Đã xảy ra lỗi khi tải nội dung lý thuyết và bài tập. Vui lòng thử lại.'
      )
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
      navigateTo('home');
    });
    actions.appendChild(homeBtn);
    box.appendChild(actions);
    container.appendChild(box);
  }

  function renderEmptySubject(container, subjectMeta) {
    container.textContent = '';
    var box = el('div', 'empty-state');
    box.appendChild(el('h2', 'card-title', 'Chưa có nội dung cho môn học này'));
    box.appendChild(
      el(
        'p',
        'text-secondary',
        'Môn "' + (subjectMeta && subjectMeta.name ? subjectMeta.name : '') + '" hiện chưa có tài liệu lý thuyết hay câu hỏi bài tập.'
      )
    );
    var homeBtn = el('button', 'btn btn-primary', 'Quay lại Trang chủ');
    homeBtn.type = 'button';
    homeBtn.addEventListener('click', function () {
      navigateTo('home');
    });
    box.appendChild(homeBtn);
    container.appendChild(box);
  }

  function buildChaptersModel(bank) {
    var materials = Array.isArray(bank && bank.studyMaterials) ? bank.studyMaterials.slice() : [];
    var questions = Array.isArray(bank && bank.questions) ? bank.questions : [];

    materials.sort(function (a, b) {
      return (Number(a.chapterNumber) || 0) - (Number(b.chapterNumber) || 0);
    });

    var questionsByTopic = new Map();
    var topicOrder = [];
    for (var i = 0; i < questions.length; i += 1) {
      var q = questions[i];
      var t = q && q.topic ? q.topic : 'Kiến thức chung';
      if (!questionsByTopic.has(t)) {
        questionsByTopic.set(t, []);
        topicOrder.push(t);
      }
      questionsByTopic.get(t).push(q);
    }

    var chapters = [];
    var seenTopics = new Set();

    for (var m = 0; m < materials.length; m += 1) {
      var mat = materials[m];
      var topicKey = mat.topic || mat.title;
      if (!topicKey || seenTopics.has(topicKey)) {
        continue;
      }
      seenTopics.add(topicKey);
      var chapQuestions = questionsByTopic.get(topicKey) || [];
      chapters.push({
        chapterNumber: mat.chapterNumber || (chapters.length + 1),
        topic: topicKey,
        title: mat.title || topicKey,
        summary: mat.summary || '',
        keyPoints: Array.isArray(mat.keyPoints) ? mat.keyPoints : [],
        sections: Array.isArray(mat.sections) ? mat.sections : [],
        referenceFiles: Array.isArray(mat.referenceFiles) ? mat.referenceFiles : [],
        questions: chapQuestions
      });
    }

    for (var j = 0; j < topicOrder.length; j += 1) {
      var extraTopic = topicOrder[j];
      if (seenTopics.has(extraTopic)) {
        continue;
      }
      seenTopics.add(extraTopic);
      chapters.push({
        chapterNumber: chapters.length + 1,
        topic: extraTopic,
        title: extraTopic,
        summary: '',
        keyPoints: [],
        sections: [],
        referenceFiles: [],
        questions: questionsByTopic.get(extraTopic) || []
      });
    }

    return chapters;
  }

  function getChapterStatus(progress, topic) {
    var cpMap = progress && progress.chapterProgress ? progress.chapterProgress : null;
    var cp = cpMap && cpMap[topic] ? cpMap[topic] : null;
    var theoryRead = Boolean(cp && cp.theoryRead);
    var attempts = cp ? Math.max(0, Number(cp.exerciseAttempts) || 0) : 0;
    var bestAccuracy = cp ? Math.max(0, Math.min(100, Number(cp.bestAccuracy) || 0)) : 0;
    var bestCorrect = cp ? Math.max(0, Number(cp.bestCorrect) || 0) : 0;
    var bestTotal = cp ? Math.max(0, Number(cp.bestTotal) || 0) : 0;
    var exercisePassed = attempts > 0 && bestAccuracy >= PASS_THRESHOLD;
    var isCompleted = theoryRead && exercisePassed;
    var theoryPart = theoryRead ? 50 : 0;
    var exercisePart = exercisePassed
      ? 50
      : (attempts > 0 ? Math.min(45, Math.round((bestAccuracy / PASS_THRESHOLD) * 45)) : 0);
    var percent = Math.max(0, Math.min(100, theoryPart + exercisePart));

    return {
      theoryRead: theoryRead,
      attempts: attempts,
      bestAccuracy: bestAccuracy,
      bestCorrect: bestCorrect,
      bestTotal: bestTotal,
      exercisePassed: exercisePassed,
      isCompleted: isCompleted,
      percent: percent
    };
  }

  function getDefaultCountMode(questionTotal) {
    if (questionTotal >= 10) return 10;
    return 'all';
  }

  function startChapterExercise(state, customSubset) {
    var chapter = state.chapters[state.currentChapterIndex];
    if (!chapter) return;

    var Engine = QuizApp.Engine;
    if (!Engine || typeof Engine.prepareExamQuestions !== 'function' || typeof Engine.shuffleArray !== 'function') {
      notifyToast('Mô-đun tạo bài tập chưa sẵn sàng.', 'error');
      return;
    }

    var sourceQuestions;
    if (Array.isArray(customSubset) && customSubset.length > 0) {
      sourceQuestions = customSubset;
    } else {
      var allChapQuestions = chapter.questions || [];
      if (allChapQuestions.length === 0) {
        state.exerciseSession = null;
        return;
      }

      var countMode = state.exerciseConfig.countMode;
      var targetCount = countMode === 'all'
        ? allChapQuestions.length
        : Math.min(Number(countMode) || allChapQuestions.length, allChapQuestions.length);

      if (state.exerciseConfig.mode === 'smart') {
        var wrongSet = new Set(state.progress.wrongQuestions || []);
        var studiedSet = new Set(state.progress.studiedIds || []);
        var wrongBucket = [];
        var unstudiedBucket = [];
        var studiedBucket = [];

        for (var i = 0; i < allChapQuestions.length; i += 1) {
          var q = allChapQuestions[i];
          if (wrongSet.has(q.id)) {
            wrongBucket.push(q);
          } else if (!studiedSet.has(q.id)) {
            unstudiedBucket.push(q);
          } else {
            studiedBucket.push(q);
          }
        }

        var ordered = Engine.shuffleArray(wrongBucket)
          .concat(Engine.shuffleArray(unstudiedBucket))
          .concat(Engine.shuffleArray(studiedBucket));
        sourceQuestions = ordered.slice(0, targetCount);
      } else {
        sourceQuestions = Engine.shuffleArray(allChapQuestions).slice(0, targetCount);
      }
    }

    var prepared = Engine.prepareExamQuestions(sourceQuestions, sourceQuestions.length);
    var sourceById = new Map();
    for (var s = 0; s < sourceQuestions.length; s += 1) {
      sourceById.set(sourceQuestions[s].id, sourceQuestions[s]);
    }

    state.exerciseSession = {
      questions: prepared,
      sourceById: sourceById,
      answers: new Map(),
      currentIndex: 0,
      finished: false,
      resultSaved: false,
      isWrongRetry: Boolean(Array.isArray(customSubset) && customSubset.length > 0)
    };
  }

  function renderHeader(state) {
    var host = state.refs.headerHost;
    if (!host) return;
    host.textContent = '';

    var currentChapter = state.chapters[state.currentChapterIndex];
    var totalChapters = state.chapters.length;
    var readCount = 0;
    var completedCount = 0;

    for (var i = 0; i < totalChapters; i += 1) {
      var st = getChapterStatus(state.progress, state.chapters[i].topic);
      if (st.theoryRead) readCount += 1;
      if (st.isCompleted) completedCount += 1;
    }

    var completedPct = totalChapters > 0 ? Math.round((completedCount / totalChapters) * 100) : 0;
    var readPct = totalChapters > 0 ? Math.round((readCount / totalChapters) * 100) : 0;

    var bar = el('div', 'view-header-bar');

    var left = el('div', 'stack-sm');
    var title = el('h1', 'view-title', 'Lý thuyết & Bài tập: ' + state.subjectMeta.name);
    var badges = el('div', 'row-wrap');
    badges.appendChild(el('span', 'badge badge-code', state.subjectMeta.code));
    badges.appendChild(el('span', 'badge badge-primary', 'Hoàn thành ' + completedCount + '/' + totalChapters + ' chương'));
    badges.appendChild(el('span', 'badge badge-neutral', 'Đã đọc lý thuyết ' + readCount + '/' + totalChapters));

    var progWrap = el('div', 'theory-header-progress stack-sm');
    var progLabelRow = el('div', 'subject-progress-label');
    progLabelRow.appendChild(el('span', '', 'Tiến độ lộ trình'));
    progLabelRow.appendChild(
      el('span', '', completedCount + '/' + totalChapters + ' chương (' + completedPct + '%)')
    );

    var hasSecondary = readPct > completedPct;
    var track = el('div', hasSecondary ? 'progress-track is-dual' : 'progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(completedPct));
    track.setAttribute('aria-label', 'Tiến độ hoàn thành các chương');

    if (hasSecondary) {
      var readFill = el('div', 'progress-fill-secondary');
      readFill.style.width = readPct + '%';
      track.appendChild(readFill);
    }

    var fill = el('div', completedPct > 0 ? 'progress-fill is-success' : 'progress-fill');
    fill.style.width = completedPct + '%';
    track.appendChild(fill);
    progWrap.appendChild(progLabelRow);
    progWrap.appendChild(track);

    left.appendChild(title);
    left.appendChild(badges);
    left.appendChild(progWrap);

    var right = el('div', 'row-wrap');

    var studyBankBtn = el('button', 'btn btn-outline btn-sm');
    studyBankBtn.type = 'button';
    studyBankBtn.appendChild(createSvgIcon('list'));
    studyBankBtn.appendChild(el('span', '', 'Luyện ngân hàng đề'));
    studyBankBtn.addEventListener('click', function () {
      var opts = currentChapter ? { topic: currentChapter.topic } : null;
      navigateTo('study', state.subjectMeta.code, opts);
    });

    var examBtn = el('button', 'btn btn-secondary btn-sm');
    examBtn.type = 'button';
    examBtn.appendChild(createSvgIcon('exam'));
    examBtn.appendChild(el('span', '', 'Thi thử chương này'));
    examBtn.addEventListener('click', function () {
      var opts = currentChapter ? { topic: currentChapter.topic } : null;
      navigateTo('exam', state.subjectMeta.code, opts);
    });

    right.appendChild(studyBankBtn);
    right.appendChild(examBtn);

    bar.appendChild(left);
    bar.appendChild(right);
    host.appendChild(bar);
  }

  function renderSidebar(state) {
    var host = state.refs.sidebarHost;
    if (!host) return;
    host.textContent = '';

    var card = el('aside', 'card theory-sidebar stack-md');
    var header = el('div', 'card-header');
    header.appendChild(el('h2', 'card-title', 'Lộ trình các chương'));

    var completedCount = 0;
    for (var k = 0; k < state.chapters.length; k += 1) {
      if (getChapterStatus(state.progress, state.chapters[k].topic).isCompleted) {
        completedCount += 1;
      }
    }
    header.appendChild(el('span', 'badge badge-neutral', completedCount + '/' + state.chapters.length));
    card.appendChild(header);

    var list = el('div', 'theory-chapter-list');

    for (var i = 0; i < state.chapters.length; i += 1) {
      (function (idx, chapter) {
        var st = getChapterStatus(state.progress, chapter.topic);
        var isActive = idx === state.currentChapterIndex;

        var itemBtn = el('button', 'theory-chapter-item' + (isActive ? ' is-active' : ''));
        itemBtn.type = 'button';
        itemBtn.setAttribute('aria-current', isActive ? 'step' : 'false');

        var badge = el(
          'span',
          'theory-chapter-badge' +
            (st.isCompleted ? ' is-completed' : st.theoryRead ? ' is-read' : '')
        );
        if (st.isCompleted) {
          badge.appendChild(createSvgIcon('check'));
        } else {
          badge.textContent = String(chapter.chapterNumber || idx + 1);
        }

        var body = el('span', 'theory-chapter-body');
        body.appendChild(el('span', 'theory-chapter-title', chapter.title || chapter.topic));

        var statusLabel;
        if (st.isCompleted) {
          statusLabel = 'Hoàn thành · ' + st.bestAccuracy + '%';
        } else if (st.attempts > 0) {
          statusLabel = 'Bài tập ' + st.bestAccuracy + '%';
        } else if (st.theoryRead) {
          statusLabel = 'Đã đọc lý thuyết';
        } else {
          statusLabel = 'Chưa học';
        }

        body.appendChild(
          el('span', 'theory-chapter-meta', chapter.questions.length + ' câu · ' + statusLabel)
        );

        var chapTrack = el('span', 'theory-chapter-progress');
        var chapFill = el('span', 'theory-chapter-progress-fill' + (st.isCompleted ? ' is-success' : ''));
        chapFill.style.width = st.percent + '%';
        chapTrack.appendChild(chapFill);
        body.appendChild(chapTrack);

        itemBtn.appendChild(badge);
        itemBtn.appendChild(body);

        itemBtn.addEventListener('click', function () {
          if (state !== activeState || state.currentChapterIndex === idx) return;
          state.currentChapterIndex = idx;
          state.activeStep = 'theory';
          state.exerciseSession = null;
          state.exerciseConfig.countMode = getDefaultCountMode(chapter.questions.length);
          syncUrlHash(state);
          renderAllPanels(state);
          scrollToMainTop(state);
        });

        list.appendChild(itemBtn);
      })(i, state.chapters[i]);
    }

    card.appendChild(list);
    host.appendChild(card);
  }

  function renderStepper(state, chapter, status) {
    var stepper = el('div', 'theory-stepper');

    var theoryBtn = el('button', 'theory-step-btn' + (state.activeStep === 'theory' ? ' is-active' : ''));
    theoryBtn.type = 'button';
    theoryBtn.setAttribute('aria-pressed', String(state.activeStep === 'theory'));
    var num1 = el('span', 'theory-step-num' + (status.theoryRead ? ' is-done' : ''));
    if (status.theoryRead) {
      num1.appendChild(createSvgIcon('check'));
    } else {
      num1.textContent = '1';
    }
    var txt1 = el('span', 'theory-step-text');
    txt1.appendChild(el('span', 'theory-step-title', 'Bước 1: Học lý thuyết'));
    txt1.appendChild(
      el('span', 'theory-step-sub', status.theoryRead ? 'Đã đánh dấu đã đọc' : 'Nắm kiến thức trọng tâm')
    );
    theoryBtn.appendChild(num1);
    theoryBtn.appendChild(txt1);

    theoryBtn.addEventListener('click', function () {
      if (state !== activeState || state.activeStep === 'theory') return;
      state.activeStep = 'theory';
      syncUrlHash(state);
      renderMainPanel(state);
    });

    var exBtn = el('button', 'theory-step-btn' + (state.activeStep === 'exercise' ? ' is-active' : ''));
    exBtn.type = 'button';
    exBtn.setAttribute('aria-pressed', String(state.activeStep === 'exercise'));
    var num2 = el('span', 'theory-step-num' + (status.exercisePassed ? ' is-done' : ''));
    if (status.exercisePassed) {
      num2.appendChild(createSvgIcon('check'));
    } else {
      num2.textContent = '2';
    }
    var txt2 = el('span', 'theory-step-text');
    txt2.appendChild(el('span', 'theory-step-title', 'Bước 2: Làm bài tập chương'));
    var sub2Text = chapter.questions.length === 0
      ? 'Chưa có câu hỏi'
      : status.attempts > 0
        ? 'Kỷ lục: ' + status.bestAccuracy + '% (' + chapter.questions.length + ' câu)'
        : chapter.questions.length + ' câu trắc nghiệm củng cố';
    txt2.appendChild(el('span', 'theory-step-sub', sub2Text));
    exBtn.appendChild(num2);
    exBtn.appendChild(txt2);

    exBtn.addEventListener('click', function () {
      if (state !== activeState || state.activeStep === 'exercise') return;
      state.activeStep = 'exercise';
      if (!state.exerciseSession && chapter.questions.length > 0) {
        startChapterExercise(state);
      }
      syncUrlHash(state);
      renderMainPanel(state);
    });

    stepper.appendChild(theoryBtn);
    stepper.appendChild(exBtn);
    return stepper;
  }

  function renderTheoryStep(state, host, chapter, status) {
    // 1. Chapter Hero Overview Card
    var heroCard = el('article', 'card theory-hero-card stack-md');
    var topBadges = el('div', 'row-wrap');
    topBadges.appendChild(
      el('span', 'badge badge-code', 'Chương ' + (state.currentChapterIndex + 1) + ' / ' + state.chapters.length)
    );
    topBadges.appendChild(el('span', 'badge badge-neutral', chapter.sections.length + ' mục kiến thức'));
    topBadges.appendChild(el('span', 'badge badge-primary', chapter.questions.length + ' câu bài tập'));

    if (status.isCompleted) {
      topBadges.appendChild(el('span', 'badge badge-success', 'Đã hoàn thành chương'));
    } else if (status.theoryRead) {
      topBadges.appendChild(el('span', 'badge badge-primary', 'Đã đọc lý thuyết'));
    }

    heroCard.appendChild(topBadges);
    heroCard.appendChild(el('h2', 'theory-chapter-heading wrap-anywhere', chapter.topic));
    if (chapter.summary) {
      heroCard.appendChild(el('p', 'theory-chapter-summary', chapter.summary));
    }

    if (chapter.keyPoints && chapter.keyPoints.length > 0) {
      var kpBox = el('div', 'theory-keypoints-box stack-sm');
      kpBox.appendChild(el('div', 'theory-keypoints-title', 'Ghi nhớ trọng tâm'));
      var kpList = el('ul', 'theory-points-list');
      for (var k = 0; k < chapter.keyPoints.length; k += 1) {
        kpList.appendChild(el('li', '', chapter.keyPoints[k]));
      }
      kpBox.appendChild(kpList);
      heroCard.appendChild(kpBox);
    }

    host.appendChild(heroCard);

    // 2. Structured Theory Sections
    if (chapter.sections && chapter.sections.length > 0) {
      var sectionsWrap = el('div', 'theory-sections-list');
      for (var s = 0; s < chapter.sections.length; s += 1) {
        var sec = chapter.sections[s];
        var secCard = el('article', 'card theory-section-card stack-sm');

        if (sec.heading) {
          secCard.appendChild(el('h3', 'theory-section-title', sec.heading));
        }
        if (sec.intro) {
          secCard.appendChild(el('p', 'theory-section-intro', sec.intro));
        }
        if (Array.isArray(sec.points) && sec.points.length > 0) {
          var ul = el('ul', 'theory-points-list');
          for (var p = 0; p < sec.points.length; p += 1) {
            ul.appendChild(el('li', '', sec.points[p]));
          }
          secCard.appendChild(ul);
        }
        if (sec.note) {
          var noteBox = el('div', 'theory-section-note', sec.note);
          secCard.appendChild(noteBox);
        }

        sectionsWrap.appendChild(secCard);
      }
      host.appendChild(sectionsWrap);
    } else {
      var noMatBox = el('div', 'card stack-sm');
      noMatBox.appendChild(el('h3', 'card-title', 'Chưa có bài giảng lý thuyết chi tiết'));
      noMatBox.appendChild(
        el(
          'p',
          'text-secondary text-sm',
          'Chương này hiện chưa có nội dung tóm tắt lý thuyết riêng. Bạn có thể chuyển sang Bước 2 để làm bài tập củng cố và đọc phần giải thích đáp án từng câu.'
        )
      );
      host.appendChild(noMatBox);
    }

    // 3. Reference Files (if any)
    if (chapter.referenceFiles && chapter.referenceFiles.length > 0) {
      var refCard = el('section', 'card stack-sm');
      refCard.appendChild(el('h3', 'card-title', 'Tài liệu gốc tham khảo'));
      var refsWrap = el('div', 'material-refs');
      for (var r = 0; r < chapter.referenceFiles.length; r += 1) {
        var rf = chapter.referenceFiles[r];
        var a = el('a', 'material-ref-link', rf.type ? rf.name + ' (' + rf.type + ')' : rf.name);
        a.href = rf.path;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        refsWrap.appendChild(a);
      }
      refCard.appendChild(refsWrap);
      host.appendChild(refCard);
    }

    // 4. Bottom Action Bar (Mark read + Launch Chapter Exercises)
    var bottomBar = el('section', 'card theory-bottom-bar');
    var barText = el('div', 'stack-sm');
    barText.appendChild(
      el('h3', 'card-title', status.theoryRead ? 'Đã hoàn thành phần lý thuyết' : 'Xong lý thuyết chương này?')
    );
    barText.appendChild(
      el(
        'p',
        'text-secondary text-sm',
        chapter.questions.length > 0
          ? 'Chuyển sang làm ngay ' + chapter.questions.length + ' câu bài tập trắc nghiệm của chương để củng cố kiến thức.'
          : 'Bạn có thể đánh dấu đã đọc và chuyển sang chương tiếp theo.'
      )
    );

    var barActions = el('div', 'row-wrap');

    var toggleReadBtn = el(
      'button',
      'btn ' + (status.theoryRead ? 'btn-success' : 'btn-outline')
    );
    toggleReadBtn.type = 'button';
    if (status.theoryRead) {
      toggleReadBtn.appendChild(createSvgIcon('check'));
    }
    toggleReadBtn.appendChild(
      el('span', '', status.theoryRead ? 'Đã đọc lý thuyết' : 'Đánh dấu đã đọc')
    );
    toggleReadBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      var nextFlag = !status.theoryRead;
      state.progress = QuizApp.Storage.setChapterTheoryRead(state.subjectMeta.code, chapter.topic, nextFlag);
      notifyToast(
        nextFlag ? 'Đã đánh dấu hoàn thành lý thuyết chương này.' : 'Đã bỏ đánh dấu đã đọc lý thuyết.',
        nextFlag ? 'success' : 'info'
      );
      renderAllPanels(state);
    });
    barActions.appendChild(toggleReadBtn);

    if (chapter.questions.length > 0) {
      var goExBtn = el('button', 'btn btn-primary btn-lg');
      goExBtn.type = 'button';
      goExBtn.appendChild(
        el('span', '', status.theoryRead ? 'Làm bài tập chương' : 'Hoàn thành lý thuyết & Làm bài tập')
      );
      goExBtn.appendChild(createSvgIcon('arrow-right'));
      goExBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        if (!status.theoryRead) {
          state.progress = QuizApp.Storage.setChapterTheoryRead(state.subjectMeta.code, chapter.topic, true);
        }
        state.activeStep = 'exercise';
        if (!state.exerciseSession) {
          startChapterExercise(state);
        }
        syncUrlHash(state);
        renderAllPanels(state);
        scrollToMainTop(state);
      });
      barActions.appendChild(goExBtn);
    }

    bottomBar.appendChild(barText);
    bottomBar.appendChild(barActions);
    host.appendChild(bottomBar);

    // 5. Chapter Prev / Next Footer
    if (state.chapters.length > 1) {
      var navRow = el('div', 'theory-chapter-nav');
      var prevBtn = el('button', 'btn btn-ghost btn-sm');
      prevBtn.type = 'button';
      prevBtn.disabled = state.currentChapterIndex <= 0;
      prevBtn.appendChild(createSvgIcon('arrow-left'));
      prevBtn.appendChild(el('span', '', 'Chương trước'));
      prevBtn.addEventListener('click', function () {
        if (state !== activeState || state.currentChapterIndex <= 0) return;
        state.currentChapterIndex -= 1;
        state.activeStep = 'theory';
        state.exerciseSession = null;
        state.exerciseConfig.countMode = getDefaultCountMode(state.chapters[state.currentChapterIndex].questions.length);
        syncUrlHash(state);
        renderAllPanels(state);
        scrollToMainTop(state);
      });

      var nextBtn = el('button', 'btn btn-ghost btn-sm');
      nextBtn.type = 'button';
      nextBtn.disabled = state.currentChapterIndex >= state.chapters.length - 1;
      nextBtn.appendChild(el('span', '', 'Chương tiếp theo'));
      nextBtn.appendChild(createSvgIcon('arrow-right'));
      nextBtn.addEventListener('click', function () {
        if (state !== activeState || state.currentChapterIndex >= state.chapters.length - 1) return;
        state.currentChapterIndex += 1;
        state.activeStep = 'theory';
        state.exerciseSession = null;
        state.exerciseConfig.countMode = getDefaultCountMode(state.chapters[state.currentChapterIndex].questions.length);
        syncUrlHash(state);
        renderAllPanels(state);
        scrollToMainTop(state);
      });

      navRow.appendChild(prevBtn);
      navRow.appendChild(nextBtn);
      host.appendChild(navRow);
    }
  }

  function renderExerciseConfigBar(state, chapter) {
    var totalAvail = chapter.questions.length;
    var card = el('div', 'card theory-exercise-config stack-sm');

    var topRow = el('div', 'scope-bar');
    var titleGroup = el('div', 'stack-sm');
    titleGroup.appendChild(el('h2', 'card-title', 'Bài tập củng cố — ' + (chapter.title || chapter.topic)));
    titleGroup.appendChild(
      el('p', 'text-xs text-secondary', 'Chọn số câu và chế độ luyện tập; đáp án đúng và giải thích sẽ hiện ngay sau khi chọn.')
    );
    topRow.appendChild(titleGroup);

    var backTheoryBtn = el('button', 'btn btn-outline btn-sm');
    backTheoryBtn.type = 'button';
    backTheoryBtn.appendChild(createSvgIcon('book'));
    backTheoryBtn.appendChild(el('span', '', 'Xem lại lý thuyết'));
    backTheoryBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.activeStep = 'theory';
      syncUrlHash(state);
      renderMainPanel(state);
    });
    topRow.appendChild(backTheoryBtn);
    card.appendChild(topRow);

    var controlsRow = el('div', 'theory-config-controls');

    // Count chips
    var countGroup = el('div', 'row-wrap');
    countGroup.appendChild(el('span', 'text-xs font-semibold text-secondary', 'Số câu:'));

    var countOptions = [];
    for (var i = 0; i < EXERCISE_PRESETS.length; i += 1) {
      if (EXERCISE_PRESETS[i] < totalAvail) {
        countOptions.push({ mode: EXERCISE_PRESETS[i], label: EXERCISE_PRESETS[i] + ' câu' });
      }
    }
    countOptions.push({ mode: 'all', label: 'Tất cả (' + totalAvail + ' câu)' });

    if (
      state.exerciseConfig.countMode !== 'all' &&
      Number(state.exerciseConfig.countMode) >= totalAvail
    ) {
      state.exerciseConfig.countMode = 'all';
    }

    for (var c = 0; c < countOptions.length; c += 1) {
      (function (opt) {
        var active = state.exerciseConfig.countMode === opt.mode;
        var chip = el('button', 'tab-btn' + (active ? ' is-active' : ''), opt.label);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(active));
        chip.addEventListener('click', function () {
          if (state !== activeState) return;
          state.exerciseConfig.countMode = opt.mode;
          startChapterExercise(state);
          renderMainPanel(state);
        });
        countGroup.appendChild(chip);
      })(countOptions[c]);
    }

    // Mode switch
    var modeGroup = el('div', 'row-wrap');
    var modeDefs = [
      { key: 'smart', label: 'Ưu tiên câu chưa làm & sai' },
      { key: 'random', label: 'Ngẫu nhiên' }
    ];
    for (var m = 0; m < modeDefs.length; m += 1) {
      (function (def) {
        var active = state.exerciseConfig.mode === def.key;
        var mBtn = el('button', 'tab-btn' + (active ? ' is-active' : ''), def.label);
        mBtn.type = 'button';
        mBtn.setAttribute('aria-pressed', String(active));
        mBtn.addEventListener('click', function () {
          if (state !== activeState || state.exerciseConfig.mode === def.key) return;
          state.exerciseConfig.mode = def.key;
          startChapterExercise(state);
          renderMainPanel(state);
        });
        modeGroup.appendChild(mBtn);
      })(modeDefs[m]);
    }

    var reshuffleBtn = el('button', 'btn btn-outline btn-sm');
    reshuffleBtn.type = 'button';
    reshuffleBtn.appendChild(createSvgIcon('rotate-ccw'));
    reshuffleBtn.appendChild(el('span', '', 'Đề mới'));
    reshuffleBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      startChapterExercise(state);
      renderMainPanel(state);
    });
    modeGroup.appendChild(reshuffleBtn);

    controlsRow.appendChild(countGroup);
    controlsRow.appendChild(modeGroup);
    card.appendChild(controlsRow);

    return card;
  }

  function computeSessionSummary(session) {
    var total = session.questions.length;
    var correct = 0;
    var wrong = 0;
    var unanswered = 0;
    var wrongSourceQuestions = [];

    for (var i = 0; i < total; i += 1) {
      var q = session.questions[i];
      var ans = session.answers.get(q.id);
      var src = session.sourceById.get(q.id);
      if (!ans) {
        unanswered += 1;
        if (src) {
          wrongSourceQuestions.push(src);
        }
      } else if (ans.isCorrect) {
        correct += 1;
      } else {
        wrong += 1;
        if (src) {
          wrongSourceQuestions.push(src);
        }
      }
    }

    var accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
    return {
      total: total,
      correct: correct,
      wrong: wrong,
      unanswered: unanswered,
      accuracy: accuracy,
      wrongSourceQuestions: wrongSourceQuestions
    };
  }

  function finishExerciseSession(state, chapter) {
    var session = state.exerciseSession;
    if (!session) return;
    session.finished = true;
    if (!session.resultSaved) {
      var summary = computeSessionSummary(session);
      if (summary.total > 0) {
        state.progress = QuizApp.Storage.saveChapterExerciseResult(
          state.subjectMeta.code,
          chapter.topic,
          summary.correct,
          summary.total
        );
        session.resultSaved = true;
      }
    }
    renderAllPanels(state);
    scrollToMainTop(state);
  }

  function renderExerciseResult(state, host, chapter, session, status) {
    var summary = computeSessionSummary(session);
    var passed = summary.accuracy >= PASS_THRESHOLD;

    var card = el('section', 'card theory-result-card stack-md');
    var topRow = el('div', 'row-wrap');
    topRow.appendChild(
      el(
        'span',
        'badge ' + (passed ? 'badge-success' : 'badge-warning'),
        passed ? 'Đạt yêu cầu chương (≥ ' + PASS_THRESHOLD + '%)' : 'Cần ôn thêm (dưới ' + PASS_THRESHOLD + '%)'
      )
    );
    if (session.isWrongRetry) {
      topRow.appendChild(el('span', 'badge badge-primary', 'Lượt ôn lại câu làm sai'));
    }
    card.appendChild(topRow);

    card.appendChild(
      el('div', 'theory-result-score', summary.correct + '/' + summary.total + ' câu đúng (' + summary.accuracy + '%)')
    );

    card.appendChild(
      el(
        'p',
        'text-secondary',
        passed
          ? 'Tuyệt vời! Bạn đã nắm vững kiến thức trọng tâm của "' + (chapter.title || chapter.topic) + '".'
          : 'Bạn nên đọc lại các mục lý thuyết trọng tâm hoặc làm lại các câu chưa đúng để nâng tỷ lệ đạt từ ' + PASS_THRESHOLD + '% trở lên.'
      )
    );

    var statsRow = el('div', 'subject-metrics');
    statsRow.appendChild(el('span', 'subject-metric-pill', 'Đúng: ' + summary.correct));
    statsRow.appendChild(el('span', 'subject-metric-pill', 'Sai: ' + summary.wrong));
    if (summary.unanswered > 0) {
      statsRow.appendChild(el('span', 'subject-metric-pill', 'Chưa làm: ' + summary.unanswered));
    }
    statsRow.appendChild(el('span', 'subject-metric-pill', 'Kỷ lục chương: ' + status.bestAccuracy + '%'));
    card.appendChild(statsRow);

    var actions = el('div', 'row-wrap');

    if (summary.wrongSourceQuestions.length > 0) {
      var retryLabel = summary.unanswered > 0
        ? 'Ôn lại ' + summary.wrongSourceQuestions.length + ' câu sai & chưa làm'
        : 'Ôn lại ' + summary.wrongSourceQuestions.length + ' câu làm sai';
      var retryWrongBtn = el('button', 'btn btn-warning', retryLabel);
      retryWrongBtn.type = 'button';
      retryWrongBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        startChapterExercise(state, summary.wrongSourceQuestions);
        renderMainPanel(state);
        scrollToMainTop(state);
      });
      actions.appendChild(retryWrongBtn);
    }

    var newSetBtn = el('button', 'btn btn-outline', 'Làm bộ bài tập mới');
    newSetBtn.type = 'button';
    newSetBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      startChapterExercise(state);
      renderMainPanel(state);
      scrollToMainTop(state);
    });
    actions.appendChild(newSetBtn);

    if (state.currentChapterIndex < state.chapters.length - 1) {
      var nextChapBtn = el('button', 'btn btn-primary');
      nextChapBtn.type = 'button';
      nextChapBtn.appendChild(el('span', '', 'Học chương tiếp theo'));
      nextChapBtn.appendChild(createSvgIcon('arrow-right'));
      nextChapBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        state.currentChapterIndex += 1;
        state.activeStep = 'theory';
        state.exerciseSession = null;
        state.exerciseConfig.countMode = getDefaultCountMode(
          state.chapters[state.currentChapterIndex].questions.length
        );
        syncUrlHash(state);
        renderAllPanels(state);
        scrollToMainTop(state);
      });
      actions.appendChild(nextChapBtn);
    }

    var examChapBtn = el('button', 'btn btn-secondary', 'Thi thử chương này');
    examChapBtn.type = 'button';
    examChapBtn.addEventListener('click', function () {
      navigateTo('exam', state.subjectMeta.code, { topic: chapter.topic });
    });
    actions.appendChild(examChapBtn);

    var reviewTheoryBtn = el('button', 'btn btn-ghost', 'Xem lại lý thuyết');
    reviewTheoryBtn.type = 'button';
    reviewTheoryBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.activeStep = 'theory';
      syncUrlHash(state);
      renderMainPanel(state);
      scrollToMainTop(state);
    });
    actions.appendChild(reviewTheoryBtn);

    card.appendChild(actions);
    host.appendChild(card);
  }

  function renderExerciseStep(state, host, chapter, status) {
    if (!chapter.questions || chapter.questions.length === 0) {
      var emptyBox = el('div', 'empty-state');
      emptyBox.appendChild(el('h2', 'card-title', 'Chưa có bài tập cho chương này'));
      emptyBox.appendChild(
        el('p', 'text-secondary', 'Chương này hiện chưa có câu hỏi trắc nghiệm nào trong ngân hàng đề.')
      );
      var backBtn = el('button', 'btn btn-primary', 'Quay lại phần lý thuyết');
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () {
        state.activeStep = 'theory';
        syncUrlHash(state);
        renderMainPanel(state);
      });
      emptyBox.appendChild(backBtn);
      host.appendChild(emptyBox);
      return;
    }

    if (!state.exerciseSession) {
      startChapterExercise(state);
    }

    host.appendChild(renderExerciseConfigBar(state, chapter));

    var session = state.exerciseSession;
    if (!session || session.questions.length === 0) {
      return;
    }

    if (session.finished) {
      renderExerciseResult(state, host, chapter, session, status);
      return;
    }

    var total = session.questions.length;
    if (session.currentIndex >= total) session.currentIndex = total - 1;
    if (session.currentIndex < 0) session.currentIndex = 0;

    var q = session.questions[session.currentIndex];
    var ans = session.answers.get(q.id) || null;
    var summary = computeSessionSummary(session);
    var answeredCount = summary.correct + summary.wrong;
    var progPct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

    // Session status bar
    var statusBar = el('div', 'card stack-sm');
    var statusTop = el('div', 'row-wrap');
    statusTop.style.justifyContent = 'space-between';
    statusTop.appendChild(
      el('span', 'text-sm font-semibold', 'Tiến độ bài tập: ' + answeredCount + '/' + total + ' câu đã trả lời')
    );
    var scoreBadges = el('div', 'row-wrap');
    scoreBadges.appendChild(el('span', 'badge badge-success', 'Đúng: ' + summary.correct));
    scoreBadges.appendChild(el('span', 'badge badge-danger', 'Sai: ' + summary.wrong));
    statusTop.appendChild(scoreBadges);

    var track = el('div', 'progress-track');
    var fill = el('div', progPct === 100 ? 'progress-fill is-success' : 'progress-fill');
    fill.style.width = progPct + '%';
    track.appendChild(fill);

    statusBar.appendChild(statusTop);
    statusBar.appendChild(track);
    host.appendChild(statusBar);

    // Question card
    var isFlagged = (state.progress.flaggedQuestions || []).indexOf(q.id) !== -1;
    var qCard = el('article', 'card question-card');

    var metaRow = el('div', 'question-meta');
    var metaLeft = el('div', 'question-meta-left');
    metaLeft.appendChild(el('span', 'question-number', 'Câu ' + (session.currentIndex + 1) + ' / ' + total));
    metaLeft.appendChild(el('span', 'question-topic', chapter.title || chapter.topic));

    var flagBtn = el('button', 'flag-btn' + (isFlagged ? ' is-flagged' : ''));
    flagBtn.type = 'button';
    flagBtn.setAttribute('aria-pressed', String(isFlagged));
    flagBtn.appendChild(createSvgIcon('flag'));
    var flagLabel = el('span', '', isFlagged ? 'Đã đánh dấu ôn lại' : 'Câu khó / Cần ôn lại');
    flagBtn.appendChild(flagLabel);
    flagBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      var result = QuizApp.Storage.toggleFlaggedQuestion(state.subjectMeta.code, q.id);
      state.progress = result.progress;
      flagBtn.classList.toggle('is-flagged', result.flagged);
      flagBtn.setAttribute('aria-pressed', String(result.flagged));
      flagLabel.textContent = result.flagged ? 'Đã đánh dấu ôn lại' : 'Câu khó / Cần ôn lại';
    });

    metaRow.appendChild(metaLeft);
    metaRow.appendChild(flagBtn);
    qCard.appendChild(metaRow);

    qCard.appendChild(el('p', 'question-stem', q.question));

    var optionsList = el('div', 'options-list');
    var opts = Array.isArray(q.shuffledOptions) ? q.shuffledOptions : [];
    for (var i = 0; i < opts.length; i += 1) {
      (function (opt) {
        var optBtn = el('button', 'option-btn');
        optBtn.type = 'button';

        if (ans) {
          optBtn.disabled = true;
          if (opt.key === ans.selectedDisplayKey) {
            optBtn.classList.add('is-selected', ans.isCorrect ? 'is-correct' : 'is-wrong');
          } else if (opt.key === q.correctDisplayKey) {
            optBtn.classList.add('is-correct');
          } else {
            optBtn.classList.add('is-dimmed');
          }
        }

        optBtn.appendChild(el('span', 'option-key', opt.key));
        optBtn.appendChild(el('span', 'option-text', opt.text));

        optBtn.addEventListener('click', function () {
          if (state !== activeState || session.answers.has(q.id)) return;
          var isCorrect = opt.key === q.correctDisplayKey;
          session.answers.set(q.id, {
            selectedDisplayKey: opt.key,
            originalKey: opt.originalKey,
            isCorrect: isCorrect
          });
          state.progress = QuizApp.Storage.saveStudyAnswer(
            state.subjectMeta.code,
            q.id,
            opt.originalKey,
            isCorrect
          );
          renderMainPanel(state);
        });

        optionsList.appendChild(optBtn);
      })(opts[i]);
    }
    qCard.appendChild(optionsList);

    if (ans) {
      var banner = el('div', 'feedback-banner ' + (ans.isCorrect ? 'is-correct' : 'is-wrong'));
      banner.setAttribute('role', 'status');
      banner.textContent = ans.isCorrect
        ? 'Chính xác!'
        : 'Chưa chính xác! Đáp án đúng là ' + q.correctDisplayKey;
      qCard.appendChild(banner);

      var expBox = el('div', 'explanation-box');
      expBox.appendChild(el('strong', 'explanation-title', 'Giải thích:'));
      expBox.appendChild(
        el(
          'span',
          'wrap-anywhere',
          q.explanation ? q.explanation : 'Chưa có giải thích chi tiết cho câu hỏi này.'
        )
      );
      qCard.appendChild(expBox);
    }

    var actionsRow = el('div', 'question-actions');
    var actionsLeft = el('div', 'question-actions-left');

    var tipTheoryBtn = el('button', 'btn btn-outline btn-sm');
    tipTheoryBtn.type = 'button';
    tipTheoryBtn.appendChild(createSvgIcon('book'));
    tipTheoryBtn.appendChild(el('span', '', 'Mở lại lý thuyết'));
    tipTheoryBtn.addEventListener('click', function () {
      if (state !== activeState) return;
      state.activeStep = 'theory';
      syncUrlHash(state);
      renderMainPanel(state);
    });
    actionsLeft.appendChild(tipTheoryBtn);

    var actionsRight = el('div', 'question-actions-right');

    var prevBtn = el('button', 'btn btn-outline btn-sm');
    prevBtn.type = 'button';
    prevBtn.disabled = session.currentIndex <= 0;
    prevBtn.appendChild(createSvgIcon('arrow-left'));
    prevBtn.appendChild(el('span', '', 'Câu trước'));
    prevBtn.addEventListener('click', function () {
      if (state !== activeState || session.currentIndex <= 0) return;
      session.currentIndex -= 1;
      renderMainPanel(state);
    });
    actionsRight.appendChild(prevBtn);

    var isLast = session.currentIndex >= total - 1;
    var allAnswered = answeredCount === total;

    if (!isLast) {
      var nextBtn = el('button', 'btn btn-primary btn-sm');
      nextBtn.type = 'button';
      nextBtn.appendChild(el('span', '', 'Câu tiếp'));
      nextBtn.appendChild(createSvgIcon('arrow-right'));
      nextBtn.addEventListener('click', function () {
        if (state !== activeState || session.currentIndex >= total - 1) return;
        session.currentIndex += 1;
        renderMainPanel(state);
      });
      actionsRight.appendChild(nextBtn);
    }

    if (isLast || allAnswered) {
      var finishBtn = el('button', 'btn btn-success btn-sm');
      finishBtn.type = 'button';
      finishBtn.appendChild(createSvgIcon('check'));
      finishBtn.appendChild(
        el('span', '', allAnswered ? 'Xem kết quả bài tập' : 'Nộp & xem kết quả')
      );
      finishBtn.addEventListener('click', function () {
        if (state !== activeState) return;
        finishExerciseSession(state, chapter);
      });
      actionsRight.appendChild(finishBtn);
    }

    actionsRow.appendChild(actionsLeft);
    actionsRow.appendChild(actionsRight);
    qCard.appendChild(actionsRow);
    host.appendChild(qCard);

    // Navigator strip
    var navCard = el('div', 'card study-nav-strip');
    var navHead = el('div', 'card-header');
    navHead.appendChild(el('h3', 'card-title', 'Danh sách câu bài tập (' + total + ')'));
    navHead.appendChild(el('span', 'text-xs text-muted', 'Nhấn số câu để chuyển nhanh'));
    navCard.appendChild(navHead);

    var grid = el('div', 'navigator-grid');
    for (var n = 0; n < total; n += 1) {
      (function (idx, item) {
        var nBtn = el('button', 'nav-q-btn', String(idx + 1));
        nBtn.type = 'button';
        nBtn.setAttribute('aria-label', 'Chuyển đến câu ' + (idx + 1));
        var nAns = session.answers.get(item.id);
        if (nAns) {
          nBtn.classList.add(nAns.isCorrect ? 'is-correct' : 'is-wrong');
        }
        if (idx === session.currentIndex) {
          nBtn.classList.add('is-current');
          nBtn.setAttribute('aria-current', 'step');
        }
        nBtn.addEventListener('click', function () {
          if (state !== activeState || session.currentIndex === idx) return;
          session.currentIndex = idx;
          renderMainPanel(state);
        });
        grid.appendChild(nBtn);
      })(n, session.questions[n]);
    }
    navCard.appendChild(grid);
    host.appendChild(navCard);
  }

  function renderMainPanel(state) {
    var host = state.refs.mainHost;
    if (!host) return;
    host.textContent = '';

    var chapter = state.chapters[state.currentChapterIndex];
    if (!chapter) return;

    var status = getChapterStatus(state.progress, chapter.topic);
    host.appendChild(renderStepper(state, chapter, status));

    if (state.activeStep === 'exercise') {
      renderExerciseStep(state, host, chapter, status);
    } else {
      renderTheoryStep(state, host, chapter, status);
    }
  }

  function renderAllPanels(state) {
    renderHeader(state);
    renderSidebar(state);
    renderMainPanel(state);
  }

  function buildShell(container, state) {
    container.textContent = '';
    var rootWrap = el('div', 'stack-lg');

    var headerHost = el('div');
    state.refs.headerHost = headerHost;
    rootWrap.appendChild(headerHost);

    var layout = el('div', 'theory-layout');
    var sidebarHost = el('div');
    var mainHost = el('div', 'theory-main stack-md');

    state.refs.sidebarHost = sidebarHost;
    state.refs.mainHost = mainHost;
    state.refs.mainEl = mainHost;

    layout.appendChild(sidebarHost);
    layout.appendChild(mainHost);
    rootWrap.appendChild(layout);
    container.appendChild(rootWrap);
  }

  async function render(container, subjectMeta, options) {
    if (!container) return;

    var token = ++renderToken;
    activeState = null;

    if (!subjectMeta || !subjectMeta.code) {
      renderError(container, 'Không tìm thấy thông tin môn học hợp lệ.');
      return;
    }

    if (!QuizApp.DataLoader || typeof QuizApp.DataLoader.loadSubjectQuestions !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu chưa sẵn sàng.');
      return;
    }

    if (!QuizApp.Storage) {
      renderError(container, 'Mô-đun lưu trữ tiến độ chưa sẵn sàng.');
      return;
    }

    renderLoading(container, 'Đang tải lý thuyết & bài tập môn ' + (subjectMeta.name || subjectMeta.code) + '...');

    var bank;
    try {
      bank = await QuizApp.DataLoader.loadSubjectQuestions(subjectMeta);
    } catch (err) {
      if (token !== renderToken) return;
      renderError(
        container,
        err && err.message ? err.message : 'Không thể tải dữ liệu môn học.',
        function () {
          render(container, subjectMeta, options);
        }
      );
      return;
    }

    if (token !== renderToken) return;

    var chapters = buildChaptersModel(bank);
    if (chapters.length === 0) {
      renderEmptySubject(container, subjectMeta);
      return;
    }

    var initialIndex = 0;
    if (options && typeof options.topic === 'string' && options.topic.trim()) {
      var targetTopic = options.topic.trim();
      for (var i = 0; i < chapters.length; i += 1) {
        if (chapters[i].topic === targetTopic) {
          initialIndex = i;
          break;
        }
      }
    }

    var initialStep = options && options.step === 'exercise' ? 'exercise' : 'theory';
    var progress = QuizApp.Storage.getSubjectProgress(subjectMeta.code);

    var state = {
      subjectMeta: subjectMeta,
      chapters: chapters,
      progress: progress,
      currentChapterIndex: initialIndex,
      activeStep: initialStep,
      exerciseConfig: {
        countMode: getDefaultCountMode(chapters[initialIndex].questions.length),
        mode: 'smart'
      },
      exerciseSession: null,
      refs: {
        headerHost: null,
        sidebarHost: null,
        mainHost: null,
        mainEl: null
      }
    };

    activeState = state;
    if (initialStep === 'exercise' && chapters[initialIndex].questions.length > 0) {
      startChapterExercise(state);
    }

    buildShell(container, state);
    renderAllPanels(state);
  }

  function cleanup() {
    renderToken += 1;
    activeState = null;
  }

  QuizApp.TheoryView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
