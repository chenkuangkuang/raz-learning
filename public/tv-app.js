(function () {
  var DATA = window.TV_WORDS_A_DATA && window.TV_WORDS_A_DATA.lessons ? window.TV_WORDS_A_DATA.lessons : [];
  var STORAGE_KNOWN = 'tv_words_a_known_v1';
  var STORAGE_STATE = 'tv_words_a_state_v1';
  var state = {
    lessonIndex: 0,
    wordIndex: 0,
    showChinese: false,
    knownWords: loadKnownWords()
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function loadKnownWords() {
    try {
      var raw = localStorage.getItem(STORAGE_KNOWN);
      var list = raw ? JSON.parse(raw) : [];
      return isArray(list) ? list : [];
    } catch (error) {
      return [];
    }
  }

  function saveKnownWords() {
    localStorage.setItem(STORAGE_KNOWN, JSON.stringify(state.knownWords));
  }

  function loadViewState() {
    try {
      var raw = localStorage.getItem(STORAGE_STATE);
      var saved = raw ? JSON.parse(raw) : null;
      if (!saved) {
        return;
      }
      if (typeof saved.lessonIndex === 'number') {
        state.lessonIndex = normalizeIndex(saved.lessonIndex, DATA.length);
      }
      if (typeof saved.wordIndex === 'number') {
        state.wordIndex = saved.wordIndex;
      }
    } catch (error) {}
  }

  function saveViewState() {
    localStorage.setItem(STORAGE_STATE, JSON.stringify({
      lessonIndex: state.lessonIndex,
      wordIndex: state.wordIndex
    }));
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function normalizeIndex(index, total) {
    if (!total) {
      return 0;
    }
    if (index < 0) {
      return total - 1;
    }
    if (index >= total) {
      return 0;
    }
    return index;
  }

  function currentLesson() {
    return DATA[state.lessonIndex] || null;
  }

  function currentItem() {
    var lesson = currentLesson();
    if (!lesson || !lesson.items.length) {
      return null;
    }
    if (state.wordIndex >= lesson.items.length) {
      state.wordIndex = 0;
    }
    return lesson.items[state.wordIndex] || null;
  }

  function hasKnown(word) {
    return state.knownWords.indexOf(word) >= 0;
  }

  function setKnown(word, shouldKnown) {
    var index = state.knownWords.indexOf(word);
    if (shouldKnown && index < 0) {
      state.knownWords.push(word);
    }
    if (!shouldKnown && index >= 0) {
      state.knownWords.splice(index, 1);
    }
    saveKnownWords();
  }

  function countKnownInLesson(lesson) {
    var count = 0;
    var i;
    for (i = 0; i < lesson.items.length; i++) {
      if (hasKnown(lesson.items[i].word)) {
        count += 1;
      }
    }
    return count;
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderTags() {
    var lesson = currentLesson();
    var html = '';
    var i;
    if (!lesson) {
      byId('tv-tags').innerHTML = '';
      return;
    }
    for (i = 0; i < lesson.items.length; i++) {
      var item = lesson.items[i];
      var classes = ['tag'];
      if (i === state.wordIndex) {
        classes.push('current');
      }
      if (hasKnown(item.word)) {
        classes.push('known');
      }
      html += '<button class="' + classes.join(' ') + '" data-word-index="' + i + '">' + escapeHtml(item.word) + '</button>';
    }
    byId('tv-tags').innerHTML = html;

    var buttons = byId('tv-tags').getElementsByTagName('button');
    for (i = 0; i < buttons.length; i++) {
      buttons[i].onclick = function () {
        var nextIndex = parseInt(this.getAttribute('data-word-index'), 10);
        if (!isNaN(nextIndex)) {
          state.wordIndex = nextIndex;
          state.showChinese = false;
          saveViewState();
          render();
        }
      };
    }
  }

  function render() {
    var lesson = currentLesson();
    var item = currentItem();
    if (!lesson || !item) {
      byId('tv-word').innerHTML = '没有可用内容';
      byId('tv-status').innerHTML = '请检查 tv-data.js';
      return;
    }

    byId('tv-lesson').innerHTML = 'Lesson ' + escapeHtml(lesson.lessonNo) + ' · ' + escapeHtml(lesson.title);
    byId('tv-lesson-cn').innerHTML = lesson.titleCn ? escapeHtml(lesson.titleCn) : '&nbsp;';
    byId('tv-word').innerHTML = escapeHtml(item.word);
    byId('tv-chinese').innerHTML = item.chinese ? escapeHtml(item.chinese) : '&nbsp;';
    byId('tv-chinese').className = state.showChinese ? 'chinese' : 'chinese hidden';
    byId('btn-toggle-chinese').innerHTML = state.showChinese ? '隐藏中文' : '显示中文';
    byId('tv-progress').innerHTML = '第 ' + (state.wordIndex + 1) + ' / ' + lesson.items.length + ' 个';
    byId('tv-known').innerHTML = '已掌握 ' + countKnownInLesson(lesson) + ' / ' + lesson.items.length;

    var isKnown = hasKnown(item.word);
    byId('btn-known').innerHTML = isKnown ? '移出已掌握' : '标记已掌握';
    byId('btn-known').className = isKnown ? 'btn warn' : 'btn active';
    byId('tv-status').innerHTML = isKnown ? '这个词已掌握' : '这个词还未掌握';

    renderTags();
  }

  function moveWord(step) {
    var lesson = currentLesson();
    if (!lesson || !lesson.items.length) {
      return;
    }
    state.wordIndex += step;
    if (state.wordIndex < 0) {
      state.wordIndex = lesson.items.length - 1;
    }
    if (state.wordIndex >= lesson.items.length) {
      state.wordIndex = 0;
    }
    state.showChinese = false;
    saveViewState();
    render();
  }

  function moveLesson(step) {
    state.lessonIndex = normalizeIndex(state.lessonIndex + step, DATA.length);
    state.wordIndex = 0;
    state.showChinese = false;
    saveViewState();
    render();
  }

  function nextUnknown() {
    var lesson = currentLesson();
    var i;
    if (!lesson) {
      return;
    }
    for (i = 0; i < lesson.items.length; i++) {
      if (!hasKnown(lesson.items[i].word)) {
        state.wordIndex = i;
        state.showChinese = false;
        saveViewState();
        render();
        return;
      }
    }
    moveLesson(1);
  }

  function toggleKnownCurrent() {
    var item = currentItem();
    if (!item) {
      return;
    }
    setKnown(item.word, !hasKnown(item.word));
    render();
  }

  function toggleChinese() {
    state.showChinese = !state.showChinese;
    render();
  }

  function speakText(text, lang, onDone) {
    if (!window.speechSynthesis || !text) {
      if (onDone) {
        onDone();
      }
      return;
    }
    try {
      var utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.rate = lang === 'zh-CN' ? 0.95 : 1;
      utterance.onend = function () {
        if (onDone) {
          onDone();
        }
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      if (onDone) {
        onDone();
      }
    }
  }

  function speakCurrent() {
    var item = currentItem();
    if (!item) {
      return;
    }
    speakText(item.word, 'en-US', function () {
      if (item.chinese) {
        speakText(item.chinese, 'zh-CN');
      }
    });
  }

  function bindEvents() {
    byId('btn-prev-word').onclick = function () { moveWord(-1); };
    byId('btn-next-word').onclick = function () { moveWord(1); };
    byId('btn-prev-lesson').onclick = function () { moveLesson(-1); };
    byId('btn-next-lesson').onclick = function () { moveLesson(1); };
    byId('btn-known').onclick = function () { toggleKnownCurrent(); };
    byId('btn-toggle-chinese').onclick = function () { toggleChinese(); };
    byId('btn-speak').onclick = function () { speakCurrent(); };
    byId('btn-next-unknown').onclick = function () { nextUnknown(); };

    document.onkeydown = function (event) {
      event = event || window.event;
      var key = event.keyCode;
      if (key === 37) {
        moveWord(-1);
      } else if (key === 39) {
        moveWord(1);
      } else if (key === 38) {
        moveLesson(-1);
      } else if (key === 40) {
        moveLesson(1);
      } else if (key === 13 || key === 32) {
        speakCurrent();
      }
    };
  }

  function init() {
    loadViewState();
    bindEvents();
    render();
  }

  init();
})();

