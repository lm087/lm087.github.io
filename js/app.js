$(function () {
  'use strict';

  var DEFAULTS = ['Triangle', 'Quadrilateral', 'Pentagon', 'Hexagon', 'Heptagon', 'Octagon', 'Nonagon', 'Decagon'];
  var COLORS = ['#f44336', '#3f51b5', '#009688', '#ffc107', '#9c27b0', '#4caf50', '#ff5722', '#2196f3'];
  var MAX_ENTRIES = 140;
  var TAU = Math.PI * 2;
  var OVERSCAN = 0.08;
  var LIFT = 0.06;
  var HOLD_MS = 250;
  var HOLD_V = 0.018;
  var HOLD_RAMP = 350;
  var TAU_SPIN = 900;
  var TAU_COAST = 260;
  var V_MIN = 0.042, V_MAX = 0.063, V_CAP = 0.1;
  var STOP_V = 0.0002;
  var FLAP_K = 0.0009, FLAP_C = 0.02, FLAP_KICK = 0.006, FLAP_MAX = 0.5;

  var EMPTY_LABEL_MIN_R = 92;

  var $canvas = $('#wheel');
  var canvas = $canvas[0];
  var ctx = canvas.getContext('2d');
  var cache = document.createElement('canvas');
  var cctx = cache.getContext('2d');
  var cacheDirty = true;
  var $entries = $('#entries');
  var $spin = $('#btn-spin');

  var entries = [];
  var angle = 0;
  var spinning = false;
  var snackTimer = null;
  var pendingWinner = -1;
  var dpr = 1;
  var $wrap = $('.wheel-wrap');
  var $menu = $('#sector-menu');
  var sel = -1, editIndex = -1;
  var pops = {}, popObjs = {};
  var pointerAngle = -Math.PI / 2;
  var $pointer = $('#pointer');
  var $tip = $pointer.find('.pointer-tip');
  var $sr = $('#sr-status');
  var flap = 0, flapV = 0, flapRaf = null, flapLast = null, lastIdx = -1, returnFocus = null;
  var vel = 0, tau = TAU_SPIN, mode = 'idle', rafId = null, lastTs = null;

  function parseText(text) { return text.split(/\r?\n/).map(function (s) { return $.trim(s)}).filter(function (s) { return s.length })}

  function snack(msg) {
    var $s = $('#snackbar').text(msg).addClass('show');
    clearTimeout(snackTimer);
    snackTimer = setTimeout(function () { $s.removeClass('show')}, 2200);
  }

  function setEntries(list, updateTextarea) {
    resetMenu();
    entries = list;
    cacheDirty = true;
    if (updateTextarea) $entries.val(list.join('\n'));
    $('#count').text(entries.length);
    updateControls();
    draw();
    pointerA11y();
  }

  function updateControls() {
    $spin.prop('disabled', entries.length < 1);
    $entries.prop('disabled', spinning);
    $('#btn-shuffle, #btn-sort, #btn-clear, #btn-reset').prop('disabled', spinning);
  }

  function resize() {
    var size = $canvas.width();
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    cacheDirty = true;
    draw();
    layoutMenu();
  }

  function fitText(g, text, maxWidth) {
    if (g.measureText(text).width <= maxWidth) return text;
    var chars = Array.from(text);
    while (chars.length > 1) {
      chars.pop();
      var t = chars.join('') + '…';
      if (g.measureText(t).width <= maxWidth) return t;
    }
    return chars.join('') + '…';
  }

  function wheelRadius(w) { return w / (2 * (1 + 2 * OVERSCAN));}

  function metrics() {
    var w = canvas.width, n = entries.length, r = wheelRadius(w), seg = TAU / n;
    return { w: w, n: n, r: r, seg: seg, fontPx: Math.max(10 * dpr, Math.min(r / 9, r * seg * 0.55)), inner: r * 0.22 };
  }

  function paintSlice(g, m, i, lift) {
    var mid = (i + 0.5) * m.seg;
    var color = COLORS[i % COLORS.length];
    if (m.n > 1 && i === m.n - 1 && m.n % COLORS.length === 1) color = '#607d8b';

    g.save();
    if (lift > 0) {
      g.translate(Math.cos(mid) * lift, Math.sin(mid) * lift);
      g.shadowColor = 'rgba(0,0,0,.35)';
      g.shadowBlur = 10 * dpr;
    }
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, m.r, i * m.seg, (i + 1) * m.seg);
    g.closePath();
    g.fillStyle = color;
    g.fill();

    g.shadowColor = 'transparent';
    g.rotate(mid);
    g.font = m.fontPx + 'px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans TC", sans-serif';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    g.fillText(fitText(g, entries[i], m.r - m.inner - m.r * 0.08), m.r * 0.94, 0);
    g.restore();
  }

  function rebuildCache() {
    cache.width = canvas.width;
    cache.height = canvas.height;
    cacheDirty = false;
    var m = metrics();
    if (!m.n) return;
    cctx.translate(cache.width / 2, cache.height / 2);
    for (var i = 0; i < m.n; i++) paintSlice(cctx, m, i, 0);
  }

  function drawFocusRing(cx, cy, r) {
    var focused = false;
    try { focused = canvas.matches(':focus-visible');} catch (err) { }
    if (!focused) return;
    ctx.save();
    ctx.strokeStyle = '#3f51b5';
    ctx.lineWidth = 3 * dpr;
    ctx.setLineDash([8 * dpr, 6 * dpr]);
    ctx.beginPath(); ctx.arc(cx, cy, r * 1.1, 0, TAU); ctx.stroke();
    ctx.restore();
  }

  function draw() {
    var m = metrics(), cx = m.w / 2, cy = canvas.height / 2, r = m.r;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawFocusRing(cx, cy, r);

    if (m.n === 0) {
      ctx.fillStyle = '#e0e0e0';
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill();
      if (r / dpr >= EMPTY_LABEL_MIN_R) {
        ctx.fillStyle = '#757575';
        ctx.font = (r / 11) + 'px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('名單還是空的...', cx, cy + r * 0.55);
      }
      return;
    }

    if (cacheDirty) rebuildCache();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.drawImage(cache, -cx, -cy);
    for (var i = 0; i < m.n; i++) {
      var p = pops[i];
      if (!(p > 0)) continue;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, i * m.seg, (i + 1) * m.seg);
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 * dpr;
      ctx.fill(); ctx.stroke();
      ctx.restore();
      if (m.n === 1) {
        ctx.save();
        ctx.globalAlpha = p;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 4 * dpr;
        ctx.beginPath(); ctx.arc(0, 0, r - 4 * dpr, 0, TAU); ctx.stroke();
        ctx.restore();
        paintSlice(ctx, m, i, 0);
      } else {
        paintSlice(ctx, m, i, r * LIFT * p);
      }
    }
    ctx.restore();
  }

  function indexAtPointer(a) {
    var n = entries.length;
    var rel = ((pointerAngle - a) % TAU + TAU) % TAU;
    return Math.min(n - 1, Math.floor(rel / (TAU / n)));
  }

  function kick() { if (rafId === null) { lastTs = null; rafId = requestAnimationFrame(tick)}}

  function tick(ts) {
    rafId = null;
    var dt = lastTs === null ? 16 : Math.min(50, ts - lastTs);
    lastTs = ts;

    if (mode === 'hold') vel += (HOLD_V - vel) * (1 - Math.exp(-dt / HOLD_RAMP));
    else vel *= Math.exp(-dt / tau);
    angle += vel * dt;
    var n = entries.length, idx = indexAtPointer(angle);
    if (n > 1 && idx !== lastIdx) {
      flapV -= FLAP_KICK * Math.min(3, (lastIdx - idx + n) % n);
      startSettle();
    }
    lastIdx = idx;
    draw();

    if (mode !== 'hold' && vel < STOP_V) { finish(); return;}
    rafId = requestAnimationFrame(tick);
  }

  function stepFlap(dt) {
    flapV += (-FLAP_K * flap - FLAP_C * flapV) * dt;
    flap += flapV * dt;
    if (flap > FLAP_MAX) { flap = FLAP_MAX; if (flapV > 0) flapV = 0;}
    if (flap < -FLAP_MAX) { flap = -FLAP_MAX; if (flapV < 0) flapV = 0;}
    $tip.css('transform', 'rotate(' + flap + 'rad)');
  }
  function settle(ts) {
    flapRaf = null;
    var dt = flapLast === null ? 16 : Math.min(50, ts - flapLast);
    flapLast = ts;
    stepFlap(dt);
    if (Math.abs(flap) > 0.002 || Math.abs(flapV) > 0.00005) {
      flapRaf = requestAnimationFrame(settle);
    } else {
      flap = flapV = 0;
      $tip.css('transform', '');
    }
  }
  function startSettle() { if (flapRaf === null) { flapLast = null; flapRaf = requestAnimationFrame(settle)}}

  function finish() {
    angle = ((angle % TAU) + TAU) % TAU;
    vel = 0;
    mode = 'idle';
    spinning = false;
    updateControls();
    draw();
    pointerA11y();
    showWinner(indexAtPointer(angle));
  }

  function begin() {
    if (entries.length < 1) return false;
    closeMenu();
    if (!spinning) { spinning = true; vel = 0; updateControls(); lastIdx = indexAtPointer(angle);}
    return true;
  }

  function fling() {
    if (!begin()) return;
    var v = V_MIN + Math.random() * (V_MAX - V_MIN);
    vel = mode === 'idle' ? v : Math.min(V_CAP, vel + v * 0.7);
    tau = TAU_SPIN;
    mode = 'coast';
    kick();
  }

  function startHold() {
    if (!begin()) return;
    mode = 'hold';
    kick();
  }

  function endHold() {
    mode = 'coast';
    tau = TAU_COAST;
    kick();
  }

  $spin.on('pointerdown', function (e) {
    if (e.button > 0 || $spin.prop('disabled')) return;
    try { this.setPointerCapture(e.originalEvent.pointerId);} catch (err) { }
    var held = false;
    var timer = setTimeout(function () { held = true; startHold();}, HOLD_MS);
    $(document).on('pointerup.hold pointercancel.hold', function (ev) {
      $(document).off('.hold');
      clearTimeout(timer);
      if (held) endHold();
      else if (ev.type === 'pointerup') fling();
    });
  });
  $spin.on('click', function (e) { if (e.detail === 0) fling();});
  $spin.on('contextmenu', function (e) { e.preventDefault();});

  function placePointer() {
    $pointer.css('transform', 'rotate(' + (pointerAngle + Math.PI / 2) + 'rad)');
    pointerA11y();
  }
  function pointerA11y() {
    var deg = Math.round((((pointerAngle + Math.PI / 2) * 180 / Math.PI) % 360 + 360) % 360);
    $tip.attr({'aria-valuenow': deg % 360, 'aria-valuetext': entries.length ? '指向 ' + entries[indexAtPointer(angle)] : ''});
  }
  $tip.on('keydown', function (e) {
    var d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d || spinning) return;
    e.preventDefault();
    pointerAngle += d * (e.shiftKey ? 30 : 5) * Math.PI / 180;
    placePointer();
  });
  $pointer.on('pointerdown', '.pointer-tip', function (e) {
    if (spinning || e.button > 0) return;
    e.preventDefault();
    $pointer.addClass('dragging');
    $(document).on('pointermove.ptr', function (ev) {
      var r = $wrap[0].getBoundingClientRect();
      pointerAngle = Math.atan2(ev.clientY - (r.top + r.height / 2), ev.clientX - (r.left + r.width / 2));
      placePointer();
    }).on('pointerup.ptr pointercancel.ptr', function () {
      $(document).off('.ptr');
      $pointer.removeClass('dragging');
    });
  });

  function layoutMenu() {
    if (sel < 0 || !entries.length) return;
    var S = $wrap.width();
    var ring = S / 2 * (1 + LIFT) + 30;
    var step = 2 * Math.asin(Math.min(1, 26 / ring));
    var rect = $wrap[0].getBoundingClientRect();
    var vw = document.documentElement.clientWidth;
    var $b = $menu.children();
    var mid = angle + (sel + 0.5) * TAU / entries.length;

    function fits(base) {
      for (var k = 0; k < $b.length; k++) {
        var x = rect.left + S / 2 + Math.cos(base + (k - ($b.length - 1) / 2) * step) * ring;
        if (x - 22 < 6 || x + 22 > vw - 6) return false;
      }
      return true;
    }
    var base = mid;
    for (var d = 3; d <= 180 && !fits(base); d += 3) {
      var off = d * Math.PI / 180;
      base = fits(mid + off) ? mid + off : fits(mid - off) ? mid - off : mid;
      if (base !== mid) break;
    }
    $b.each(function (k) {
      var a = base + (k - ($b.length - 1) / 2) * step;
      $(this).css({ left: S / 2 + Math.cos(a) * ring, top: S / 2 + Math.sin(a) * ring });
    });
  }

  function animatePop(i, to) {
    var o = popObjs[i] || (popObjs[i] = { v: 0 });
    o.v = pops[i] || 0;
    $(o).stop(true).animate({ v: to }, {
      duration: 180,
      step: function () { pops[i] = o.v; draw();},
      complete: function () {
        if (to === 0) delete pops[i]; else pops[i] = to;
        draw();
      }
    });
  }

  function resetMenu() {
    $.each(popObjs, function (i, o) { $(o).stop(true);});
    pops = {};
    sel = -1;
    $menu.removeClass('show hide');
  }

  function openMenu(i) {
    if (sel >= 0) animatePop(sel, 0);
    sel = i;
    animatePop(i, 1);
    layoutMenu();
    $menu.removeClass('show hide');
    void $menu[0].offsetWidth;
    $menu.addClass('show');
  }

  function closeMenu() {
    if (sel < 0) return;
    animatePop(sel, 0);
    sel = -1;
    $menu.removeClass('show').addClass('hide');
  }

  $canvas.on('click', function (e) {
    if (spinning || !entries.length) return;
    var rect = canvas.getBoundingClientRect();
    var dx = e.clientX - rect.left - rect.width / 2;
    var dy = e.clientY - rect.top - rect.height / 2;
    var r = wheelRadius(rect.width);
    var seg = TAU / entries.length;
    var rel = ((Math.atan2(dy, dx) - angle) % TAU + TAU) % TAU;
    var i = Math.min(entries.length - 1, Math.floor(rel / seg));
    var reach = r * (1 + (entries.length > 1 ? LIFT * (pops[i] || 0) : 0));
    if (Math.sqrt(dx * dx + dy * dy) > reach) { closeMenu(); return;}
    if (i === sel) closeMenu(); else { openMenu(i); announce(describe(i));}
  });

  function announce(text) {
    $sr.text('');
    setTimeout(function () { $sr.text(text)}, 50);
  }
  function describe(i) { return '第 ' + (i + 1) + ' 個，共 ' + entries.length + ' 個：' + entries[i] + '。按 Enter 修改，Delete 刪除。';}
  function selectByKey(i) { openMenu(i); announce(describe(i));}

  $canvas.on('focus blur', draw);
  $canvas.on('keydown', function (e) {
    if (spinning || !entries.length || e.ctrlKey || e.metaKey) return;
    var n = entries.length, k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowUp') {
      e.preventDefault();
      var d = (k === 'ArrowRight' || k === 'ArrowDown') ? 1 : -1;
      selectByKey(sel < 0 ? indexAtPointer(angle) : (sel + d + n) % n);
    } else if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      if (sel < 0) selectByKey(indexAtPointer(angle)); else $('#btn-edit').trigger('click');
    } else if ((k === 'Delete' || k === 'Backspace') && sel >= 0) {
      e.preventDefault();
      $('#btn-delete').trigger('click');
    }
  });
  $(document).on('focusin', function (e) { if (sel >= 0 && !$(e.target).closest('#wheel, .bubble').length) closeMenu()});

  $(document).on('pointerdown', function (e) { if (sel >= 0 && !$(e.target).closest('#wheel, .bubble').length) closeMenu()});

  $('#btn-delete').on('click', function (e) {
    if (sel < 0) return;
    var a = entries.slice();
    var removed = a.splice(sel, 1)[0];
    setEntries(a, true);
    snack('已刪除「' + removed + '」');
    announce('已刪除 ' + removed);
    if (e.detail === 0) $canvas.trigger('focus');
  });
  $('#btn-edit').on('click', function () {
    if (sel < 0) return;
    editIndex = sel;
    closeMenu();
    returnFocus = $(document.activeElement).is('.bubble') ? canvas : document.activeElement;
    $('#edit-input').val(entries[editIndex]);
    $('#edit-scrim').hide().removeAttr('hidden').fadeIn(180);
    $('#edit-input').trigger('focus').trigger('select');
  });
  function restoreFocus() {
    if (returnFocus && document.contains(returnFocus) && !returnFocus.disabled) returnFocus.focus();
    returnFocus = null;
  }
  function closeEdit() {
    if (editIndex < 0) return;
    $('#edit-scrim').fadeOut(150);
    editIndex = -1;
    restoreFocus();
  }
  $('#edit-form').on('submit', function (e) {
    e.preventDefault();
    var name = $.trim($('#edit-input').val());
    if (!name) { snack('名稱不可為空'); return;}
    if (editIndex >= 0 && editIndex < entries.length) {
      var a = entries.slice();
      a[editIndex] = name;
      setEntries(a, true);
    }
    closeEdit();
  });
  $('#btn-edit-cancel').on('click', closeEdit);
  $('#edit-scrim').on('mousedown', function (e) { if (e.target === this) closeEdit()});

  function showWinner(i) {
    pendingWinner = i;
    returnFocus = document.activeElement;
    $('#winner').text(entries[i]);
    $('#dialog-scrim').hide().removeAttr('hidden').fadeIn(180);
    $('#btn-close').trigger('focus');
  }
  function closeDialog() {
    if (!$('#dialog-scrim').is(':visible')) return;
    $('#dialog-scrim').fadeOut(150);
    pendingWinner = -1;
    restoreFocus();
  }

  var inputTimer;
  $entries.on('input', function () {
    clearTimeout(inputTimer);
    inputTimer = setTimeout(function () {
      var list = parseText($entries.val());
      if (list.length > MAX_ENTRIES) {
        list = list.slice(0, MAX_ENTRIES);
        snack('最多 ' + MAX_ENTRIES + ' 個名稱，超過的不會參與');
      }
      setEntries(list, false);
    }, 150);
  });
  $entries.on('blur', function () { $entries.val(entries.join('\n'))});

  $(document).on('keydown', function (e) {
    if (e.key === 'Tab') {
      var $s = $('.scrim:visible');
      if ($s.length) {
        var f = $s.find('button, input').filter(':visible:not(:disabled)').get();
        var first = f[0], last = f[f.length - 1], cur = document.activeElement;
        if (!$.contains($s[0], cur) || (e.shiftKey && cur === first)) { e.preventDefault(); (e.shiftKey ? last : first).focus();}
        else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus();}
      }
    }
    if (e.key === 'Escape') { closeDialog(); closeEdit(); closeMenu();}
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('.scrim').is(':visible')) fling();
  });

  $('#btn-shuffle').on('click', function () {
    var a = entries.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    setEntries(a, true);
  });
  $('#btn-sort').on('click', function () { setEntries(entries.slice().sort(function (a, b) { return a.localeCompare(b, 'zh-Hant');}), true)});
  $('#btn-clear').on('click', function () {
    setEntries([], true);
    snack('已清空名單');
  });
  $('#btn-reset').on('click', function () { setEntries(DEFAULTS.slice(), true)});

  $('#btn-close').on('click', closeDialog);
  $('#btn-remove').on('click', function () {
    if (pendingWinner >= 0) {
      var a = entries.slice();
      var removed = a.splice(pendingWinner, 1)[0];
      setEntries(a, true);
      snack('已刪除「' + removed + '」');
    }
    closeDialog();
  });
  $('#dialog-scrim').on('mousedown', function (e) { if (e.target === this) closeDialog()});

  $(document).on('pointerdown', '.ripple', function (e) {
    var $el = $(this);
    if ($el.prop('disabled')) return;
    var rect = this.getBoundingClientRect();
    var size = Math.max(rect.width, rect.height) * 2;
    var $dot = $('<span class="ripple-dot"></span>').css({ width: size, height: size, left: e.clientX - rect.left - size / 2, top: e.clientY - rect.top - size / 2 }).appendTo($el);
    setTimeout(function () { $dot.remove()}, 600);
  });

  var resizeRaf = null;
  $(window).on('resize', function () {
    if (resizeRaf === null) resizeRaf = requestAnimationFrame(function () { resizeRaf = null; resize()});
  });

  entries = DEFAULTS.slice();
  $entries.val(entries.join('\n'));
  $('#count').text(entries.length);
  updateControls();
  placePointer();
  resize();
});