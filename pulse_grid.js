/* Pulse · Топ-100 — плагін Lampa. Дані: TMDB trending + Trakt trending, бал за формулою ephix.net (TMDB 38% / Trakt 42%, нормовано). */
(function () {
    'use strict';
    if (window.pulse_grid_loaded) return;
    window.pulse_grid_loaded = true;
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
    /* ================= ВАРІАНТ 2: СІТКА ТОП-100 (як на ephix.net) ================= */
    function injectCss() {
        if ($('#plg-style').length) return;
        $('head').append('<style id="plg-style">' + [
            '.plg{position:relative;width:100%;height:100vh;overflow-y:auto;overflow-x:hidden;background:#080a0f;color:#e8eaf0;font-family:Arial,sans-serif;padding:1.2em 3% 4em;box-sizing:border-box;scroll-behavior:smooth}',
            '.plg__head{display:flex;align-items:baseline;flex-wrap:wrap;gap:1em;margin-bottom:.8em}',
            '.plg__title{font-family:"Bebas Neue","Oswald",Impact,sans-serif;font-size:3em;letter-spacing:.04em;line-height:1}',
            '.plg__title em{color:#2196f3;font-style:normal}',
            '.plg__note{font-size:.9em;opacity:.55}',
            '.plg__tabs{display:flex;gap:.5em;margin-bottom:1.2em}',
            '.plg__tab{padding:.55em 1.3em;border:1px solid #1c2030;background:#0e1118;color:#8a90b0;text-transform:uppercase;letter-spacing:.07em;font-size:1em;cursor:pointer;transition:all .2s}',
            '.plg__tab.active{background:#2196f3;border-color:#2196f3;color:#fff;font-weight:700}',
            '.plg__tab.focus,.plg__tab:hover{background:#fff;color:#111;border-color:#fff}',
            '.plg__grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(11.5em,1fr));gap:.25em}',
            '.plg__card{position:relative;aspect-ratio:2/3;overflow:hidden;background:#0e1118;cursor:pointer;transition:transform .2s,box-shadow .2s}',
            '.plg__card img{width:100%;height:100%;object-fit:cover;display:block}',
            '.plg__card.focus,.plg__card:hover{transform:scale(1.05);z-index:2;box-shadow:0 0 0 .18em #2196f3,0 0 2em rgba(33,150,243,.55)}',
            '.plg__shade{position:absolute;inset:0;background:linear-gradient(to top,rgba(8,10,15,.97) 0,rgba(8,10,15,.45) 38%,transparent 68%)}',
            '.plg__rank{position:absolute;top:.2em;left:.3em;font-family:"Bebas Neue",Impact,sans-serif;font-size:3em;line-height:1;color:rgba(255,255,255,.3);text-shadow:0 0 .2em rgba(0,0,0,.6)}',
            '.plg__rank.top3{color:rgba(126,184,212,.75)}',
            '.plg__badge{position:absolute;top:.5em;right:.5em;font-size:.7em;letter-spacing:.12em;text-transform:uppercase;padding:.25em .55em;border-radius:.25em;font-weight:700;color:#fff;background:rgba(255,71,87,.85)}',
            '.plg__badge.tv{background:rgba(126,184,212,.9);color:#0a1520}',
            '.plg__info{position:absolute;left:0;right:0;bottom:0;padding:.8em .75em .85em}',
            '.plg__name{font-size:1em;font-weight:700;line-height:1.25;margin-bottom:.4em;color:#fff;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
            '.plg__sub{display:flex;justify-content:space-between;align-items:baseline;font-size:.8em;opacity:.8;margin-bottom:.25em}',
            '.plg__pulse{font-size:.75em;letter-spacing:.06em;text-transform:uppercase;color:#8a90b0;display:flex;justify-content:space-between;align-items:baseline}',
            '.plg__pulse b{color:#7eb8d4;font-size:1.5em;letter-spacing:.02em}',
            '.plg__bar{height:.22em;background:rgba(255,255,255,.15);margin-top:.25em;border-radius:1em;overflow:hidden}',
            '.plg__bar i{display:block;height:100%;background:linear-gradient(90deg,#2196f3,#38d9a9)}',
            '.plg__msg{padding:6em 1em;text-align:center;font-size:1.4em;opacity:.8}'
        ].join('\n') + '</style>');
    }

    function Component(object) {
        var self = this;
        var html = $('<div class="plg"></div>');
        var head = $('<div class="plg__head"><div class="plg__title">Pulse <em>Топ-100</em></div><div class="plg__note"></div></div>');
        var tabs = $('<div class="plg__tabs"></div>');
        var grid = $('<div class="plg__grid"></div>');
        var all = [], mode = 'all', alive = true, traktOk = true, lastFocus = null;

        function makeTab(key, label) {
            var t = $('<div class="plg__tab selector" data-k="' + key + '">' + label + '</div>');
            t.on('hover:enter', function () { setMode(key); });
            return t;
        }

        function cardEl(it, n) {
            var el = $('<div class="plg__card selector"></div>');
            el.append($('<img loading="lazy" alt="">').attr('src', it.poster));
            el.append('<div class="plg__shade"></div>');
            el.append('<div class="plg__rank' + (n <= 3 ? ' top3' : '') + '">' + n + '</div>');
            el.append('<div class="plg__badge' + (it.type === 'tv' ? ' tv' : '') + '">' + (it.type === 'tv' ? 'Серіал' : 'Фільм') + '</div>');
            var info = $('<div class="plg__info"></div>');
            info.append($('<div class="plg__name"></div>').text(it.title));
            info.append('<div class="plg__sub"><span>' + (it.year || '') + '</span><span>' + (it.rating ? '★ ' + Number(it.rating).toFixed(1) : '') + '</span></div>');
            info.append('<div class="plg__pulse"><span>Pulse</span><b>' + it.pulse.toFixed(1) + '</b></div>');
            info.append('<div class="plg__bar"><i style="width:' + Math.min(100, it.pulse) + '%"></i></div>');
            el.append(info);
            el.on('hover:enter', function () { openCard(it); });
            el.on('hover:focus', function () {
                lastFocus = this;
                try { this.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
            });
            return el;
        }

        function render() {
            grid.empty();
            var list = all.filter(function (it) { return mode === 'all' || it.type === mode; });
            if (!list.length) { grid.append('<div class="plg__msg">Нічого не знайдено</div>'); return; }
            list.forEach(function (it, i) { grid.append(cardEl(it, mode === 'all' ? it.rank : i + 1)); });
        }

        function setMode(k) {
            mode = k;
            tabs.children().removeClass('active').filter('[data-k="' + k + '"]').addClass('active');
            lastFocus = null;
            render();
            try { Lampa.Controller.collectionSet(html); Lampa.Controller.collectionFocus(tabs.children('[data-k="' + k + '"]')[0], html); } catch (e) {}
        }

        this.create = function () {
            injectCss();
            self.activity.loader(true);
            tabs.append(makeTab('all', 'Усе'), makeTab('movie', 'Фільми'), makeTab('tv', 'Серіали'));
            tabs.children().first().addClass('active');
            html.append(head, tabs, grid);
            loadPulse(function (list, tOk) {
                if (!alive) return;
                self.activity.loader(false);
                all = list; traktOk = tOk;
                head.find('.plg__note').text(tOk ? 'TMDB + Trakt · оновлюється кожні 30 хв' : 'лише TMDB (Trakt недоступний)');
                if (!list.length) grid.append('<div class="plg__msg">Не вдалося завантажити тренди</div>');
                else render();
                self.start();
            });
            return this.render();
        };
        this.render = function () { return html; };
        this.start = function () {
            if (Lampa.Activity.active() && Lampa.Activity.active().activity !== self.activity) return;
            var Nav = window.Navigator || Lampa.Navigator;
            Lampa.Controller.add('pulse_grid', {
                toggle: function () {
                    Lampa.Controller.collectionSet(html);
                    var first = lastFocus || grid.find('.selector').first()[0] || tabs.children().first()[0];
                    Lampa.Controller.collectionFocus(first, html);
                },
                left: function () { if (Nav.canmove('left')) Nav.move('left'); else Lampa.Controller.toggle('menu'); },
                right: function () { if (Nav.canmove('right')) Nav.move('right'); },
                up: function () { if (Nav.canmove('up')) Nav.move('up'); else Lampa.Controller.toggle('head'); },
                down: function () { if (Nav.canmove('down')) Nav.move('down'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('pulse_grid');
        };
        this.pause = function () {};
        this.stop = function () {};
        this.destroy = function () { alive = false; html.remove(); all = []; };
    }

    function init() {
        Lampa.Component.add('pulse_grid', Component);
        addMenu('pulse_grid', 'Pulse · Топ-100', '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', 'pulse_grid');
    }
    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
