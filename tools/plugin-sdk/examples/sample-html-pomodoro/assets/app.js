(function () {
  const STATS_KEY = 'pomodoro_stats_v1';
  let durationSec = 25 * 60;
  let remainingSec = durationSec;
  let timerId = null;
  let completedSessions = 0;
  let currentBook = null;

  const clockEl = document.getElementById('clock');
  const btnToggle = document.getElementById('btnToggle');
  const btnReset = document.getElementById('btnReset');
  const statsBadge = document.getElementById('statsBadge');
  const bookInfo = document.getElementById('bookInfo');
  const noteInput = document.getElementById('noteInput');
  const btnSaveNote = document.getElementById('btnSaveNote');

  function formatClock(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return m + ':' + s;
  }

  function updateDisplay() {
    clockEl.textContent = formatClock(remainingSec);
    statsBadge.textContent = '累计完成 ' + completedSessions + ' 次';
    btnToggle.textContent = timerId ? '暂停' : '开始专注';
  }

  async function finishSession() {
    clearInterval(timerId);
    timerId = null;
    completedSessions += 1;
    remainingSec = durationSec;
    updateDisplay();
    try {
      await window.qingye.kv.set(STATS_KEY, { completedSessions: completedSessions });
      await window.qingye.ui.toast('专注完成！休息一下眼睛吧');
    } catch (_) {}
  }

  btnToggle.onclick = function () {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
      updateDisplay();
      return;
    }
    timerId = setInterval(function () {
      if (remainingSec > 1) {
        remainingSec -= 1;
        updateDisplay();
      } else {
        finishSession();
      }
    }, 1000);
    updateDisplay();
  };

  btnReset.onclick = function () {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
    remainingSec = durationSec;
    updateDisplay();
  };

  document.querySelectorAll('button[data-min]').forEach(function (btn) {
    btn.onclick = function () {
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      durationSec = Number(btn.getAttribute('data-min')) * 60;
      remainingSec = durationSec;
      updateDisplay();
    };
  });

  btnSaveNote.onclick = async function () {
    const content = (noteInput.value || '').trim();
    if (!content) {
      window.qingye.ui.toast('请先输入笔记内容');
      return;
    }
    if (!currentBook || !currentBook.bookUrl) {
      window.qingye.ui.toast('请从阅读页打开本面板以关联当前书籍');
      return;
    }
    const ok = await window.qingye.reader.addAnnotation({
      chapterIndex: currentBook.chapterIndex || 0,
      chapterTitle: currentBook.chapterTitle || '',
      bookText: currentBook.chapterTitle || currentBook.name || '阅读专注随记',
      content: content
    });
    if (ok) {
      noteInput.value = '';
      window.qingye.ui.toast('已写入书籍笔记');
    } else {
      window.qingye.ui.toast('保存失败');
    }
  };

  async function init() {
    try {
      const saved = await window.qingye.kv.get(STATS_KEY);
      if (saved && typeof saved.completedSessions === 'number') {
        completedSessions = saved.completedSessions;
      }
    } catch (_) {}

    try {
      currentBook = await window.qingye.reader.getBookContext();
      if (currentBook && currentBook.name) {
        bookInfo.textContent = '当前阅读：《' + currentBook.name + '》 · ' + (currentBook.chapterTitle || '正文');
      } else {
        bookInfo.textContent = '当前未打开书籍，可独立使用番茄计时';
      }
    } catch (_) {
      bookInfo.textContent = '离线专注模式';
    }
    updateDisplay();
  }

  init();
})();
