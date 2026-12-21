(function (root) {
  'use strict';

  var QuizApp = (root.QuizApp = root.QuizApp || {});
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var ALLOWED_UPLOAD_EXTS = ['.pdf', '.docx', '.pptx', '.ppt', '.txt', '.md'];
  var MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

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
    } else if (type === 'chevron-down') {
      add('polyline', { points: '6 9 12 15 18 9' });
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
    } else if (type === 'upload') {
      add('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' });
      add('polyline', { points: '17 8 12 3 7 8' });
      add('line', { x1: 12, y1: 3, x2: 12, y2: 15 });
    } else if (type === 'close') {
      add('line', { x1: 18, y1: 6, x2: 6, y2: 18 });
      add('line', { x1: 6, y1: 6, x2: 18, y2: 18 });
    } else if (type === 'sparkles') {
      add('path', { d: 'M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z' });
      add('path', { d: 'M5 18l.8 1.8L7.5 20.5l-1.7.7L5 23l-.8-1.8L2.5 20.5l1.7-.7z' });
    }

    return svg;
  }

  function pad2(num) {
    var n = Number(num) || 0;
    return n < 10 ? '0' + n : String(n);
  }

  function sanitizeCodeSlug(code) {
    return String(code || 'SUBJ').replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  function navigateTo(viewName, subjectCode, options) {
    if (QuizApp.App && typeof QuizApp.App.navigate === 'function') {
      QuizApp.App.navigate(viewName, subjectCode, options);
    } else if (subjectCode) {
      root.location.hash = '#' + viewName + '/' + encodeURIComponent(subjectCode);
    } else {
      root.location.hash = '#home';
    }
  }

  function notifyToast(message, type) {
    if (QuizApp.App && typeof QuizApp.App.showToast === 'function') {
      QuizApp.App.showToast(message, type);
    }
  }

  function askConfirm(opts) {
    if (QuizApp.App && typeof QuizApp.App.showConfirm === 'function') {
      return QuizApp.App.showConfirm(opts);
    }
    return Promise.resolve(false);
  }

  function saveUiSession(state) {
    if (!state || !state.subjectMeta || !QuizApp.Storage || typeof QuizApp.Storage.saveActiveTheorySession !== 'function') {
      return;
    }
    QuizApp.Storage.saveActiveTheorySession(state.subjectMeta.code, {
      expandedTopic: state.ui.expandedTopic,
      cardIndexByTopic: state.ui.cardIndexByTopic,
      filterReviewByTopic: state.ui.filterReviewByTopic,
      openSlideNotesByTopic: state.ui.openSlideNotesByTopic
    });
  }

  function syncUrlTopic(state, topic) {
    if (!state || !state.subjectMeta) return;
    try {
      var hash = '#theory/' + encodeURIComponent(state.subjectMeta.code);
      if (topic && topic.indexOf('__deck__') !== 0) {
        var params = new URLSearchParams();
        params.set('topic', topic);
        hash += '?' + params.toString();
      }
      if (root.location && root.location.hash !== hash && root.history && typeof root.history.replaceState === 'function') {
        root.history.replaceState(null, '', hash);
      }
    } catch (err) {
      // Ignore history errors
    }
  }

  /* ------------------------------------------------------------------------
     Loading / Error / Empty States
     ------------------------------------------------------------------------ */

  function renderLoading(container, message) {
    container.textContent = '';
    var box = el('div', 'loading-state');
    var spinner = el('div', 'spinner');
    spinner.setAttribute('aria-hidden', 'true');
    box.appendChild(spinner);
    box.appendChild(el('p', 'text-secondary', message || 'Đang tải lý thuyết và thẻ tự ôn...'));
    container.appendChild(box);
  }

  function renderError(container, message, onRetry, subjectCode) {
    container.textContent = '';
    var box = el('div', 'error-banner');
    box.appendChild(el('h2', 'card-title', 'Không thể tải dữ liệu học tập'));
    box.appendChild(
      el(
        'p',
        'text-secondary',
        message || 'Đã xảy ra lỗi khi tải nội dung lý thuyết. Vui lòng thử lại.'
      )
    );
    var actions = el('div', 'row-wrap');
    if (typeof onRetry === 'function') {
      var retryBtn = el('button', 'btn btn-primary', 'Thử lại');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', onRetry);
      actions.appendChild(retryBtn);
    }
    if (subjectCode) {
      var subjBtn = el('button', 'btn btn-outline', '← Về trang môn');
      subjBtn.type = 'button';
      subjBtn.addEventListener('click', function () {
        navigateTo('subject', subjectCode);
      });
      actions.appendChild(subjBtn);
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
        'Môn "' + (subjectMeta && subjectMeta.name ? subjectMeta.name : '') + '" hiện chưa có tài liệu lý thuyết hay câu hỏi.'
      )
    );
    var actions = el('div', 'row-wrap');
    if (subjectMeta && subjectMeta.code) {
      var subjBtn = el('button', 'btn btn-primary', '← Về trang môn');
      subjBtn.type = 'button';
      subjBtn.addEventListener('click', function () {
        navigateTo('subject', subjectMeta.code);
      });
      actions.appendChild(subjBtn);
    }
    var homeBtn = el('button', 'btn btn-outline', 'Quay lại Trang chủ');
    homeBtn.type = 'button';
    homeBtn.addEventListener('click', function () {
      navigateTo('home');
    });
    actions.appendChild(homeBtn);
    box.appendChild(actions);
    container.appendChild(box);
  }

  /* ------------------------------------------------------------------------
     Model & Deterministic Flashcard Derivation
     ------------------------------------------------------------------------ */

  function isPlaceholderExplanation(exp) {
    var s = typeof exp === 'string' ? exp.trim() : '';
    return !s || s.indexOf('Kiến thức thuộc') === 0;
  }

  function buildKeyPointQuestionPrompt(kpText, idx) {
    var s = String(kpText || '').trim();
    if (!s) return 'Trọng tâm #' + (idx + 1) + ' cần ghi nhớ?';
    var colonIdx = s.indexOf(':');
    if (colonIdx > 3 && colonIdx <= 65) {
      var prefix = s.slice(0, colonIdx).trim();
      return prefix + ' gồm những nội dung cốt lõi nào?';
    }
    var snippet = s.length > 72 ? s.slice(0, 72).replace(/[,\s;:.]+$/, '') + '…' : s;
    return 'Hãy nhắc lại nội dung trọng tâm: "' + snippet + '"';
  }

  function deriveChapterFocusPoints(chapter) {
    if (Array.isArray(chapter.keyPoints) && chapter.keyPoints.length > 0) {
      return chapter.keyPoints.slice(0, 6);
    }
    var derived = [];
    if (Array.isArray(chapter.sections)) {
      for (var s = 0; s < chapter.sections.length && derived.length < 5; s += 1) {
        var sec = chapter.sections[s];
        if (sec && Array.isArray(sec.points)) {
          for (var p = 0; p < sec.points.length && derived.length < 5; p += 1) {
            var pt = String(sec.points[p] || '').trim();
            if (pt) derived.push(pt);
          }
        }
      }
    }
    if (derived.length > 0) return derived;

    var qs = Array.isArray(chapter.questions) ? chapter.questions : [];
    for (var i = 0; i < qs.length && derived.length < 4; i += 1) {
      var q = qs[i];
      if (!q || !q.question || !q.options) continue;
      var ansKey = String(q.answer || 'A').trim().toUpperCase();
      var ansText = q.options[ansKey] || '';
      if (ansText) {
        derived.push(q.question + ' → ' + ansText);
      }
    }
    if (derived.length === 0) {
      derived.push('Xem lại các câu hỏi trắc nghiệm và giải thích trong ngân hàng của chương này.');
    }
    return derived;
  }

  function deriveChapterFlashcards(subjectCode, chapter) {
    var codeSlug = sanitizeCodeSlug(subjectCode);
    var chNum = Number(chapter.chapterNumber) || 1;
    var prefix = 'fc_' + codeSlug + '_ch' + chNum + '_';

    if (Array.isArray(chapter.rawFlashcards) && chapter.rawFlashcards.length > 0) {
      var explicit = [];
      for (var e = 0; e < chapter.rawFlashcards.length; e += 1) {
        var rc = chapter.rawFlashcards[e];
        if (!rc || typeof rc.front !== 'string' || typeof rc.back !== 'string') continue;
        var f = rc.front.trim();
        var b = rc.back.trim();
        if (!f || !b) continue;
        explicit.push({
          id: typeof rc.id === 'string' && rc.id.trim() ? rc.id.trim() : (prefix + (explicit.length + 1)),
          front: f,
          back: b,
          tag: typeof rc.tag === 'string' && rc.tag.trim() ? rc.tag.trim() : 'Lý thuyết'
        });
      }
      if (explicit.length > 0) return explicit;
    }

    var cards = [];
    var seenFront = new Set();

    function pushCard(front, back, tag) {
      var fClean = String(front || '').trim();
      var bClean = String(back || '').trim();
      if (!fClean || !bClean) return;
      var norm = fClean.toLowerCase();
      if (seenFront.has(norm)) return;
      seenFront.add(norm);
      cards.push({
        id: prefix + (cards.length + 1),
        front: fClean,
        back: bClean,
        tag: tag || ('Chương ' + chNum)
      });
    }

    var keyPoints = Array.isArray(chapter.keyPoints) ? chapter.keyPoints : [];
    for (var k = 0; k < keyPoints.length && cards.length < 4; k += 1) {
      pushCard(buildKeyPointQuestionPrompt(keyPoints[k], k), keyPoints[k], 'Trọng tâm');
    }

    var sections = Array.isArray(chapter.sections) ? chapter.sections : [];
    for (var s = 0; s < sections.length && cards.length < 6; s += 1) {
      var sec = sections[s];
      if (!sec) continue;
      var heading = typeof sec.heading === 'string' ? sec.heading.trim() : '';
      var pts = Array.isArray(sec.points) ? sec.points : [];
      var bodyLines = [];
      if (sec.intro && String(sec.intro).trim()) {
        bodyLines.push(String(sec.intro).trim());
      }
      for (var p = 0; p < pts.length && p < 3; p += 1) {
        if (pts[p] && String(pts[p]).trim()) {
          bodyLines.push('• ' + String(pts[p]).trim());
        }
      }
      if (sec.note && String(sec.note).trim()) {
        bodyLines.push('Lưu ý: ' + String(sec.note).trim());
      }
      if (heading && bodyLines.length > 0) {
        pushCard(
          'Nội dung chính của "' + heading + '" là gì?',
          bodyLines.join('\n'),
          'Mục kiến thức'
        );
      }
    }

    // Representative questions (prefer ones with real explanations first)
    var qs = Array.isArray(chapter.questions) ? chapter.questions : [];
    var withExp = [];
    var withoutExp = [];
    for (var i = 0; i < qs.length; i += 1) {
      var q = qs[i];
      if (!q || !q.question || !q.options) continue;
      if (!isPlaceholderExplanation(q.explanation)) {
        withExp.push(q);
      } else {
        withoutExp.push(q);
      }
    }
    var orderedQs = withExp.concat(withoutExp);
    for (var qIdx = 0; qIdx < orderedQs.length && cards.length < 8; qIdx += 1) {
      var item = orderedQs[qIdx];
      var ansKey = String(item.answer || 'A').trim().toUpperCase();
      var ansText = item.options[ansKey] || '';
      if (!ansText) continue;
      var backTxt = 'Đáp án đúng: ' + ansText;
      if (item.explanation && !isPlaceholderExplanation(item.explanation)) {
        backTxt += '\n\nGiải thích: ' + item.explanation.trim();
      }
      pushCard(item.question, backTxt, 'Câu hỏi trọng tâm');
    }

    if (cards.length === 0) {
      pushCard(
        'Nội dung chính của "' + (chapter.title || chapter.topic) + '"?',
        chapter.summary || 'Hãy ôn tập các câu hỏi trắc nghiệm thuộc chủ đề này để nắm vững kiến thức.',
        'Tổng quan'
      );
    }

    return cards;
  }

  function buildChaptersModel(bank, subjectCode) {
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
      if (!topicKey || seenTopics.has(topicKey)) continue;
      seenTopics.add(topicKey);
      var chapQuestions = questionsByTopic.get(topicKey) || [];
      var chObj = {
        chapterNumber: Number(mat.chapterNumber) || (chapters.length + 1),
        topic: topicKey,
        title: mat.title || topicKey,
        summary: mat.summary || (chapQuestions.length + ' câu hỏi ôn tập thuộc chủ đề này'),
        keyPoints: Array.isArray(mat.keyPoints) ? mat.keyPoints : [],
        sections: Array.isArray(mat.sections) ? mat.sections : [],
        referenceFiles: Array.isArray(mat.referenceFiles) ? mat.referenceFiles : [],
        rawFlashcards: Array.isArray(mat.flashcards) ? mat.flashcards : null,
        questions: chapQuestions,
        hasMaterial: true
      };
      chObj.focusPoints = deriveChapterFocusPoints(chObj);
      chObj.baseFlashcards = deriveChapterFlashcards(subjectCode, chObj);
      chapters.push(chObj);
    }

    for (var j = 0; j < topicOrder.length; j += 1) {
      var extraTopic = topicOrder[j];
      if (seenTopics.has(extraTopic)) continue;
      seenTopics.add(extraTopic);
      var qsForTopic = questionsByTopic.get(extraTopic) || [];
      var synth = {
        chapterNumber: chapters.length + 1,
        topic: extraTopic,
        title: extraTopic,
        summary: 'Tổng hợp ' + qsForTopic.length + ' câu hỏi trọng tâm và kiến thức cốt lõi của chủ đề.',
        keyPoints: [],
        sections: [],
        referenceFiles: [],
        rawFlashcards: null,
        questions: qsForTopic,
        hasMaterial: false
      };
      synth.focusPoints = deriveChapterFocusPoints(synth);
      synth.baseFlashcards = deriveChapterFlashcards(subjectCode, synth);
      chapters.push(synth);
    }

    return chapters;
  }

  function getAttachedDecksForChapter(state, topic) {
    var out = [];
    for (var i = 0; i < state.lectureDecks.length; i += 1) {
      var d = state.lectureDecks[i];
      if (d && d.chapterTopic === topic) {
        out.push(d);
      }
    }
    return out;
  }

  function getStandaloneDecks(state) {
    var chapterTopicSet = new Set();
    for (var i = 0; i < state.chapters.length; i += 1) {
      chapterTopicSet.add(state.chapters[i].topic);
    }
    var out = [];
    for (var j = 0; j < state.lectureDecks.length; j += 1) {
      var d = state.lectureDecks[j];
      if (!d) continue;
      if (!d.chapterTopic || !chapterTopicSet.has(d.chapterTopic)) {
        out.push(d);
      }
    }
    return out;
  }

  function getChapterCards(state, chapter) {
    var cards = chapter.baseFlashcards.slice();
    var attached = getAttachedDecksForChapter(state, chapter.topic);
    for (var i = 0; i < attached.length; i += 1) {
      var d = attached[i];
      if (Array.isArray(d.cards)) {
        for (var c = 0; c < d.cards.length; c += 1) {
          cards.push(d.cards[c]);
        }
      }
    }
    return cards;
  }

  function computeCardMemoryStats(cards, flashcardStates) {
    var states = flashcardStates || {};
    var remembered = 0;
    var review = 0;
    for (var i = 0; i < cards.length; i += 1) {
      var st = states[cards[i].id];
      if (st === 'remembered') {
        remembered += 1;
      } else if (st === 'review') {
        review += 1;
      }
    }
    return {
      total: cards.length,
      remembered: remembered,
      review: review
    };
  }

  function getChapterReadFlag(progress, topic) {
    var cpMap = progress && progress.chapterProgress ? progress.chapterProgress : null;
    return Boolean(cpMap && cpMap[topic] && cpMap[topic].theoryRead);
  }

  function formatGeneratorModeLabel(mode) {
    if (mode === 'gemini') return 'AI Gemini';
    if (mode === 'openai') return 'AI OpenAI';
    if (mode === 'ollama') return 'AI Ollama';
    if (mode === 'basic-fallback') return 'Trích xuất cơ bản (dự phòng)';
    return 'Trích xuất cơ bản';
  }

  /* ------------------------------------------------------------------------
     Server Status Probe & Lecture Upload
     ------------------------------------------------------------------------ */

  function probeLocalServerStatus(state) {
    if (!state) return;
    state.serverStatus.checking = true;
    renderUploadCard(state);

    fetch('./api/admin/status', { method: 'GET', cache: 'no-store' })
      .then(function (resp) {
        if (!resp.ok) {
          throw new Error('HTTP ' + resp.status);
        }
        return resp.json();
      })
      .then(function (data) {
        if (state !== activeState) return;
        state.serverStatus = {
          checking: false,
          online: Boolean(data && data.ok && data.flashcardUpload),
          serverAiConfigured: Boolean(data && data.serverAiConfigured),
          checkedOnce: true
        };
        renderUploadCard(state);
      })
      .catch(function () {
        if (state !== activeState) return;
        state.serverStatus = {
          checking: false,
          online: false,
          serverAiConfigured: false,
          checkedOnce: true
        };
        renderUploadCard(state);
      });
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      if (typeof FileReader === 'undefined') {
        reject(new Error('Trình duyệt không hỗ trợ đọc tệp cục bộ (FileReader).'));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var result = typeof reader.result === 'string' ? reader.result : '';
        if (!result) {
          reject(new Error('Không thể đọc nội dung tệp tải lên.'));
          return;
        }
        resolve(result);
      };
      reader.onerror = function () {
        reject(reader.error || new Error('Lỗi khi đọc tệp từ máy tính.'));
      };
      reader.readAsDataURL(file);
    });
  }

  function getFileExtension(filename) {
    var name = String(filename || '').trim().toLowerCase();
    var dotIdx = name.lastIndexOf('.');
    return dotIdx === -1 ? '' : name.slice(dotIdx);
  }

  /* ------------------------------------------------------------------------
     Header & Upload Card Rendering
     ------------------------------------------------------------------------ */

  function renderHeader(state) {
    var host = state.refs.headerHost;
    if (!host) return;
    host.textContent = '';

    var flashStates = (state.progress && state.progress.flashcardStates) || {};
    var totalCards = 0;
    var totalRemembered = 0;
    var totalReview = 0;
    var readCount = 0;

    for (var i = 0; i < state.chapters.length; i += 1) {
      var ch = state.chapters[i];
      if (getChapterReadFlag(state.progress, ch.topic)) {
        readCount += 1;
      }
      var chCards = getChapterCards(state, ch);
      var chStats = computeCardMemoryStats(chCards, flashStates);
      totalCards += chStats.total;
      totalRemembered += chStats.remembered;
      totalReview += chStats.review;
    }

    var standalone = getStandaloneDecks(state);
    for (var d = 0; d < standalone.length; d += 1) {
      var deckStats = computeCardMemoryStats(standalone[d].cards || [], flashStates);
      totalCards += deckStats.total;
      totalRemembered += deckStats.remembered;
      totalReview += deckStats.review;
    }

    var pct = totalCards > 0 ? Math.round((totalRemembered / totalCards) * 100) : 0;

    var bar = el('div', 'view-header-bar');

    var left = el('div', 'stack-sm');
    var topActionRow = el('div', 'row-wrap');
    var backSubjectBtn = el('button', 'btn btn-outline btn-sm', '← Về trang môn');
    backSubjectBtn.type = 'button';
    backSubjectBtn.addEventListener('click', function () {
      navigateTo('subject', state.subjectMeta.code);
    });
    topActionRow.appendChild(backSubjectBtn);
    topActionRow.appendChild(el('span', 'badge badge-code', state.subjectMeta.code));
    left.appendChild(topActionRow);

    left.appendChild(el('h1', 'view-title', 'Học lý thuyết: ' + state.subjectMeta.name));

    var badges = el('div', 'row-wrap');
    badges.appendChild(
      el('span', 'badge badge-primary', totalRemembered + '/' + totalCards + ' thẻ đã nhớ (' + pct + '%)')
    );
    badges.appendChild(
      el('span', 'badge badge-neutral', 'Đã đọc ' + readCount + '/' + state.chapters.length + ' chương')
    );
    if (totalReview > 0) {
      badges.appendChild(el('span', 'badge badge-warning', totalReview + ' thẻ cần ôn lại'));
    }
    if (state.lectureDecks.length > 0) {
      badges.appendChild(el('span', 'badge badge-success', state.lectureDecks.length + ' bộ thẻ bài giảng'));
    }
    left.appendChild(badges);

    var progWrap = el('div', 'theory-header-progress stack-sm');
    var track = el('div', 'progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(pct));
    track.setAttribute('aria-label', 'Tiến độ ghi nhớ thẻ tự ôn');
    var fill = el('div', pct === 100 && totalCards > 0 ? 'progress-fill is-success' : 'progress-fill');
    fill.style.width = pct + '%';
    track.appendChild(fill);
    progWrap.appendChild(track);
    left.appendChild(progWrap);

    var right = el('div', 'row-wrap');

    var studyBtn = el('button', 'btn btn-outline btn-sm');
    studyBtn.type = 'button';
    studyBtn.appendChild(createSvgIcon('list'));
    studyBtn.appendChild(el('span', '', 'Luyện câu hỏi'));
    studyBtn.addEventListener('click', function () {
      navigateTo('study', state.subjectMeta.code, { mode: 'chapter' });
    });

    var examBtn = el('button', 'btn btn-secondary btn-sm');
    examBtn.type = 'button';
    examBtn.appendChild(createSvgIcon('exam'));
    examBtn.appendChild(el('span', '', 'Thi thử'));
    examBtn.addEventListener('click', function () {
      navigateTo('exam', state.subjectMeta.code, { mode: 'mock' });
    });

    right.appendChild(studyBtn);
    right.appendChild(examBtn);

    bar.appendChild(left);
    bar.appendChild(right);
    host.appendChild(bar);
  }

  function renderUploadCard(state) {
    var host = state.refs.uploadHost;
    if (!host) return;
    host.textContent = '';

    var card = el('section', 'card theory-upload-card');
    var header = el('div', 'theory-upload-header');

    var titleGroup = el('div', 'stack-sm');
    var titleRow = el('div', 'row-wrap');
    titleRow.appendChild(createSvgIcon('sparkles'));
    titleRow.appendChild(el('h2', 'card-title', 'Upload bài giảng tạo Flashcard'));

    if (state.serverStatus.checking) {
      titleRow.appendChild(el('span', 'badge badge-neutral', 'Đang kiểm tra máy chủ...'));
    } else if (state.serverStatus.online) {
      titleRow.appendChild(el('span', 'badge badge-success', 'Máy chủ cục bộ sẵn sàng'));
      if (state.serverStatus.serverAiConfigured) {
        titleRow.appendChild(el('span', 'badge badge-primary', 'Đã có AI trên máy chủ'));
      }
    } else {
      titleRow.appendChild(el('span', 'badge badge-warning', 'Máy chủ cục bộ chưa bật'));
    }

    titleGroup.appendChild(titleRow);
    titleGroup.appendChild(
      el(
        'p',
        'text-sm text-secondary',
        'Tải lên tệp bài giảng (.pdf, .docx, .pptx, .ppt, .txt, .md) để tự động trích xuất và tạo bộ thẻ tự ôn.'
      )
    );

    var toggleBtn = el('button', 'btn btn-outline btn-sm');
    toggleBtn.type = 'button';
    toggleBtn.setAttribute('aria-expanded', String(state.uploadOpen));
    toggleBtn.appendChild(createSvgIcon('upload'));
    toggleBtn.appendChild(el('span', '', state.uploadOpen ? 'Thu gọn' : 'Tải bài giảng lên'));
    toggleBtn.addEventListener('click', function () {
      state.uploadOpen = !state.uploadOpen;
      renderUploadCard(state);
    });

    header.appendChild(titleGroup);
    header.appendChild(toggleBtn);
    card.appendChild(header);

    if (!state.uploadOpen) {
      host.appendChild(card);
      return;
    }

    var body = el('div', 'theory-upload-body');

    if (!state.serverStatus.checking && !state.serverStatus.online) {
      var offlineNotice = el('div', 'theory-section-note stack-sm');
      offlineNotice.appendChild(
        el(
          'strong',
          '',
          'Chức năng tạo Flashcard từ tệp bài giảng cần máy chủ cục bộ Python đang chạy.'
        )
      );
      offlineNotice.appendChild(
        el(
          'p',
          'text-sm',
          'Hãy chạy tệp mo_web_admin.bat hoặc mở terminal và gõ: python scripts/admin_server.py (mặc định tại http://127.0.0.1:4173), sau đó bấm Kiểm tra lại.'
        )
      );
      var recheckBtn = el('button', 'btn btn-outline btn-sm', 'Kiểm tra lại kết nối');
      recheckBtn.type = 'button';
      recheckBtn.addEventListener('click', function () {
        probeLocalServerStatus(state);
      });
      offlineNotice.appendChild(recheckBtn);
      body.appendChild(offlineNotice);
    }

    var form = el('form', 'stack-md');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      handleGenerateLectureDeck(state);
    });

    var gridRow = el('div', 'admin-form-grid');

    // File input field
    var fileField = el('div', 'admin-field');
    var fileLabel = el('label', 'config-label', 'Tệp bài giảng (.pdf, .docx, .pptx, .ppt, .txt, .md)');
    fileLabel.setAttribute('for', 'theory-lecture-file');
    var fileInput = document.createElement('input');
    fileInput.id = 'theory-lecture-file';
    fileInput.type = 'file';
    fileInput.className = 'input';
    fileInput.accept = '.pdf,.docx,.pptx,.ppt,.txt,.md';
    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;
      state.uploadForm.file = file;
      if (file && !state.uploadForm.deckTitle.trim()) {
        var baseName = file.name.replace(/\.[^.]+$/, '');
        state.uploadForm.deckTitle = baseName;
        if (titleInput) titleInput.value = baseName;
      }
    });
    fileField.appendChild(fileLabel);
    fileField.appendChild(fileInput);
    gridRow.appendChild(fileField);

    // Optional deck title
    var titleField = el('div', 'admin-field');
    var titleLabel = el('label', 'config-label', 'Tiêu đề bộ thẻ (tùy chọn)');
    titleLabel.setAttribute('for', 'theory-deck-title');
    var titleInput = document.createElement('input');
    titleInput.id = 'theory-deck-title';
    titleInput.type = 'text';
    titleInput.className = 'input';
    titleInput.placeholder = 'Ví dụ: Bài giảng Tuần 1';
    titleInput.value = state.uploadForm.deckTitle;
    titleInput.addEventListener('input', function () {
      state.uploadForm.deckTitle = titleInput.value;
    });
    titleField.appendChild(titleLabel);
    titleField.appendChild(titleInput);
    gridRow.appendChild(titleField);

    // Target chapter selector
    var targetField = el('div', 'admin-field');
    var targetLabel = el('label', 'config-label', 'Vị trí lưu bộ thẻ');
    targetLabel.setAttribute('for', 'theory-deck-target');
    var targetSelect = document.createElement('select');
    targetSelect.id = 'theory-deck-target';
    targetSelect.className = 'input';
    var standaloneOpt = document.createElement('option');
    standaloneOpt.value = '';
    standaloneOpt.textContent = 'Tạo bộ thẻ bài giảng riêng';
    targetSelect.appendChild(standaloneOpt);
    for (var c = 0; c < state.chapters.length; c += 1) {
      var ch = state.chapters[c];
      var opt = document.createElement('option');
      opt.value = ch.topic;
      opt.textContent = 'Gắn vào: ' + (ch.title || ch.topic);
      targetSelect.appendChild(opt);
    }
    targetSelect.value = state.uploadForm.chapterTopic || '';
    targetSelect.addEventListener('change', function () {
      state.uploadForm.chapterTopic = targetSelect.value;
    });
    targetField.appendChild(targetLabel);
    targetField.appendChild(targetSelect);
    gridRow.appendChild(targetField);

    form.appendChild(gridRow);

    // Collapsible AI API settings
    var aiToggleRow = el('div', 'row-wrap');
    var aiToggleBtn = el('button', 'theory-handbook-link');
    aiToggleBtn.type = 'button';
    aiToggleBtn.textContent = (state.aiSettingsOpen ? '▾ ' : '▸ ') +
      'Cấu hình AI tạo thẻ (tùy chọn — mặc định dùng trích xuất cơ bản)';
    aiToggleBtn.addEventListener('click', function () {
      state.aiSettingsOpen = !state.aiSettingsOpen;
      renderUploadCard(state);
    });
    aiToggleRow.appendChild(aiToggleBtn);
    form.appendChild(aiToggleRow);

    if (state.aiSettingsOpen) {
      var aiBox = el('div', 'theory-ai-box');
      var aiCfg = state.aiConfig;

      var aiGrid = el('div', 'admin-form-grid');

      // Provider
      var provField = el('div', 'admin-field');
      var provLabel = el('label', 'config-label', 'Nhà cung cấp AI');
      provLabel.setAttribute('for', 'theory-ai-provider');
      var provSelect = document.createElement('select');
      provSelect.id = 'theory-ai-provider';
      provSelect.className = 'input';
      var providers = [
        { val: 'basic', label: 'Trích xuất cơ bản (Không dùng AI)' },
        { val: 'gemini', label: 'Google Gemini API' },
        { val: 'openai', label: 'OpenAI / Tương thích OpenAI' },
        { val: 'ollama', label: 'Ollama cục bộ' }
      ];
      for (var p = 0; p < providers.length; p += 1) {
        var pOpt = document.createElement('option');
        pOpt.value = providers[p].val;
        pOpt.textContent = providers[p].label;
        provSelect.appendChild(pOpt);
      }
      provSelect.value = aiCfg.provider || 'basic';
      provSelect.addEventListener('change', function () {
        state.aiConfig.provider = provSelect.value;
      });
      provField.appendChild(provLabel);
      provField.appendChild(provSelect);
      aiGrid.appendChild(provField);

      // API Key
      var keyField = el('div', 'admin-field');
      var keyLabel = el('label', 'config-label', 'API Key (chỉ lưu trên trình duyệt)');
      keyLabel.setAttribute('for', 'theory-ai-key');
      var keyInput = document.createElement('input');
      keyInput.id = 'theory-ai-key';
      keyInput.type = 'password';
      keyInput.className = 'input';
      keyInput.autocomplete = 'off';
      keyInput.placeholder = 'AIza... hoặc sk-... (để trống nếu dùng Basic/Ollama)';
      keyInput.value = aiCfg.apiKey || '';
      keyInput.addEventListener('input', function () {
        state.aiConfig.apiKey = keyInput.value;
      });
      keyField.appendChild(keyLabel);
      keyField.appendChild(keyInput);
      aiGrid.appendChild(keyField);

      // Model
      var modelField = el('div', 'admin-field');
      var modelLabel = el('label', 'config-label', 'Tên Model (tùy chọn)');
      modelLabel.setAttribute('for', 'theory-ai-model');
      var modelInput = document.createElement('input');
      modelInput.id = 'theory-ai-model';
      modelInput.type = 'text';
      modelInput.className = 'input';
      modelInput.placeholder = 'gemini-2.5-flash / gpt-4o-mini / qwen2.5';
      modelInput.value = aiCfg.model || '';
      modelInput.addEventListener('input', function () {
        state.aiConfig.model = modelInput.value;
      });
      modelField.appendChild(modelLabel);
      modelField.appendChild(modelInput);
      aiGrid.appendChild(modelField);

      // Base URL
      var urlField = el('div', 'admin-field');
      var urlLabel = el('label', 'config-label', 'Base URL (tùy chọn, http:// hoặc https://)');
      urlLabel.setAttribute('for', 'theory-ai-baseurl');
      var urlInput = document.createElement('input');
      urlInput.id = 'theory-ai-baseurl';
      urlInput.type = 'url';
      urlInput.className = 'input';
      urlInput.placeholder = 'https://api.openai.com/v1 hoặc http://127.0.0.1:11434';
      urlInput.value = aiCfg.baseUrl || '';
      urlInput.addEventListener('input', function () {
        state.aiConfig.baseUrl = urlInput.value;
      });
      urlField.appendChild(urlLabel);
      urlField.appendChild(urlInput);
      aiGrid.appendChild(urlField);

      aiBox.appendChild(aiGrid);

      var aiActions = el('div', 'row-wrap');
      var saveAiBtn = el('button', 'btn btn-outline btn-sm', 'Lưu cấu hình AI');
      saveAiBtn.type = 'button';
      saveAiBtn.addEventListener('click', function () {
        state.aiConfig = QuizApp.Storage.saveAiConfig(state.aiConfig);
        notifyToast('Đã lưu cấu hình AI trên trình duyệt (localStorage).', 'success');
      });
      var clearAiBtn = el('button', 'btn btn-ghost btn-sm', 'Xóa cấu hình AI');
      clearAiBtn.type = 'button';
      clearAiBtn.addEventListener('click', function () {
        QuizApp.Storage.clearAiConfig();
        state.aiConfig = QuizApp.Storage.getAiConfig();
        notifyToast('Đã xóa cấu hình AI đã lưu.', 'info');
        renderUploadCard(state);
      });
      aiActions.appendChild(saveAiBtn);
      aiActions.appendChild(clearAiBtn);
      aiActions.appendChild(
        el(
          'span',
          'text-xs text-muted',
          'Bảo mật: API key chỉ lưu cục bộ trong trình duyệt, không bao giờ ghi vào data/*.json.'
        )
      );
      aiBox.appendChild(aiActions);
      form.appendChild(aiBox);
    }

    var submitRow = el('div', 'row-wrap');
    var submitBtn = el('button', 'btn btn-primary');
    submitBtn.type = 'submit';
    submitBtn.disabled = state.uploadBusy || !state.serverStatus.online;
    submitBtn.appendChild(createSvgIcon('sparkles'));
    submitBtn.appendChild(
      el('span', '', state.uploadBusy ? 'Đang trích xuất & tạo thẻ...' : 'Trích xuất & Tạo Flashcard')
    );
    submitRow.appendChild(submitBtn);
    if (state.uploadStatusMsg) {
      submitRow.appendChild(el('span', 'text-sm text-secondary', state.uploadStatusMsg));
    }
    form.appendChild(submitRow);

    body.appendChild(form);
    card.appendChild(body);
    host.appendChild(card);
  }

  async function handleGenerateLectureDeck(state) {
    if (!state || state.uploadBusy) return;
    if (!state.serverStatus.online) {
      notifyToast('Máy chủ cục bộ chưa chạy. Hãy khởi động scripts/admin_server.py trước.', 'error');
      return;
    }
    var file = state.uploadForm.file;
    if (!file) {
      notifyToast('Vui lòng chọn một tệp bài giảng (.pdf, .docx, .pptx, .ppt, .txt, .md).', 'error');
      return;
    }
    var ext = getFileExtension(file.name);
    if (ALLOWED_UPLOAD_EXTS.indexOf(ext) === -1) {
      notifyToast('Định dạng tệp không hợp lệ. Chỉ hỗ trợ .pdf, .docx, .pptx, .ppt, .txt, .md.', 'error');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      notifyToast('Dung lượng tệp vượt quá giới hạn tối đa 20 MB.', 'error');
      return;
    }

    // Persist AI settings locally in browser (never on disk)
    state.aiConfig = QuizApp.Storage.saveAiConfig(state.aiConfig);

    state.uploadBusy = true;
    state.uploadStatusMsg = 'Đang đọc tệp và trích xuất nội dung...';
    renderUploadCard(state);

    try {
      var dataUrl = await readFileAsBase64(file);
      if (state !== activeState) return;

      var payload = {
        filename: file.name,
        fileBase64: dataUrl,
        subjectCode: state.subjectMeta.code,
        subjectName: state.subjectMeta.name,
        deckTitle: state.uploadForm.deckTitle.trim(),
        aiConfig: state.aiConfig
      };

      var resp = await fetch('./api/flashcards/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      var resJson = null;
      try {
        resJson = await resp.json();
      } catch (parseErr) {
        resJson = null;
      }

      if (!resp.ok || !resJson || !resJson.ok) {
        var errMsg = (resJson && resJson.error) ? resJson.error : ('Lỗi máy chủ (HTTP ' + resp.status + ')');
        throw new Error(errMsg);
      }

      if (state !== activeState) return;

      var deckId = 'deck_' + Date.now();
      var rawDeck = resJson.deck || {};
      var rawCards = Array.isArray(rawDeck.cards) ? rawDeck.cards : [];
      var cardsWithUniqueIds = [];
      for (var i = 0; i < rawCards.length; i += 1) {
        var rc = rawCards[i];
        if (!rc || !rc.front || !rc.back) continue;
        cardsWithUniqueIds.push({
          id: deckId + '_' + (cardsWithUniqueIds.length + 1),
          front: String(rc.front),
          back: String(rc.back),
          tag: rc.tag ? String(rc.tag) : ''
        });
      }

      var newDeck = {
        id: deckId,
        title: rawDeck.title || state.uploadForm.deckTitle.trim() || file.name,
        filename: rawDeck.filename || file.name,
        chapterTopic: state.uploadForm.chapterTopic || '',
        generatorMode: resJson.generatorMode || 'basic',
        createdAt: new Date().toISOString(),
        cards: cardsWithUniqueIds
      };

      state.lectureDecks = QuizApp.Storage.addLectureDeck(state.subjectMeta.code, newDeck);
      var targetTopicKey = newDeck.chapterTopic ? newDeck.chapterTopic : ('__deck__' + newDeck.id);
      state.ui.expandedTopic = targetTopicKey;
      state.ui.cardIndexByTopic[targetTopicKey] = 0;
      state.ui.filterReviewByTopic[targetTopicKey] = false;
      saveUiSession(state);

      state.uploadForm.file = null;
      state.uploadForm.deckTitle = '';
      state.uploadBusy = false;
      state.uploadStatusMsg = '';
      state.uploadOpen = false;

      if (resJson.warning) {
        notifyToast(resJson.warning, 'info');
      } else {
        notifyToast(
          'Đã tạo thành công ' + cardsWithUniqueIds.length + ' flashcard (' + formatGeneratorModeLabel(newDeck.generatorMode) + ').',
          'success'
        );
      }

      renderAll(state);
    } catch (err) {
      if (state !== activeState) return;
      state.uploadBusy = false;
      state.uploadStatusMsg = '';
      notifyToast(err && err.message ? err.message : 'Không thể tạo flashcard từ bài giảng.', 'error');
      renderUploadCard(state);
    }
  }

  /* ------------------------------------------------------------------------
     Handbook Modal (Detailed Theory Sections & References)
     ------------------------------------------------------------------------ */

  function closeHandbookModal(state) {
    if (!state || !state.refs.modalHost) return;
    state.refs.modalHost.textContent = '';
    if (state.modalKeyHandler) {
      document.removeEventListener('keydown', state.modalKeyHandler);
      state.modalKeyHandler = null;
    }
    if (state.lastModalFocus && typeof state.lastModalFocus.focus === 'function') {
      try {
        state.lastModalFocus.focus();
      } catch (e) {
        // Ignore focus restoration error
      }
      state.lastModalFocus = null;
    }
  }

  function openHandbookModal(state, chapter, triggerEl) {
    if (!state || !state.refs.modalHost) return;
    closeHandbookModal(state);
    state.lastModalFocus = triggerEl || document.activeElement;

    var backdrop = el('div', 'modal-backdrop');
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'theory-handbook-title');

    var modalCard = el('div', 'modal-card bg-modal-card');

    var modalHeader = el('div', 'modal-header');
    var headerTitleWrap = el('div', 'stack-sm');
    headerTitleWrap.appendChild(
      el('span', 'theory-chapter-eyebrow', 'CẨM NANG CHƯƠNG ' + (chapter.chapterNumber || 1))
    );
    var titleEl = el('h2', 'modal-title', chapter.title || chapter.topic);
    titleEl.id = 'theory-handbook-title';
    headerTitleWrap.appendChild(titleEl);

    var closeBtn = el('button', 'btn btn-icon btn-sm');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng cẩm nang');
    closeBtn.appendChild(createSvgIcon('close'));
    closeBtn.addEventListener('click', function () {
      closeHandbookModal(state);
    });

    modalHeader.appendChild(headerTitleWrap);
    modalHeader.appendChild(closeBtn);
    modalCard.appendChild(modalHeader);

    var modalBody = el('div', 'modal-body bg-modal-body stack-md');

    if (chapter.summary) {
      modalBody.appendChild(el('p', 'theory-chapter-summary', chapter.summary));
    }

    if (Array.isArray(chapter.sections) && chapter.sections.length > 0) {
      for (var s = 0; s < chapter.sections.length; s += 1) {
        var sec = chapter.sections[s];
        var secBox = el('article', 'theory-handbook-drawer');
        if (sec.heading) {
          secBox.appendChild(el('h3', 'theory-section-title', sec.heading));
        }
        if (sec.intro) {
          secBox.appendChild(el('p', 'theory-section-intro', sec.intro));
        }
        if (Array.isArray(sec.points) && sec.points.length > 0) {
          var ul = el('ul', 'theory-points-list');
          for (var p = 0; p < sec.points.length; p += 1) {
            ul.appendChild(el('li', '', sec.points[p]));
          }
          secBox.appendChild(ul);
        }
        if (sec.note) {
          secBox.appendChild(el('div', 'theory-section-note', sec.note));
        }
        modalBody.appendChild(secBox);
      }
    } else {
      var fallbackBox = el('div', 'theory-handbook-drawer');
      fallbackBox.appendChild(el('h3', 'theory-section-title', 'Tóm tắt kiến thức trọng tâm'));
      var fpList = el('ol', 'theory-focus-list');
      for (var f = 0; f < chapter.focusPoints.length; f += 1) {
        fpList.appendChild(el('li', '', chapter.focusPoints[f]));
      }
      fallbackBox.appendChild(fpList);
      fallbackBox.appendChild(
        el(
          'p',
          'text-xs text-muted',
          'Môn/chương này chưa có tài liệu cẩm nang chi tiết riêng; các ý trọng tâm được tổng hợp từ ngân hàng câu hỏi.'
        )
      );
      modalBody.appendChild(fallbackBox);
    }

    if (Array.isArray(chapter.referenceFiles) && chapter.referenceFiles.length > 0) {
      var refWrap = el('div', 'stack-sm');
      refWrap.appendChild(el('h3', 'theory-panel-title', 'Tài liệu gốc tham khảo'));
      var refsRow = el('div', 'material-refs');
      for (var r = 0; r < chapter.referenceFiles.length; r += 1) {
        var rf = chapter.referenceFiles[r];
        if (!rf || !rf.path) continue;
        var a = el('a', 'material-ref-link', rf.type ? rf.name + ' (' + rf.type + ')' : rf.name);
        a.href = rf.path;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        refsRow.appendChild(a);
      }
      refWrap.appendChild(refsRow);
      modalBody.appendChild(refWrap);
    }

    modalCard.appendChild(modalBody);

    var modalFooter = el('div', 'modal-footer bg-modal-footer');
    var isRead = getChapterReadFlag(state.progress, chapter.topic);
    var readBtn = el('button', 'btn btn-sm ' + (isRead ? 'btn-success' : 'btn-outline'));
    readBtn.type = 'button';
    if (isRead) {
      readBtn.appendChild(createSvgIcon('check'));
    }
    var readLabel = el('span', '', isRead ? 'Đã đọc lý thuyết' : 'Đánh dấu đã đọc lý thuyết');
    readBtn.appendChild(readLabel);
    readBtn.addEventListener('click', function () {
      var nextRead = !getChapterReadFlag(state.progress, chapter.topic);
      state.progress = QuizApp.Storage.setChapterTheoryRead(state.subjectMeta.code, chapter.topic, nextRead);
      readBtn.className = 'btn btn-sm ' + (nextRead ? 'btn-success' : 'btn-outline');
      readBtn.textContent = '';
      if (nextRead) {
        readBtn.appendChild(createSvgIcon('check'));
      }
      readBtn.appendChild(el('span', '', nextRead ? 'Đã đọc lý thuyết' : 'Đánh dấu đã đọc lý thuyết'));
      notifyToast(
        nextRead ? 'Đã đánh dấu đã đọc lý thuyết chương này.' : 'Đã bỏ đánh dấu đã đọc lý thuyết.',
        nextRead ? 'success' : 'info'
      );
      renderHeader(state);
      renderAccordionList(state);
    });

    var footerRight = el('div', 'row-wrap');
    var practiceBtn = el('button', 'btn btn-primary btn-sm', 'Luyện chương ' + (chapter.chapterNumber || 1));
    practiceBtn.type = 'button';
    practiceBtn.addEventListener('click', function () {
      closeHandbookModal(state);
      navigateTo('study', state.subjectMeta.code, { mode: 'chapter', topic: chapter.topic });
    });

    var doneBtn = el('button', 'btn btn-outline btn-sm', 'Đóng');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', function () {
      closeHandbookModal(state);
    });

    footerRight.appendChild(practiceBtn);
    footerRight.appendChild(doneBtn);
    modalFooter.appendChild(readBtn);
    modalFooter.appendChild(footerRight);
    modalCard.appendChild(modalFooter);

    backdrop.appendChild(modalCard);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) {
        closeHandbookModal(state);
      }
    });

    state.modalKeyHandler = function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeHandbookModal(state);
      }
    };
    document.addEventListener('keydown', state.modalKeyHandler);

    state.refs.modalHost.appendChild(backdrop);
    closeBtn.focus();
  }

  /* ------------------------------------------------------------------------
     Flashcard Self-Study Panel (Shared by Chapters & Uploaded Lecture Decks)
     ------------------------------------------------------------------------ */

  function buildFlashcardPanel(state, topicKey, cards) {
    var panel = el('div', 'theory-flashcard-panel');
    var flashStates = (state.progress && state.progress.flashcardStates) || {};
    var stats = computeCardMemoryStats(cards, flashStates);
    var isFilteringReview = Boolean(state.ui.filterReviewByTopic[topicKey]);

    if (isFilteringReview && stats.review === 0) {
      isFilteringReview = false;
      state.ui.filterReviewByTopic[topicKey] = false;
      saveUiSession(state);
    }

    var visibleCards = isFilteringReview
      ? cards.filter(function (c) {
          return flashStates[c.id] === 'review';
        })
      : cards;

    if (visibleCards.length === 0) {
      visibleCards = cards;
    }

    var rawIdx = Number(state.ui.cardIndexByTopic[topicKey]) || 0;
    var currentIdx = Math.max(0, Math.min(visibleCards.length - 1, Math.floor(rawIdx)));
    if (currentIdx !== rawIdx) {
      state.ui.cardIndexByTopic[topicKey] = currentIdx;
    }

    var currentCard = visibleCards[currentIdx] || null;
    var currentCardState = currentCard ? (flashStates[currentCard.id] || 'unseen') : 'unseen';

    // Header row: Thẻ tự ôn + Cần ôn lại (n)
    var fcHeader = el('div', 'theory-flashcard-header');
    fcHeader.appendChild(el('h4', 'theory-panel-title', 'Thẻ tự ôn'));

    var filterBtn = el(
      'button',
      'theory-review-filter-btn' + (isFilteringReview ? ' is-active' : ''),
      'Cần ôn lại (' + stats.review + ')'
    );
    filterBtn.type = 'button';
    filterBtn.disabled = stats.review === 0 && !isFilteringReview;
    filterBtn.setAttribute('aria-pressed', String(isFilteringReview));
    filterBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state !== activeState) return;
      var nextFilter = !Boolean(state.ui.filterReviewByTopic[topicKey]);
      if (nextFilter && stats.review === 0) return;
      state.ui.filterReviewByTopic[topicKey] = nextFilter;
      state.ui.cardIndexByTopic[topicKey] = 0;
      state.flippedByTopic[topicKey] = false;
      saveUiSession(state);
      renderAccordionList(state);
    });
    fcHeader.appendChild(filterBtn);
    panel.appendChild(fcHeader);

    if (!currentCard) {
      panel.appendChild(el('p', 'text-sm text-secondary', 'Chưa có thẻ tự ôn trong mục này.'));
      return panel;
    }

    // 3D Flipcard Scene
    var isFlipped = Boolean(state.flippedByTopic[topicKey]);
    var scene = el('div', 'theory-flashcard-scene');
    var cardEl = el('div', 'theory-flashcard-card' + (isFlipped ? ' is-flipped' : ''));
    cardEl.setAttribute('role', 'button');
    cardEl.setAttribute('tabindex', '0');
    cardEl.setAttribute('aria-pressed', String(isFlipped));
    cardEl.setAttribute('aria-label', isFlipped ? 'Thẻ đang hiện đáp án, nhấn để lật lại câu hỏi' : 'Thẻ câu hỏi, nhấn để lật xem đáp án');

    // Front face
    var frontFace = el('div', 'theory-flashcard-face is-front');
    var frontTop = el('div', 'theory-flashcard-header');
    frontTop.appendChild(el('span', 'theory-flashcard-eyebrow', 'CÂU HỎI'));
    if (currentCardState === 'remembered') {
      frontTop.appendChild(el('span', 'badge badge-success', 'Đã nhớ'));
    } else if (currentCardState === 'review') {
      frontTop.appendChild(el('span', 'badge badge-warning', 'Cần ôn lại'));
    } else if (currentCard.tag) {
      frontTop.appendChild(el('span', 'badge badge-neutral', currentCard.tag));
    }
    frontFace.appendChild(frontTop);
    frontFace.appendChild(el('div', 'theory-flashcard-content', currentCard.front));
    frontFace.appendChild(el('div', 'theory-flashcard-hint', 'Lật thẻ xem đáp án'));

    // Back face
    var backFace = el('div', 'theory-flashcard-face is-back');
    var backTop = el('div', 'theory-flashcard-header');
    backTop.appendChild(el('span', 'theory-flashcard-eyebrow', 'ĐÁP ÁN'));
    if (currentCard.tag) {
      backTop.appendChild(el('span', 'badge badge-neutral', currentCard.tag));
    }
    backFace.appendChild(backTop);
    backFace.appendChild(el('div', 'theory-flashcard-content', currentCard.back));
    backFace.appendChild(el('div', 'theory-flashcard-hint', 'Nhấp để lật lại câu hỏi'));

    cardEl.appendChild(frontFace);
    cardEl.appendChild(backFace);

    function toggleFlip() {
      var next = !cardEl.classList.contains('is-flipped');
      state.flippedByTopic[topicKey] = next;
      cardEl.classList.toggle('is-flipped', next);
      cardEl.setAttribute('aria-pressed', String(next));
      cardEl.setAttribute(
        'aria-label',
        next ? 'Thẻ đang hiện đáp án, nhấn để lật lại câu hỏi' : 'Thẻ câu hỏi, nhấn để lật xem đáp án'
      );
    }

    cardEl.addEventListener('click', toggleFlip);
    cardEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleFlip();
      }
    });

    scene.appendChild(cardEl);
    panel.appendChild(scene);

    // Separate non-nested action buttons: ✓ Đã nhớ & ↻ Cần ôn lại
    var actionsBar = el('div', 'theory-flashcard-actions');

    var rememberBtn = el(
      'button',
      'btn btn-sm ' + (currentCardState === 'remembered' ? 'btn-success' : 'btn-outline'),
      '✓ Đã nhớ'
    );
    rememberBtn.type = 'button';
    rememberBtn.setAttribute('aria-pressed', String(currentCardState === 'remembered'));
    rememberBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state !== activeState) return;
      state.progress = QuizApp.Storage.setFlashcardState(state.subjectMeta.code, currentCard.id, 'remembered');
      var updatedStats = computeCardMemoryStats(cards, state.progress.flashcardStates);
      if (state.ui.filterReviewByTopic[topicKey] && updatedStats.review === 0) {
        state.ui.filterReviewByTopic[topicKey] = false;
        state.ui.cardIndexByTopic[topicKey] = 0;
        state.flippedByTopic[topicKey] = false;
        notifyToast('Tuyệt vời! Bạn đã ôn xong tất cả thẻ cần ôn lại của mục này.', 'success');
      } else if (state.ui.filterReviewByTopic[topicKey]) {
        state.ui.cardIndexByTopic[topicKey] = Math.min(currentIdx, Math.max(0, updatedStats.review - 1));
        state.flippedByTopic[topicKey] = false;
      }
      saveUiSession(state);
      renderHeader(state);
      renderAccordionList(state);
    });

    var reviewBtn = el(
      'button',
      'btn btn-sm ' + (currentCardState === 'review' ? 'btn-warning' : 'btn-outline'),
      '↻ Cần ôn lại'
    );
    reviewBtn.type = 'button';
    reviewBtn.setAttribute('aria-pressed', String(currentCardState === 'review'));
    reviewBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state !== activeState) return;
      state.progress = QuizApp.Storage.setFlashcardState(state.subjectMeta.code, currentCard.id, 'review');
      saveUiSession(state);
      renderHeader(state);
      renderAccordionList(state);
    });

    actionsBar.appendChild(rememberBtn);
    actionsBar.appendChild(reviewBtn);
    panel.appendChild(actionsBar);

    // Navigation row: Trước · x / y · Tiếp
    var navRow = el('div', 'theory-flashcard-nav');

    var prevBtn = el('button', 'btn btn-outline btn-sm', 'Trước');
    prevBtn.type = 'button';
    prevBtn.disabled = currentIdx <= 0;
    prevBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state !== activeState || currentIdx <= 0) return;
      state.ui.cardIndexByTopic[topicKey] = currentIdx - 1;
      state.flippedByTopic[topicKey] = false;
      saveUiSession(state);
      renderAccordionList(state);
    });

    var counterEl = el('span', 'text-sm font-semibold text-secondary', (currentIdx + 1) + ' / ' + visibleCards.length);

    var nextBtn = el('button', 'btn btn-outline btn-sm', 'Tiếp');
    nextBtn.type = 'button';
    nextBtn.disabled = currentIdx >= visibleCards.length - 1;
    nextBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state !== activeState || currentIdx >= visibleCards.length - 1) return;
      state.ui.cardIndexByTopic[topicKey] = currentIdx + 1;
      state.flippedByTopic[topicKey] = false;
      saveUiSession(state);
      renderAccordionList(state);
    });

    navRow.appendChild(prevBtn);
    navRow.appendChild(counterEl);
    navRow.appendChild(nextBtn);
    panel.appendChild(navRow);

    return panel;
  }

  /* ------------------------------------------------------------------------
     Accordion Cards (Chapters + Uploaded Lecture Decks)
     ------------------------------------------------------------------------ */

  function deleteUploadedDeck(state, deck) {
    askConfirm({
      title: 'Xóa bộ thẻ bài giảng',
      message: 'Bạn có chắc muốn xóa bộ thẻ "' + deck.title + '" khỏi môn ' + state.subjectMeta.name + '?',
      confirmText: 'Xóa bộ thẻ',
      cancelText: 'Giữ lại',
      danger: true
    }).then(function (confirmed) {
      if (!confirmed || state !== activeState) return;
      state.lectureDecks = QuizApp.Storage.deleteLectureDeck(state.subjectMeta.code, deck.id);
      var deckKey = '__deck__' + deck.id;
      if (state.ui.expandedTopic === deckKey) {
        state.ui.expandedTopic = state.chapters.length > 0 ? state.chapters[0].topic : null;
      }
      delete state.ui.cardIndexByTopic[deckKey];
      delete state.ui.filterReviewByTopic[deckKey];
      saveUiSession(state);
      notifyToast('Đã xóa bộ thẻ "' + deck.title + '".', 'info');
      renderAll(state);
    });
  }

  function renderChapterCard(state, chapter) {
    var topicKey = chapter.topic;
    var isOpen = state.ui.expandedTopic === topicKey;
    var flashStates = (state.progress && state.progress.flashcardStates) || {};
    var allCards = getChapterCards(state, chapter);
    var memStats = computeCardMemoryStats(allCards, flashStates);
    var memPct = memStats.total > 0 ? Math.round((memStats.remembered / memStats.total) * 100) : 0;
    var isCompleted = memStats.total > 0 && memStats.remembered === memStats.total;
    var isRead = getChapterReadFlag(state.progress, topicKey);
    var chNum = Number(chapter.chapterNumber) || 1;

    var card = el(
      'article',
      'theory-accordion-card' + (isOpen ? ' is-open' : '') + (isCompleted || isRead ? ' is-completed' : '')
    );

    // Header Row
    var header = el('div', 'theory-accordion-header');
    header.setAttribute('role', 'button');
    header.setAttribute('tabindex', '0');
    header.setAttribute('aria-expanded', String(isOpen));

    function toggleExpand() {
      if (state !== activeState) return;
      var nextTopic = state.ui.expandedTopic === topicKey ? null : topicKey;
      state.ui.expandedTopic = nextTopic;
      saveUiSession(state);
      syncUrlTopic(state, nextTopic);
      renderAccordionList(state);
    }

    header.addEventListener('click', toggleExpand);
    header.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleExpand();
      }
    });

    // Left cluster: badge + eyebrow + title + summary
    var leftCluster = el('div', 'theory-accordion-left');
    leftCluster.appendChild(el('span', 'theory-num-badge', pad2(chNum)));

    var titleStack = el('div', 'theory-accordion-title-stack');
    titleStack.appendChild(el('span', 'theory-chapter-eyebrow', 'CHƯƠNG ' + chNum));
    titleStack.appendChild(el('h2', 'theory-chapter-heading wrap-anywhere', chapter.title || chapter.topic));
    if (chapter.summary) {
      titleStack.appendChild(el('p', 'theory-chapter-summary', chapter.summary));
    }
    leftCluster.appendChild(titleStack);

    // Right cluster: memory progress + chevron + Luyện chương N button
    var rightCluster = el('div', 'theory-accordion-right');

    var memProg = el('div', 'theory-memory-progress');
    memProg.appendChild(
      el('span', 'theory-memory-label', memStats.remembered + '/' + memStats.total + ' đã nhớ')
    );
    var track = el('div', 'progress-track');
    var fill = el('div', isCompleted ? 'progress-fill is-success' : 'progress-fill');
    fill.style.width = memPct + '%';
    track.appendChild(fill);
    memProg.appendChild(track);
    rightCluster.appendChild(memProg);

    var chevronBtn = el('button', 'theory-chevron-btn');
    chevronBtn.type = 'button';
    chevronBtn.setAttribute('aria-label', isOpen ? 'Thu gọn chương ' + chNum : 'Mở rộng chương ' + chNum);
    chevronBtn.setAttribute('aria-expanded', String(isOpen));
    chevronBtn.appendChild(createSvgIcon('chevron-down'));
    chevronBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleExpand();
    });
    rightCluster.appendChild(chevronBtn);

    var practiceBtn = el('button', 'btn btn-primary btn-sm theory-practice-btn', 'Luyện chương ' + chNum);
    practiceBtn.type = 'button';
    practiceBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      navigateTo('study', state.subjectMeta.code, { mode: 'chapter', topic: chapter.topic });
    });
    rightCluster.appendChild(practiceBtn);

    header.appendChild(leftCluster);
    header.appendChild(rightCluster);
    card.appendChild(header);

    // Expanded Body
    if (isOpen) {
      var body = el('div', 'theory-expanded-body');
      var grid = el('div', 'theory-expanded-grid');

      // Left Column: Trọng tâm cần nhớ + ▸ Đọc thêm trong cẩm nang
      var focusPanel = el('div', 'theory-focus-panel');
      focusPanel.appendChild(el('h3', 'theory-panel-title', 'Trọng tâm cần nhớ'));

      var focusList = el('ol', 'theory-focus-list');
      for (var f = 0; f < chapter.focusPoints.length; f += 1) {
        focusList.appendChild(el('li', '', chapter.focusPoints[f]));
      }
      focusPanel.appendChild(focusList);

      var handbookLink = el('button', 'theory-handbook-link', '▸ Đọc thêm trong cẩm nang');
      handbookLink.type = 'button';
      handbookLink.addEventListener('click', function (e) {
        e.stopPropagation();
        openHandbookModal(state, chapter, handbookLink);
      });
      focusPanel.appendChild(handbookLink);

      // Show attached uploaded decks (if user linked any to this chapter)
      var attachedDecks = getAttachedDecksForChapter(state, topicKey);
      if (attachedDecks.length > 0) {
        var attachedWrap = el('div', 'stack-sm');
        attachedWrap.appendChild(el('span', 'text-xs font-semibold text-secondary', 'Bài giảng đã gắn vào chương:'));
        for (var ad = 0; ad < attachedDecks.length; ad += 1) {
          (function (deckItem) {
            var row = el('div', 'row-wrap');
            row.appendChild(
              el('span', 'badge badge-primary', deckItem.title + ' (' + deckItem.cards.length + ' thẻ)')
            );
            var delBtn = el('button', 'btn btn-ghost btn-sm', 'Xóa bộ thẻ');
            delBtn.type = 'button';
            delBtn.addEventListener('click', function (e) {
              e.stopPropagation();
              deleteUploadedDeck(state, deckItem);
            });
            row.appendChild(delBtn);
            attachedWrap.appendChild(row);
          })(attachedDecks[ad]);
        }
        focusPanel.appendChild(attachedWrap);
      }

      // Right Column: Thẻ tự ôn flipcard
      var flashcardPanel = buildFlashcardPanel(state, topicKey, allCards);

      grid.appendChild(focusPanel);
      grid.appendChild(flashcardPanel);
      body.appendChild(grid);

      // Bottom Expandable Bar: ▸ Ghi chú theo slide · N mục
      var notesSectionCount = Array.isArray(chapter.sections) && chapter.sections.length > 0
        ? chapter.sections.length
        : (Array.isArray(chapter.referenceFiles) && chapter.referenceFiles.length > 0
          ? chapter.referenceFiles.length
          : 1);
      var isNotesOpen = Boolean(state.ui.openSlideNotesByTopic[topicKey]);

      var slideNotesWrap = el('div', 'theory-slide-notes');
      var notesToggle = el(
        'button',
        'theory-slide-notes-toggle',
        (isNotesOpen ? '▾ ' : '▸ ') + 'Ghi chú theo slide · ' + notesSectionCount + ' mục'
      );
      notesToggle.type = 'button';
      notesToggle.setAttribute('aria-expanded', String(isNotesOpen));
      notesToggle.addEventListener('click', function (e) {
        e.stopPropagation();
        if (state !== activeState) return;
        state.ui.openSlideNotesByTopic[topicKey] = !Boolean(state.ui.openSlideNotesByTopic[topicKey]);
        saveUiSession(state);
        renderAccordionList(state);
      });
      slideNotesWrap.appendChild(notesToggle);

      if (isNotesOpen) {
        var notesBody = el('div', 'theory-slide-notes-body');
        if (Array.isArray(chapter.sections) && chapter.sections.length > 0) {
          for (var s = 0; s < chapter.sections.length; s += 1) {
            var sec = chapter.sections[s];
            var secBox = el('div', 'material-section');
            if (sec.heading) {
              secBox.appendChild(el('div', 'material-section-heading', sec.heading));
            }
            if (sec.intro) {
              secBox.appendChild(el('p', 'text-sm text-secondary', sec.intro));
            }
            if (Array.isArray(sec.points) && sec.points.length > 0) {
              var ptsUl = el('ul', 'material-points-list');
              for (var p = 0; p < sec.points.length; p += 1) {
                ptsUl.appendChild(el('li', '', sec.points[p]));
              }
              secBox.appendChild(ptsUl);
            }
            if (sec.note) {
              secBox.appendChild(el('div', 'theory-section-note', sec.note));
            }
            notesBody.appendChild(secBox);
          }
        } else {
          var fallbackNote = el('div', 'material-section');
          fallbackNote.appendChild(el('div', 'material-section-heading', 'Ghi chú tổng hợp chủ đề'));
          fallbackNote.appendChild(
            el(
              'p',
              'text-sm text-secondary',
              'Chủ đề này chưa có tệp slide bài giảng chi tiết riêng. Bạn có thể tự ôn qua bộ thẻ ở trên hoặc dùng tính năng Upload bài giảng để bổ sung flashcard từ slide của riêng bạn.'
            )
          );
          notesBody.appendChild(fallbackNote);
        }

        if (Array.isArray(chapter.referenceFiles) && chapter.referenceFiles.length > 0) {
          var refsRow = el('div', 'material-refs');
          for (var r = 0; r < chapter.referenceFiles.length; r += 1) {
            var rf = chapter.referenceFiles[r];
            if (!rf || !rf.path) continue;
            var refA = el('a', 'material-ref-link', rf.type ? rf.name + ' (' + rf.type + ')' : rf.name);
            refA.href = rf.path;
            refA.target = '_blank';
            refA.rel = 'noopener noreferrer';
            refsRow.appendChild(refA);
          }
          notesBody.appendChild(refsRow);
        }

        slideNotesWrap.appendChild(notesBody);
      }

      body.appendChild(slideNotesWrap);
      card.appendChild(body);
    }

    return card;
  }

  function renderUploadedDeckCard(state, deck, deckIndex) {
    var deckKey = '__deck__' + deck.id;
    var isOpen = state.ui.expandedTopic === deckKey;
    var flashStates = (state.progress && state.progress.flashcardStates) || {};
    var cards = Array.isArray(deck.cards) ? deck.cards : [];
    var memStats = computeCardMemoryStats(cards, flashStates);
    var memPct = memStats.total > 0 ? Math.round((memStats.remembered / memStats.total) * 100) : 0;
    var isCompleted = memStats.total > 0 && memStats.remembered === memStats.total;

    var card = el(
      'article',
      'theory-accordion-card' + (isOpen ? ' is-open' : '') + (isCompleted ? ' is-completed' : '')
    );

    var header = el('div', 'theory-accordion-header');
    header.setAttribute('role', 'button');
    header.setAttribute('tabindex', '0');
    header.setAttribute('aria-expanded', String(isOpen));

    function toggleExpand() {
      if (state !== activeState) return;
      state.ui.expandedTopic = state.ui.expandedTopic === deckKey ? null : deckKey;
      saveUiSession(state);
      renderAccordionList(state);
    }

    header.addEventListener('click', toggleExpand);
    header.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleExpand();
      }
    });

    var leftCluster = el('div', 'theory-accordion-left');
    leftCluster.appendChild(el('span', 'theory-num-badge', 'BG' + (deckIndex + 1)));

    var titleStack = el('div', 'theory-accordion-title-stack');
    titleStack.appendChild(
      el('span', 'theory-chapter-eyebrow', 'BÀI GIẢNG TẢI LÊN · ' + formatGeneratorModeLabel(deck.generatorMode))
    );
    titleStack.appendChild(el('h2', 'theory-chapter-heading wrap-anywhere', deck.title));
    titleStack.appendChild(
      el(
        'p',
        'theory-chapter-summary',
        (deck.filename ? 'Nguồn: ' + deck.filename + ' · ' : '') + cards.length + ' thẻ tự ôn'
      )
    );
    leftCluster.appendChild(titleStack);

    var rightCluster = el('div', 'theory-accordion-right');

    var memProg = el('div', 'theory-memory-progress');
    memProg.appendChild(
      el('span', 'theory-memory-label', memStats.remembered + '/' + memStats.total + ' đã nhớ')
    );
    var track = el('div', 'progress-track');
    var fill = el('div', isCompleted ? 'progress-fill is-success' : 'progress-fill');
    fill.style.width = memPct + '%';
    track.appendChild(fill);
    memProg.appendChild(track);
    rightCluster.appendChild(memProg);

    var chevronBtn = el('button', 'theory-chevron-btn');
    chevronBtn.type = 'button';
    chevronBtn.setAttribute('aria-label', isOpen ? 'Thu gọn bộ thẻ' : 'Mở rộng bộ thẻ');
    chevronBtn.setAttribute('aria-expanded', String(isOpen));
    chevronBtn.appendChild(createSvgIcon('chevron-down'));
    chevronBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleExpand();
    });
    rightCluster.appendChild(chevronBtn);

    var delBtn = el('button', 'btn btn-outline btn-sm theory-practice-btn', 'Xóa bộ thẻ');
    delBtn.type = 'button';
    delBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      deleteUploadedDeck(state, deck);
    });
    rightCluster.appendChild(delBtn);

    header.appendChild(leftCluster);
    header.appendChild(rightCluster);
    card.appendChild(header);

    if (isOpen) {
      var body = el('div', 'theory-expanded-body');
      var grid = el('div', 'theory-expanded-grid');

      var infoPanel = el('div', 'theory-focus-panel');
      infoPanel.appendChild(el('h3', 'theory-panel-title', 'Tóm tắt bộ thẻ bài giảng'));
      var previewList = el('ol', 'theory-focus-list');
      for (var i = 0; i < cards.length && i < 4; i += 1) {
        previewList.appendChild(el('li', '', cards[i].front));
      }
      infoPanel.appendChild(previewList);
      infoPanel.appendChild(
        el(
          'p',
          'text-xs text-muted',
          'Bộ thẻ này được lưu riêng trên trình duyệt của bạn (localStorage) cho môn ' + state.subjectMeta.name + '.'
        )
      );

      var flashcardPanel = buildFlashcardPanel(state, deckKey, cards);

      grid.appendChild(infoPanel);
      grid.appendChild(flashcardPanel);
      body.appendChild(grid);
      card.appendChild(body);
    }

    return card;
  }

  function renderAccordionList(state) {
    var host = state.refs.listHost;
    if (!host) return;
    host.textContent = '';

    var listWrap = el('div', 'theory-accordion-list');

    for (var i = 0; i < state.chapters.length; i += 1) {
      listWrap.appendChild(renderChapterCard(state, state.chapters[i]));
    }

    var standaloneDecks = getStandaloneDecks(state);
    for (var d = 0; d < standaloneDecks.length; d += 1) {
      listWrap.appendChild(renderUploadedDeckCard(state, standaloneDecks[d], d));
    }

    host.appendChild(listWrap);
  }

  function renderAll(state) {
    renderHeader(state);
    renderUploadCard(state);
    renderAccordionList(state);
  }

  function buildShell(container, state) {
    container.textContent = '';
    var rootWrap = el('div', 'stack-lg');

    var headerHost = el('div');
    var uploadHost = el('div');
    var listHost = el('div');
    var modalHost = el('div');

    state.refs.headerHost = headerHost;
    state.refs.uploadHost = uploadHost;
    state.refs.listHost = listHost;
    state.refs.modalHost = modalHost;

    rootWrap.appendChild(headerHost);
    rootWrap.appendChild(uploadHost);
    rootWrap.appendChild(listHost);
    rootWrap.appendChild(modalHost);
    container.appendChild(rootWrap);
  }

  /* ------------------------------------------------------------------------
     Lifecycle: render() & cleanup()
     ------------------------------------------------------------------------ */

  async function render(container, subjectMeta, options) {
    if (!container) return;

    var token = ++renderToken;
    activeState = null;

    if (!subjectMeta || !subjectMeta.code) {
      renderError(container, 'Không tìm thấy thông tin môn học hợp lệ.');
      return;
    }

    if (!QuizApp.DataLoader || typeof QuizApp.DataLoader.loadSubjectQuestions !== 'function') {
      renderError(container, 'Mô-đun tải dữ liệu chưa sẵn sàng.', null, subjectMeta.code);
      return;
    }

    if (!QuizApp.Storage) {
      renderError(container, 'Mô-đun lưu trữ tiến độ chưa sẵn sàng.', null, subjectMeta.code);
      return;
    }

    renderLoading(container, 'Đang tải lý thuyết & thẻ tự ôn môn ' + (subjectMeta.name || subjectMeta.code) + '...');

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
        },
        subjectMeta.code
      );
      return;
    }

    if (token !== renderToken) return;

    var chapters = buildChaptersModel(bank, subjectMeta.code);
    var lectureDecks = typeof QuizApp.Storage.getLectureDecks === 'function'
      ? QuizApp.Storage.getLectureDecks(subjectMeta.code)
      : [];

    if (chapters.length === 0 && lectureDecks.length === 0) {
      renderEmptySubject(container, subjectMeta);
      return;
    }

    var progress = QuizApp.Storage.getSubjectProgress(subjectMeta.code);
    var savedUi = typeof QuizApp.Storage.getActiveTheorySession === 'function'
      ? QuizApp.Storage.getActiveTheorySession(subjectMeta.code)
      : null;

    var validTopics = new Set();
    for (var i = 0; i < chapters.length; i += 1) {
      validTopics.add(chapters[i].topic);
    }
    for (var d = 0; d < lectureDecks.length; d += 1) {
      validTopics.add('__deck__' + lectureDecks[d].id);
    }

    var initialExpanded = chapters.length > 0 ? chapters[0].topic : ('__deck__' + lectureDecks[0].id);
    if (options && typeof options.topic === 'string' && options.topic.trim() && validTopics.has(options.topic.trim())) {
      initialExpanded = options.topic.trim();
    } else if (savedUi) {
      if (savedUi.expandedTopic === null) {
        initialExpanded = null;
      } else if (typeof savedUi.expandedTopic === 'string' && validTopics.has(savedUi.expandedTopic)) {
        initialExpanded = savedUi.expandedTopic;
      }
    }

    var aiConfig = typeof QuizApp.Storage.getAiConfig === 'function'
      ? QuizApp.Storage.getAiConfig()
      : { provider: 'basic', apiKey: '', model: '', baseUrl: '' };

    var state = {
      subjectMeta: subjectMeta,
      chapters: chapters,
      lectureDecks: lectureDecks,
      progress: progress,
      aiConfig: aiConfig,
      uploadOpen: false,
      aiSettingsOpen: false,
      uploadBusy: false,
      uploadStatusMsg: '',
      uploadForm: {
        file: null,
        deckTitle: '',
        chapterTopic: ''
      },
      serverStatus: {
        checking: true,
        online: false,
        serverAiConfigured: false,
        checkedOnce: false
      },
      ui: {
        expandedTopic: initialExpanded,
        cardIndexByTopic: savedUi && savedUi.cardIndexByTopic ? Object.assign({}, savedUi.cardIndexByTopic) : {},
        filterReviewByTopic: savedUi && savedUi.filterReviewByTopic ? Object.assign({}, savedUi.filterReviewByTopic) : {},
        openSlideNotesByTopic: savedUi && savedUi.openSlideNotesByTopic ? Object.assign({}, savedUi.openSlideNotesByTopic) : {}
      },
      flippedByTopic: {},
      modalKeyHandler: null,
      lastModalFocus: null,
      refs: {
        headerHost: null,
        uploadHost: null,
        listHost: null,
        modalHost: null
      }
    };

    activeState = state;
    buildShell(container, state);
    renderAll(state);
    probeLocalServerStatus(state);
  }

  function cleanup() {
    renderToken += 1;
    if (activeState) {
      closeHandbookModal(activeState);
      saveUiSession(activeState);
    }
    activeState = null;
  }

  QuizApp.TheoryView = {
    render: render,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
