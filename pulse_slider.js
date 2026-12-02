/* Pulse · слайдер — плагін Lampa. Дані: TMDB trending + Trakt trending, бал за формулою ephix.net (TMDB 38% / Trakt 42%, нормовано). */
(function () {
    'use strict';
    if (window.pulse_slider_loaded) return;
    window.pulse_slider_loaded = true;
    /* ================= СПІЛЬНЕ ЯДРО: Pulse Score (TMDB + Trakt) ================= */
    var TRAKT_ID  = 'UB3ziSwpcwVwj7S-zROdc5RI-cceccEZVhu_h4sMIhs';
    // Cloudflare Worker (запасний шлях для Trakt, якщо браузер блокує напряму). Можна змінити в консолі: Lampa.Storage.set('uafix_proxy', '...?url={url}')
    var WORKER    = 'https://uaflix.romero053.workers.dev/?url={url}';
    var CACHE_TTL = 30 * 60 * 1000;
    var TOP_N     = 100;
    var W_TMDB    = 0.38;   // ваги з ephix.net
    var W_TRAKT   = 0.42;
    var FALLBACK_KEY = '4ef0d7355d9ffb5151e987764708ce96';

    var GENRES = {
        28: 'Бойовик', 12: 'Пригоди', 16: 'Мультфільм', 35: 'Комедія', 80: 'Кримінал', 99: 'Документальний',
        18: 'Драма', 10751: 'Сімейний', 14: 'Фентезі', 36: 'Історія', 27: 'Жахи', 10402: 'Музика',
        9648: 'Детектив', 10749: 'Мелодрама', 878: 'Фантастика', 10770: 'ТВ-фільм', 53: 'Трилер',
        10752: 'Військовий', 37: 'Вестерн', 10759: 'Бойовик і пригоди', 10762: 'Дитячий', 10763: 'Новини',
        10764: 'Реаліті', 10765: 'Фантастика і фентезі', 10766: 'Мильна опера', 10767: 'Ток-шоу', 10768: 'Війна і політика'
    };

    function tmdbKey() {
        try { if (Lampa.TMDB && Lampa.TMDB.key) return Lampa.TMDB.key() || FALLBACK_KEY; } catch (e) {}
        return FALLBACK_KEY;
    }

    function tmdbGet(path, ok, err, lang) {
        var sep = path.indexOf('?') >= 0 ? '&' : '?';
        var full = path + sep + 'api_key=' + tmdbKey() + '&language=' + (lang || 'uk');
        var url = (Lampa.TMDB && Lampa.TMDB.api) ? Lampa.TMDB.api(full) : 'https://api.themoviedb.org/3/' + full;
        var net = new Lampa.Reguest();
        net.timeout(12000);
        net.silent(url, ok, function () { err && err(); });
    }

    function tmdbImg(path, size) {
        if (!path) return '';
        if (Lampa.TMDB && Lampa.TMDB.image) return Lampa.TMDB.image('t/p/' + size + path);
        return 'https://image.tmdb.org/t/p/' + size + path;
    }

    function proxied(url) {
        var custom = '';
        try { custom = Lampa.Storage.get('uafix_proxy', '') || ''; } catch (e) {}
        custom = custom || WORKER;
        return custom.indexOf('{url}') >= 0 ? custom.replace('{url}', encodeURIComponent(url)) : custom + encodeURIComponent(url);
    }

    function getJson(url, headers, ok, err) {
        var done = false;
        var t = setTimeout(function () { fin(false, 'timeout'); }, 10000);
        function fin(good, v) { if (done) return; done = true; clearTimeout(t); good ? ok(v) : err(v); }
        fetch(url, { headers: headers }).then(function (r) {
            if (!r.ok) throw new Error('http ' + r.status);
            return r.json();
        }).then(function (j) { fin(true, j); }).catch(function (e) { fin(false, String(e)); });
    }

    function traktGet(path, ok, err) {
        var url = 'https://api.trakt.tv/' + path;
        var h = { 'Content-Type': 'application/json', 'trakt-api-version': '2', 'trakt-api-key': TRAKT_ID };
        getJson(url, h, ok, function (e1) {
            console.log('[pulse] trakt direct failed:', e1);
            getJson(proxied(url), h, ok, function (e2) {
                console.log('[pulse] trakt via worker failed:', e2);
                err(e2);
            });
        });
    }

    function yearOf(r) {
        var y = parseInt(((r.release_date || r.first_air_date || '') + '').slice(0, 4), 10);
        return y || 0;
    }

    function isUpcoming(r) {
        var ds = r.release_date || r.first_air_date || '';
        var t = Date.parse(ds + 'T00:00:00Z');
        return !isNaN(t) && t > Date.now();
    }

    function toItem(r, type, tmdbScore, traktScore, pulse, rank) {
        return {
            id: r.id,
            type: type,
            rank: rank,
            title: r.title || r.name || '',
            year: yearOf(r),
            poster: tmdbImg(r.poster_path, 'w342'),
            backdrop: tmdbImg(r.backdrop_path, 'w1280'),
            overview: r.overview || '',
            rating: r.vote_average || 0,
            genres: (r.genre_ids || []).map(function (g) { return GENRES[g]; }).filter(Boolean).slice(0, 3),
            pulse: pulse,
            s_tmdb: tmdbScore,
            s_trakt: traktScore,
            card: {
                id: r.id, title: r.title, name: r.name, original_title: r.original_title, original_name: r.original_name,
                overview: r.overview, poster_path: r.poster_path, backdrop_path: r.backdrop_path,
                vote_average: r.vote_average, release_date: r.release_date, first_air_date: r.first_air_date,
                genre_ids: r.genre_ids, media_type: type, method: type, source: 'tmdb'
            }
        };
    }

    // done(items, traktOk)
    function loadPulse(done) {
        var cached = null;
        try { cached = Lampa.Storage.get('pulse_cache', ''); } catch (e) {}
        if (cached && cached.time && cached.items && cached.items.length && Date.now() - cached.time < CACHE_TTL) {
            return done(cached.items, !!cached.trakt);
        }

        var pages = [1, 2, 3, 4, 5, 6, 7, 8], tm = [], left = pages.length;
        pages.forEach(function (p) {
            tmdbGet('trending/all/day?page=' + p, function (r) { tm[p] = (r && r.results) || []; next(); },
                function () { tm[p] = []; next(); });
        });

        function next() {
            if (--left) return;
            var seen = {}, list = [];
            tm.forEach(function (arr) {
                (arr || []).forEach(function (r) {
                    if (r.media_type !== 'movie' && r.media_type !== 'tv') return;
                    var k = r.media_type + '_' + r.id;
                    if (seen[k]) return;
                    seen[k] = 1; list.push(r);
                });
            });
            list = list.slice(0, 150);
            if (!list.length) {
                if (cached && cached.items && cached.items.length) return done(cached.items, !!cached.trakt);
                return done([], false);
            }
            traktStep(list);
        }

        function traktStep(list) {
            var map = {}, max = { movie: 1, tv: 1 }, ok = 0, n = 2;
            function fin() { if (--n) return; build(list, map, max, ok > 0); }
            function eat(arr, key, type) {
                (arr || []).forEach(function (x) {
                    var tid = x[key] && x[key].ids && x[key].ids.tmdb;
                    if (!tid) return;
                    map[type + '_' + tid] = x.watchers || 0;
                    if ((x.watchers || 0) > max[type]) max[type] = x.watchers;
                });
            }
            traktGet('movies/trending?limit=100', function (a) { ok++; eat(a, 'movie', 'movie'); fin(); }, fin);
            traktGet('shows/trending?limit=100', function (a) { ok++; eat(a, 'show', 'tv'); fin(); }, fin);
        }

        function build(list, map, max, traktOk) {
            var total = list.length;
            var scored = list.map(function (r, idx) {
                var tmdbScore = 1 - idx / total;
                var w = map[r.media_type + '_' + r.id] || 0;
                var traktScore = Math.min(w / max[r.media_type], 1);
                var pulse = tmdbScore * W_TMDB, act = W_TMDB;
                if (traktOk) { pulse += traktScore * W_TRAKT; act += W_TRAKT; }
                pulse = pulse / act;
                return { r: r, ts: tmdbScore, tr: traktScore, p: pulse };
            }).filter(function (x) { return x.r.poster_path && !isUpcoming(x.r); });
            scored.sort(function (a, b) { return b.p - a.p; });
            var items = scored.slice(0, TOP_N).map(function (x, i) {
                return toItem(x.r, x.r.media_type, Math.round(x.ts * 100), Math.round(x.tr * 100), Math.round(x.p * 1000) / 10, i + 1);
            });
            console.log('[pulse] built', items.length, 'items; trakt:', traktOk);
            try { Lampa.Storage.set('pulse_cache', { time: Date.now(), trakt: traktOk, items: items }); } catch (e) {}
            done(items, traktOk);
        }
    }

    function findTrailer(it, cb) {
        function pick(r) {
            var v = ((r && r.results) || []).filter(function (x) { return x.site === 'YouTube'; });
            var t = v.filter(function (x) { return x.type === 'Trailer'; })[0] || v[0];
            return t ? t.key : '';
        }
        tmdbGet(it.type + '/' + it.id + '/videos', function (r) {
            var k = pick(r);
            if (k) return cb(k);
            tmdbGet(it.type + '/' + it.id + '/videos', function (r2) { cb(pick(r2)); }, function () { cb(''); }, 'en-US');
        }, function () { cb(''); });
    }

    function openCard(it) {
        Lampa.Activity.push({ url: '', component: 'full', id: it.id, method: it.type, card: it.card, source: 'tmdb' });
    }

    function playTrailerOverlay(key, onClose, cls) {
        $('.' + cls + '__trailer').remove();
        var box = $('<div class="' + cls + '__trailer"><iframe allowfullscreen referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" frameborder="0"></iframe><a class="' + cls + '__trailer-yt" target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=' + key + '">Відкрити на YouTube &#8599;</a><div class="' + cls + '__trailer-close">&#10005;</div></div>');
        var org = '';
        try { org = '&origin=' + encodeURIComponent(location.origin) + '&widget_referrer=' + encodeURIComponent(location.origin); } catch (e) {}
        box.find('iframe').attr('src', 'https://www.youtube.com/embed/' + key + '?autoplay=1&rel=0&playsinline=1&hl=uk&enablejsapi=1' + org);
        $('body').append(box);
        function close() { box.remove(); onClose(); }
        box.find('.' + cls + '__trailer-close').on('click', close);
        Lampa.Controller.add(cls + '_trailer', {
            toggle: function () { Lampa.Controller.collectionSet(box); },
            left: function () {}, right: function () {}, up: function () {}, down: function () {},
            enter: function () {}, back: close
        });
        Lampa.Controller.toggle(cls + '_trailer');
    }

    function trailerCss(cls) {
        return [
            '.' + cls + '__trailer{position:fixed;left:0;top:0;width:100%;height:100%;z-index:99999;background:#000}',
            '.' + cls + '__trailer iframe{width:100%;height:100%;border:0}',
            '.' + cls + '__trailer-yt{position:absolute;left:1em;top:1em;padding:.6em 1.1em;background:rgba(0,0,0,.7);color:#fff;border-radius:.4em;font-family:Arial,sans-serif;font-size:1.1em;text-decoration:none}',
            '.' + cls + '__trailer-close{position:absolute;right:1em;top:1em;width:2.2em;height:2.2em;line-height:2.2em;text-align:center;background:rgba(0,0,0,.6);color:#fff;border-radius:50%;cursor:pointer;font-family:Arial,sans-serif;font-size:1.4em}'
        ].join('\n');
    }

    function favHas(card) { try { return !!Lampa.Favorite.check(card).book; } catch (e) { return false; } }
    function favToggle(card) {
        try {
            if (favHas(card)) Lampa.Favorite.remove('book', card); else Lampa.Favorite.add('book', card);
        } catch (e) { Lampa.Noty.show('Колекція недоступна'); }
    }

    function addMenu(action, title, svgInner, component) {
        if ($('.menu .menu__item[data-action="' + action + '"]').length) return;
        var item = $(
            '<li class="menu__item selector" data-action="' + action + '">' +
                '<div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' + svgInner + '</svg></div>' +
                '<div class="menu__text">' + title + '</div>' +
            '</li>'
        );
        item.on('hover:enter', function () {
            Lampa.Activity.push({ url: '', title: title, component: component, page: 1 });
        });
        $('.menu .menu__list').eq(0).append(item);
    }
    /* ================= /ЯДРО ================= */
    /* ================= ВАРІАНТ 1: ВЕЛИКИЙ СЛАЙДЕР ================= */
    var SLIDES = 20, AUTOPLAY_MS = 8000, STRIP_COUNT = 4;

    function injectCss() {
        if ($('#pls-style').length) return;
        $('head').append('<style id="pls-style">' + [
            '.pls{position:relative;width:100%;height:100vh;min-height:30em;overflow:hidden;background:#06091a;color:#fff;font-family:"Bebas Neue","Oswald","Arial Narrow",Impact,sans-serif}',
            '.pls__bg{position:absolute;inset:0;background-size:cover;background-position:center top;opacity:0;transition:opacity .9s ease;transform:scale(1.03)}',
            '.pls__bg.on{opacity:1}',
            '.pls__shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(6,9,26,.92) 0%,rgba(6,9,26,.55) 38%,rgba(6,9,26,0) 65%),linear-gradient(0deg,rgba(6,9,26,.95) 0%,rgba(6,9,26,0) 45%)}',
            '.pls__content{position:absolute;left:4%;bottom:12%;width:46%;transition:opacity .28s ease,transform .28s ease}',
            '.pls__content.out{opacity:0;transform:translateY(1.2em)}',
            '.pls__title{font-size:4.4em;line-height:.95;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:.01em;text-shadow:0 .1em .4em rgba(0,0,0,.6);margin-bottom:.35em}',
            '.pls__meta{display:flex;align-items:center;flex-wrap:wrap;gap:.7em;font-size:1.15em;font-family:Arial,sans-serif;font-weight:700;margin-bottom:.8em;opacity:.95}',
            '.pls__chip{background:#ffc928;color:#111;border-radius:.3em;padding:.1em .55em;font-size:.85em}',
            '.pls__chip--pulse{background:#2196f3;color:#fff}',
            '.pls__chip--dim{background:rgba(255,255,255,.18);color:#fff}',
            '.pls__rate{background:rgba(255,255,255,.14);border-radius:.3em;padding:.1em .55em}',
            '.pls__rate:before{content:"\\2605";color:#ffc928;margin-right:.3em}',
            '.pls__desc{font-family:Arial,sans-serif;font-size:1.25em;line-height:1.45;max-width:34em;opacity:.85;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:1.2em}',
            '.pls__btns{display:flex;gap:.8em;margin-bottom:1em}',
            '.pls__btn{font-family:Arial,sans-serif;font-weight:900;font-size:1.15em;text-transform:uppercase;padding:.7em 1.4em;border:.12em solid rgba(255,255,255,.7);border-radius:.25em;background:rgba(0,0,0,.25);transition:background .2s,color .2s,transform .2s;cursor:pointer}',
            '.pls__btn--main{background:#ffc928;border-color:#ffc928;color:#111}',
            '.pls__btn.focus,.pls__btn:hover{background:#fff;color:#111;border-color:#fff;transform:scale(1.06)}',
            '.pls__bar{width:22em;max-width:100%;height:.22em;background:rgba(255,255,255,.18);border-radius:1em;overflow:hidden}',
            '.pls__bar i{display:block;height:100%;width:0;background:#ffc928}',
            '.pls__bar i.run{animation:plsbar linear forwards}',
            '@keyframes plsbar{from{width:0}to{width:100%}}',
            '.pls__strip{position:absolute;right:0;top:0;height:100%;display:flex;align-items:stretch}',
            '.pls__poster{position:relative;width:9em;margin-left:-1.1em;overflow:hidden;cursor:pointer;transform:skewX(-4deg);transform-origin:bottom;transition:width .5s ease,margin .5s ease,opacity .5s ease,filter .3s;filter:brightness(.8);box-shadow:-.4em 0 1.2em rgba(0,0,0,.5)}',
            '.pls__poster:hover{filter:brightness(1.1)}',
            '.pls__poster.gone{width:0;margin-left:0;opacity:0}',
            '.pls__poster>div{position:absolute;inset:0 -2em;background-size:cover;background-position:center}',
            '.pls__poster span{position:absolute;left:50%;bottom:1em;transform:translateX(-50%) rotate(180deg) skewX(4deg);writing-mode:vertical-rl;font-size:1.9em;font-weight:900;font-style:italic;text-transform:uppercase;white-space:nowrap;max-height:88%;overflow:hidden;text-overflow:ellipsis;text-shadow:0 0 .3em #000,0 0 .6em #000}',
            '.pls__msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;font-family:Arial,sans-serif;font-size:1.5em;text-align:center;opacity:.85;padding:2em}',
            '.pls__msg small{margin-top:1em;opacity:.6;font-size:.65em}',
            trailerCss('pls')
        ].join('\n') + '</style>');
    }

    function Component(object) {
        var self = this;
        var html = $('<div class="pls"></div>');
        var bgA = $('<div class="pls__bg"></div>'), bgB = $('<div class="pls__bg"></div>');
        var shade = $('<div class="pls__shade"></div>');
        var content = $('<div class="pls__content"></div>');
        var strip = $('<div class="pls__strip"></div>');
        var items = [], idx = 0, token = 0, btnIdx = 1, timer = null, activeBg = 0, alive = true, ready = false, traktOk = true;
        var titleEl, metaEl, descEl, btnsEl, barEl, btns;

        function buildContent() {
            titleEl = $('<div class="pls__title"></div>');
            metaEl = $('<div class="pls__meta"></div>');
            descEl = $('<div class="pls__desc"></div>');
            btnsEl = $('<div class="pls__btns"></div>');
            barEl = $('<div class="pls__bar"><i></i></div>');

            var bTrailer = $('<div class="pls__btn selector pls__btn--main">&#9654; Трейлер</div>');
            var bMore = $('<div class="pls__btn selector">Докладніше</div>');
            var bFav = $('<div class="pls__btn selector">♡ У колекцію</div>');
            btnsEl.append(bTrailer, bMore, bFav);
            btns = btnsEl.children();

            var lastTap = 0;
            function once(fn) {
                return function () {
                    var now = Date.now();
                    if (now - lastTap < 600) return;
                    lastTap = now;
                    fn();
                };
            }
            function play(key) {
                stopTimer();
                playTrailerOverlay(key, function () { Lampa.Controller.toggle('pulse_slider'); startTimer(); }, 'pls');
            }
            bTrailer.on('hover:enter', once(function () {
                var it = items[idx];
                if (!it) return;
                if (it.trailer) return play(it.trailer);
                Lampa.Noty.show('Шукаю трейлер…');
                findTrailer(it, function (k) {
                    if (k) { it.trailer = k; play(k); } else Lampa.Noty.show('Трейлер не знайдено');
                });
            }));
            bMore.on('hover:enter', once(function () {
                var it = items[idx];
                if (!it) return;
                stopTimer();
                openCard(it);
            }));
            bFav.on('hover:enter', once(function () {
                var it = items[idx];
                if (!it) return;
                favToggle(it.card);
                updateFav();
            }));
            content.append(titleEl, metaEl, descEl, btnsEl, barEl);
        }

        function updateFav() {
            var it = items[idx];
            btns.eq(2).html(it && favHas(it.card) ? '♥ В колекції' : '♡ У колекцію');
        }

        function fillContent(it) {
            titleEl.text(it.title);
            var meta = ['<span class="pls__chip">#' + it.rank + '</span>',
                '<span class="pls__chip pls__chip--pulse">PULSE ' + it.pulse.toFixed(1) + '</span>'];
            if (it.rating) meta.push('<span class="pls__rate">' + Number(it.rating).toFixed(1) + '</span>');
            if (it.year) meta.push('<span>' + it.year + '</span>');
            meta.push('<span>' + (it.type === 'tv' ? 'Серіал' : 'Фільм') + '</span>');
            if (it.genres.length) meta.push('<span>' + it.genres.join(', ') + '</span>');
            if (!traktOk) meta.push('<span class="pls__chip pls__chip--dim">без Trakt</span>');
            metaEl.html(meta.join(''));
            descEl.text(it.overview || '').toggle(!!it.overview);
            updateFav();
        }

        function setBg(url) {
            var show = activeBg ? bgA : bgB, hide = activeBg ? bgB : bgA;
            var img = new Image(), t = token;
            img.onload = img.onerror = function () {
                if (t !== token) return;
                show.css('background-image', url ? 'url("' + url + '")' : 'none').addClass('on');
                hide.removeClass('on');
                activeBg = activeBg ? 0 : 1;
            };
            if (url) img.src = url; else img.onload();
        }

        function restartBar() {
            var i = barEl.find('i');
            i.removeClass('run').css('animation-duration', AUTOPLAY_MS + 'ms');
            void i[0].offsetWidth;
            i.addClass('run');
        }
        function stopTimer() {
            clearTimeout(timer); timer = null;
            if (barEl) barEl.find('i').removeClass('run').css('width', 0);
        }
        function startTimer() {
            clearTimeout(timer);
            if (!alive || !ready || items.length < 2) return;
            restartBar();
            timer = setTimeout(function () { go(1); }, AUTOPLAY_MS);
        }

        function renderStrip() {
            var n = items.length, list = [];
            for (var k = 1; k <= Math.min(STRIP_COUNT, n - 1); k++) list.push((idx + k) % n);
            strip.empty();
            list.forEach(function (i) {
                var it = items[i];
                var el = $('<div class="pls__poster"><div></div><span></span></div>');
                el.find('div').css('background-image', 'url("' + it.poster + '")');
                el.find('span').text(it.title);
                el.on('click', function () { show(i, 1); });
                strip.append(el);
            });
        }

        function show(i, dir) {
            var n = items.length;
            if (!n) return;
            var first = !ready;
            ready = true;
            idx = ((i % n) + n) % n;
            token++;
            var it = items[idx], t = token;
            setBg(it.backdrop || it.poster);

            if (first) { fillContent(it); content.removeClass('out'); startTimer(); }
            else {
                content.addClass('out');
                setTimeout(function () {
                    if (t !== token) return;
                    fillContent(it);
                    content.removeClass('out');
                    startTimer();
                }, 280);
            }

            if (dir > 0 && strip.children().length && !first) {
                strip.children().first().addClass('gone');
                setTimeout(function () { if (t === token) renderStrip(); }, 480);
            } else renderStrip();
        }
        function go(dir) { show(idx + dir, dir); }

        function focusBtn() {
            try { Lampa.Controller.collectionFocus(btns.eq(btnIdx)[0], html); } catch (e) {}
        }
        function showMessage(text, sub) {
            html.empty().append('<div class="pls__msg"><div>' + text + '</div>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>');
        }

        this.create = function () {
            injectCss();
            self.activity.loader(true);
            html.append(bgA, bgB, shade, content, strip);
            buildContent();
            loadPulse(function (list, tOk) {
                if (!alive) return;
                self.activity.loader(false);
                traktOk = tOk;
                items = list.slice(0, SLIDES);
                if (!items.length) {
                    showMessage('Не вдалося завантажити тренди', 'Перевірте з’єднання з TMDB.');
                    return self.start();
                }
                try { show(0, 0); } catch (e) {
                    console.log('[pulse] ERROR', e && (e.stack || e.message || e));
                    showMessage('Помилка плагіна: ' + (e && e.message || e));
                }
                self.start();
            });
            return this.render();
        };
        this.render = function () { return html; };
        this.start = function () {
            if (Lampa.Activity.active() && Lampa.Activity.active().activity !== self.activity) return;
            Lampa.Controller.add('pulse_slider', {
                toggle: function () { Lampa.Controller.collectionSet(html); focusBtn(); },
                left: function () {
                    if (btnIdx > 0) { btnIdx--; focusBtn(); startTimer(); }
                    else Lampa.Controller.toggle('menu');
                },
                right: function () { if (btnIdx < btns.length - 1) { btnIdx++; focusBtn(); startTimer(); } },
                up: function () { go(-1); },
                down: function () { go(1); },
                enter: function () { $(btns[btnIdx]).trigger('hover:enter'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('pulse_slider');
            html.off('wheel.pls').on('wheel.pls', function (e) {
                var d = (e.originalEvent || e).deltaY;
                if (d) go(d > 0 ? 1 : -1);
            });
            startTimer();
        };
        this.pause = function () { stopTimer(); };
        this.stop = function () { stopTimer(); };
        this.destroy = function () { alive = false; stopTimer(); token++; html.remove(); items = []; };
    }

    function init() {
        Lampa.Component.add('pulse_slider', Component);
        addMenu('pulse_slider', 'Pulse · слайдер', '<path d="M3 12h4l3-8 4 16 3-8h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>', 'pulse_slider');
    }
    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
