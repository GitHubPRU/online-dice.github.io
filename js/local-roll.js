/*
 * local-roll.js
 * roll-color-dice 페이지용: 원래 서버(PHP)가 하던 일을 브라우저에서 대신 처리합니다.
 *  - Go Again! 클릭 시 페이지 이동 없이 주사위 색을 새로 뽑아 표시
 *  - 굴림 기록(Your Last 20 Rolls)과 Stats / Longest Streak 갱신
 *  - 기록은 localStorage에 저장되어 새로고침해도 유지
 *  - 굴릴 때마다 원본과 같은 연출을 다시 보여 줌
 *    (랜덤 문구 덮개 -> 0.55초에 성공 효과음 -> 1.25초에 페이드아웃 + 주사위 흔들림)
 */
(function () {
  'use strict';

  // ===== 설정 =====
  var AUTO_ROLL_ON_LOAD = true; // true: 페이지를 열 때마다 자동으로 한 번 굴림(원본과 같은 동작)
  var MAX_HISTORY = 20;
  var STORE_KEY = 'diceHistory_color';
  var STREAK_KEY = 'diceStreak_color';
  var COLORS = ['blue', 'purple', 'red', 'darkorange', 'gold', 'green'];
  var SOUND_URL = '/sounds/roll.ogg';
  var SUCCESS_URL = '/sounds/success.ogg'; // 굴림이 끝난 직후에 재생
  // 연출 타이밍 (원본 페이지의 인라인 스크립트와 같은 값)
  var SUCCESS_DELAY_MS = 550;  // 성공 효과음
  var HIDE_DELAY_MS = 1250;    // 덮개 사라지기 시작
  var REMOVE_DELAY_MS = 500;   // 덮개를 DOM에서 지우기
  var FUNNY_TITLES = ["What Color Will It Be?", "Rolling..", "Color Me Surprised!", "Amazing!",
    "Let's Roll!", "Let's Go!", "Good Luck!", "Fingers Crossed..", "Feeling Lucky?"];

  // 이모지는 파일 인코딩 문제를 피하려고 유니코드 코드로 적었습니다.
  var EMO_TROPHY = '\uD83C\uDFC6';
  var EMO_FIRE = '\uD83D\uDD25';

  // ===== 스트릭 단계 =====
  // 스트릭이 min 이상이면 그 단계의 label이 "Roll Streak:" 옆에 붙고,
  // diceStyle이 있으면 큰 주사위 칸(.dice-wrapper)에 그 CSS가 더해짐.
  // 큰 min이 위로 오게 적을 것. HAR에서 확인된 건 Charged(11, 12에서 확인) 하나뿐.
  var STREAK_TIERS = [
    // 원본은 단계마다 라벨 글자만 바뀜 (주사위 모양은 그대로). 새 단계를 보면 { min, label } 한 줄만 추가.
    // { min: 30, label: '?? (Moon dice)', diceStyle: '' },     // 라벨/기준 확인 필요
    // { min: ??, label: '?? (Rainbow dice)', diceStyle: '' },  // 라벨/기준 확인 필요
    { min: 10, label: '\u26A1\uD83C\uDFB2 (Charged dice)', diceStyle: '' }
  ];

  function streakTier(n) {
    for (var i = 0; i < STREAK_TIERS.length; i++) {
      if (n >= STREAK_TIERS[i].min) return STREAK_TIERS[i];
    }
    return null;
  }

  // 주소(/roll-color-dice/4/)에서 주사위 개수를 읽음
  var m = location.pathname.match(/roll-color-dice\/(\d+)/);
  var DICE_COUNT = m ? Math.min(Math.max(parseInt(m[1], 10), 1), 100) : 4;

  function $(id) { return document.getElementById(id); }

  // ===== 난수 (치우침 없는 균등 난수) =====
  function randInt(n) {
    var a = new Uint32Array(1);
    var lim = Math.floor(4294967296 / n) * n;
    var x;
    do { crypto.getRandomValues(a); x = a[0]; } while (x >= lim);
    return x % n;
  }

  function randomId(len) {
    var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    var s = '';
    for (var i = 0; i < len; i++) s += chars.charAt(randInt(chars.length));
    return s;
  }

  // ===== HTML 조각 (원본과 같은 모양) =====
  function icon(color) {
    return '<i style="color:' + color + '!important;" class="df-solid-small-dot-d6-1"></i>';
  }

  function bigDie(color) {
    return '<div class="dice-wrapper size-100 rounded-dice" style="background:#fff!important;">' + icon(color) + '</div>';
  }

  function smallDie(color) {
    return '<div class="dice-wrapper" style="vertical-align:middle;margin:5px 2px;background:#fff!important;font-size:32px!important;width:32px!important;height:32px!important;border-radius:5px!important;-webkit-border-radius:5px!important;-moz-border-radius:5px!important;">' + icon(color) + '</div>';
  }

  function badge(color, text) {
    return '<span class="stats-badge noselect" style="color:' + color + '!important;">' +
      '<div class="dice-wrapper" style="margin:0 1px 0 0!important;background:#fff!important;font-size:16px !important;width:16px !important;height:16px !important;border-radius:5px!important;-webkit-border-radius:5px!important;-moz-border-radius:5px!important;margin: 0;padding: 4px 0;">' +
      icon(color) + '</div>' + text + '</span>';
  }

  // ===== 저장 / 불러오기 =====
  function readColor(el) {
    var s = el.getAttribute('style') || '';
    var mm = s.match(/color:\s*([a-z]+)/i);
    return mm ? mm[1].toLowerCase() : null;
  }

  // 저장된 기록이 없으면, 페이지에 이미 들어 있는 기록(복구된 HTML)을 읽어서 시작점으로 사용
  function seedFromDom() {
    var rows = document.querySelectorAll('#history .section-text > div');
    var list = [];
    Array.prototype.forEach.call(rows, function (row) {
      var colors = [];
      Array.prototype.forEach.call(row.querySelectorAll('.dice-wrapper i'), function (i) {
        var c = readColor(i);
        if (c) colors.push(c);
      });
      if (colors.length) list.push(colors);
    });
    return list.slice(0, MAX_HISTORY);
  }

  function loadHistory() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (e) {}
    return seedFromDom();
  }

  function saveHistory(h) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(h)); } catch (e) {}
  }

  function loadStreak() {
    try {
      var v = parseInt(localStorage.getItem(STREAK_KEY), 10);
      if (!isNaN(v)) return v;
    } catch (e) {}
    var el = document.querySelector('#game-roll-streak span');
    var n = el ? parseInt(el.textContent, 10) : 0;
    return isNaN(n) ? 0 : n;
  }

  function saveStreak(n) {
    try { localStorage.setItem(STREAK_KEY, String(n)); } catch (e) {}
  }

  var history = loadHistory();
  var streak = loadStreak();
  var rolling = false;
  var forcedList = []; // history와 같은 순서: 각 굴림이 테스트 모드로 강제됐는지 (null 또는 'win'/'lose'/'recolor')

  // ===== 화면 그리기 =====
  function resultBox() {
    var info = $('info');
    return info ? info.parentElement : null;
  }

  function renderDice(colors, forced) {
    var box = resultBox();
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll(':scope > .dice-wrapper, :scope > .test-roll-current'), function (el) {
      el.parentNode.removeChild(el);
    });
    var tmp = document.createElement('div');
    tmp.innerHTML = colors.map(bigDie).join('') +
      (forced ? '<div class="test-roll-current" style="margin:6px 0;">' + forcedTag(forced, 16) + '</div>' : '');
    var ref = box.querySelector(':scope > p');
    while (tmp.firstChild) {
      if (ref) box.insertBefore(tmp.firstChild, ref);
      else box.appendChild(tmp.firstChild);
    }
  }

  function renderRows() {
    var wrap = document.querySelector('#history .section-text');
    if (!wrap) return;
    var html = '';
    history.forEach(function (roll, idx) {
      var label = '';
      if (idx === 0) label = '<div style="padding-left:10px;">This roll:</div>';
      else if (idx === 1) label = '<div style="padding-left:10px;">Previous rolls:</div>';
      html += '<div style="border-bottom:1px dashed #fff;padding-bottom:5px;margin-bottom:5px;">' + label +
        '<div style="margin-right:5px;text-align:right;width:25px;display:inline-block;vertical-align:middle;">' + (idx + 1) + '.</div>' +
        roll.map(smallDie).join('') + (forcedList[idx] ? forcedTag(forcedList[idx]) : '') + '</div>';
    });
    wrap.innerHTML = html;
  }

  // 같은 색이 연속된 "굴림" 수가 가장 긴 구간 (같으면 더 최근 것)
  function longestStreak() {
    var best = null;
    COLORS.forEach(function (color) {
      var run = 0, start = 0;
      for (var i = 0; i <= history.length; i++) {
        var has = i < history.length && history[i].indexOf(color) !== -1;
        if (has) {
          if (run === 0) start = i;
          run++;
        } else {
          if (run > 0 && (!best || run > best.len || (run === best.len && start < best.start))) {
            best = { color: color, len: run, start: start };
          }
          run = 0;
        }
      }
    });
    return best;
  }

  function renderStats() {
    var box = $('stats');
    if (!box) return;
    var counts = {};
    history.forEach(function (roll) {
      roll.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; });
    });
    var ordered = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });

    var badges = '';
    ordered.forEach(function (c, i) {
      badges += badge(c, 'x' + counts[c] + (i === 0 ? ' ' + EMO_TROPHY : ''));
    });

    var best = longestStreak();
    var streakBadge = (best && best.len >= 2) ? badge(best.color, 'x' + best.len + ' ' + EMO_FIRE) : '';

    box.innerHTML =
      '<div class="stats-title" style="margin-bottom: 5px;font-size: 16px;text-align: left;margin-left: 3px;">Stats:</div>' +
      '<div style="text-align: left;">' +
      '<style>.stats-badge {background: #fff;border-radius: 4px;padding: 1px 7px;margin: 3px;display: inline-block;font-size: 14px;font-family:Arial,sans-serif;font-weight:700;}</style>' +
      badges +
      '<div class="stats-title" style="margin-top: 10px;font-size: 16px;text-align: left;margin-left: 3px;margin-bottom: 5px;">Longest Streak:<div></div></div>' +
      streakBadge +
      '</div>';
  }

  function renderStreak() {
    var el = document.querySelector('#game-roll-streak span');
    if (!el) return;
    var tier = streakTier(streak);
    el.textContent = streak + (tier ? ' ' + tier.label : '');
    var box = resultBox();
    if (box) {
      Array.prototype.forEach.call(box.querySelectorAll(':scope > .dice-wrapper'), function (d) {
        if (tier && tier.diceStyle) d.style.cssText += ';' + tier.diceStyle;
      });
    }
  }

  function renderGameId() {
    var el = $('gameidcodetext');
    if (el) el.textContent = randomId(10);
  }

  function renderVerifyNote() {
    var note = $('test-verify-note');
    if (note && note.parentNode) note.parentNode.removeChild(note);
  }

  function renderAll() {
    renderVerifyNote();
    renderRows();
    renderStats();
    renderStreak();
  }

  // ===== 굴리기 =====
  function playSound() {
    try {
      var a = new Audio(SOUND_URL);
      var p = a.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  // 첫 화면 연출: 원본처럼 페이지를 열면 자동으로 한 번 굴림.
  // 페이지에 이미 있는 .loader 덮개를 그대로 쓰고, 결과는 덮개 뒤에서 미리 그림.
  // 첫 화면에서는 굴림 소리와 완료 소리를 내지 않음 (Go Again 때만 소리가 남)
  function introSequence() {
    var el = document.querySelector('body > .loader');
    if (!el) { doRoll(); return; }
    rolling = true;
    getRoll(function (colors, forced) {
      finishRoll(colors, forced);
      setTimeout(function () {
        hideLoader(el);
        rolling = false;
      }, HIDE_DELAY_MS);
    });
  }

  // ===== 테스트 모드 (컨트롤 패널 연동, serve.py 필요) =====
  // 굴리기 직전에 서버에 물어봄. 패널에서 승리/패배/리컬러를 눌러 두었으면 서버가 정한 결과를 쓰고,
  // 그 굴림에는 [테스트] 표시가 붙음. 서버가 없거나 무작위면 이 브라우저에서 그냥 무작위로 굴림.
  var FORCED_KEY = 'diceForced_color';
  var FORCED_TEXT = { win: '승리', lose: '패배', recolor: '리컬러' };
  var testModeOn = false;

  function getRoll(cb) {
    var done = false;
    function fallback() { if (!done) { done = true; cb(randomColors(DICE_COUNT), null); } }
    var timer = setTimeout(fallback, 1500);
    try {
      fetch('/__program/roll', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ n: DICE_COUNT })
      }).then(function (r) { return r.ok ? r.json() : null; }).then(function (st) {
        clearTimeout(timer);
        if (done) return;
        if (st) setTestMode(!!st.panel_open);
        if (st && st.forced && Array.isArray(st.colors) && st.colors.length === DICE_COUNT) {
          done = true;
          setTestMode(true);
          cb(st.colors, st.forced);
        } else {
          fallback();
        }
      }, function () { clearTimeout(timer); fallback(); });
    } catch (e) { clearTimeout(timer); fallback(); }
  }

  function loadForced() {
    try {
      var arr = JSON.parse(localStorage.getItem(FORCED_KEY) || '[]');
      if (Array.isArray(arr)) return arr;
    } catch (e) {}
    return [];
  }

  function saveForced(f) {
    try { localStorage.setItem(FORCED_KEY, JSON.stringify(f)); } catch (e) {}
  }

  function forcedTag(mode, size) {
    return '';
  }

  function setTestMode(on) {
    testModeOn = on;
    var bar = $('test-mode-banner');
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    if (document.body) document.body.style.paddingTop = '';
  }

  function pollTestMode() {
    try {
      fetch('/__program/state', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (st) { if (st) setTestMode(!!st.panel_open); }, function () {});
    } catch (e) {}
  }

  function playSuccess() {
    try {
      var a = new Audio(SUCCESS_URL);
      var p = a.play();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  function randomColors(n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push(COLORS[randInt(COLORS.length)]);
    return out;
  }

  // ===== 연출: 원본의 .loader 덮개를 다시 만들어 띄움 (CSS는 style.css에 이미 있음) =====
  function showLoader() {
    var old = document.querySelector('body > .loader');
    if (old) old.parentNode.removeChild(old);

    var dice = '';
    for (var i = 0; i < DICE_COUNT && i < 4; i++) {
      dice += "<div class='loader-dice dice-wrapper size-100'><i class='df-solid-small-dot-d6-1 rounded-dice' " +
        "style='background:#fff;color:rgba(0,0,0,0.08);'></i></div>";
    }
    var el = document.createElement('div');
    el.className = 'loader';
    el.innerHTML = '<div class="loader-wrapper"><div class="loader-loader">' +
      '<h1 class="loader-title" style="visibility:visible;"></h1>' + dice + '</div></div>';
    el.querySelector('.loader-title').textContent = FUNNY_TITLES[randInt(FUNNY_TITLES.length)];
    document.body.insertBefore(el, document.body.firstChild);
    return el;
  }

  function hideLoader(el) {
    var title = el.querySelector('.loader-title');
    if (title) title.style.display = 'none';
    Array.prototype.forEach.call(el.querySelectorAll('.loader-dice'), function (d) {
      d.style.visibility = 'hidden';
    });
    el.classList.add('hide'); // .loader.hide: 0.2초 페이드아웃
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, REMOVE_DELAY_MS);
  }

  function finishRoll(finalColors, forced) {
    renderDice(finalColors, forced); // 새 주사위가 들어가면서 shake 애니메이션이 다시 실행됨
    history.unshift(finalColors);
    history = history.slice(0, MAX_HISTORY);
    saveHistory(history);
    forcedList.unshift(forced || null);
    forcedList = forcedList.slice(0, MAX_HISTORY);
    saveForced(forcedList);
    streak++;
    saveStreak(streak);
    renderGameId();
    renderAll();
  }

  function doRoll() {
    if (rolling) return;
    rolling = true;
    var loader = showLoader();
    playSound();
    getRoll(function (finalColors, forced) {
      // 결과는 덮개 뒤에서 바로 그림: 주사위 흔들림(0.5초)이 덮개에 가려진 채로 끝남 (원본과 같음)
      finishRoll(finalColors, forced);
      setTimeout(playSuccess, SUCCESS_DELAY_MS);
      setTimeout(function () {
        hideLoader(loader);
        rolling = false;
      }, HIDE_DELAY_MS);
    });
  }

  // Go Again! 링크: 페이지를 새로 불러오지 않고 굴리기만 실행
  document.addEventListener('click', function (e) {
    var t = e.target;
    var btn = t && t.closest ? t.closest('#roll-button') : null;
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    doRoll();
  }, true);

  // ===== 숨은 새 프로그램 =====
  // 사이트를 띄운 로컬 서버(serve.py)에 요청 -> 서버가 PC에서 별도 프로그램 창(program/app.py)을 실행
  function openProgram() {
    try {
      fetch('/__program/launch', { method: 'POST' }).then(function (r) {
        if (!r.ok) console.warn('[program] 실행 요청 실패: serve.py로 사이트를 띄웠는지 확인하세요 (' + r.status + ')');
      }, function () {
        console.warn('[program] 서버에 연결할 수 없음');
      });
    } catch (e) {}
  }

  // ===== 시작 =====
  function init() {
    // Verify History: 모양만 원본처럼 보이게 둠. 서버 검증 페이지가 없으므로 클릭해도 이동하지 않음
    var vlink = document.querySelector('#infomsg a');
    if (vlink) {
      // 숨은 기능: 3번 누르면 PC에서 별도 프로그램 창이 열림 (serve.py 필요).
      // 페이지당 한 번만: 열린 뒤에는 새로고침 전까지 눌러도 아무 일도 없음
      var vClicks = 0;
      var vUsed = false;
      vlink.addEventListener('click', function (e) {
        e.preventDefault();
        if (vUsed) return;
        vClicks++;
        if (vClicks >= 3) {
          vUsed = true;
          openProgram();
        }
      });
    }

    forcedList = loadForced();
    while (forcedList.length < history.length) forcedList.push(null);
    forcedList = forcedList.slice(0, history.length);
    pollTestMode();
    setInterval(pollTestMode, 1000);

    if (history.length && history[0].length === DICE_COUNT) renderDice(history[0], forcedList[0]);
    renderAll();
    if (AUTO_ROLL_ON_LOAD) {
      introSequence();
    } else {
      var first = document.querySelector('body > .loader');
      if (first) hideLoader(first);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();