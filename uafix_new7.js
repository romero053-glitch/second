/*
 * UAFix · Новинки Netflix — плагін для Lampa
 * Джерело: https://uafix.net/films/new_netflix_film_ua/
 * Hero-слайдер: повноекранний бекдроп, велика назва, рейтинг/рік/жанри, опис,
 * кнопки «Трейлер / Докладніше / У колекцію», автоперемикання з прогрес-баром
 * і вертикальна стрічка наступних фільмів справа.
 *
 * Керування:  ↑ / ↓ (або колесо миші) — попередній / наступний фільм
 *             ← / → — кнопки;  ← з першої кнопки — меню;  OK — вибрати
 *
 * Необов'язково: свій проксі (напр. Cloudflare Worker) — у консолі Lampa:
 *   Lampa.Storage.set('uafix_proxy', 'https://your-worker.workers.dev/?url={url}')
 */
(function () {
    'use strict';

    if (window.uafix_new_loaded) return;
    window.uafix_new_loaded = true;

    var BASE        = 'https://uafix.net';
    var PAGE_URL    = BASE + '/films/new_netflix_film_ua/';
    // Адреса вашого Cloudflare Worker (див. uafix_worker.js), напр. 'https://uafix-proxy.romero053.workers.dev/?url={url}'
    var WORKER_URL  = '';
    var MAX_ITEMS   = 20;
    var AUTOPLAY_MS = 8000;
    var CACHE_TTL   = 30 * 60 * 1000;
    var STRIP_COUNT = 4;
    var FALLBACK_KEY = '4ef0d7355d9ffb5151e987764708ce96';

    /* ------------------------------------------------------------------ */
    /*  Мережа                                                             */
    /* ------------------------------------------------------------------ */

    function proxyList(url) {
        var list = [];
        var custom = WORKER_URL;
        try { custom = Lampa.Storage.get('uafix_proxy', '') || WORKER_URL; } catch (e) {}
        if (custom) {
            list.push(custom.indexOf('{url}') >= 0
                ? custom.replace('{url}', encodeURIComponent(url))
                : custom + encodeURIComponent(url));
        }
        list.push(url);
        list.push('https://corsproxy.io/?url=' + encodeURIComponent(url));
        list.push('https://api.allorigins.win/raw?url=' + encodeURIComponent(url));
        list.push('https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url));
        return list;
    }

    function fetchOnce(url, ok, err) {
        var finished = false;
        function good(t) { if (finished) return; finished = true; clearTimeout(timer); ok(t); }
        function bad(e)  { if (finished) return; finished = true; clearTimeout(timer); err(e); }
        var timer = setTimeout(function () { bad('timeout'); }, 8000);

        function viaNative() {
            if (window.Lampa && Lampa.Reguest) {
                try {
                    var n = new Lampa.Reguest();
                    n.native(url, function (t) {
                        good(typeof t === 'string' ? t : JSON.stringify(t));
                    }, function () { bad('native'); }, false, { dataType: 'text' });
                    return;
                } catch (e) {}
            }
            bad('no-transport');
        }

        if (window.fetch) {
            fetch(url).then(function (r) {
                if (!r.ok) throw new Error('http ' + r.status);
                return r.text();
            }).then(good).catch(function () {
                if (finished) return;
                finished = false; // даємо шанс native
                viaNative();
            });
        } else viaNative();
    }

    function getHtml(url, ok, err) {
        var list = proxyList(url), i = 0;
        (function next() {
            if (i >= list.length) return err('all-failed');
            var u = list[i++];
            fetchOnce(u, function (t) {
                if (typeof t === 'string' && t.length > 1500 && /<a\s/i.test(t)) { console.log('[uafix] OK via', u, t.length); ok(t); }
                else { console.log('[uafix] bad answer via', u, typeof t === 'string' ? t.length : typeof t); next(); }
            }, function (e) { console.log('[uafix] fail via', u, e); next(); });
        })();
    }

    /* ------------------------------------------------------------------ */
    /*  Парсинг uafix.net                                                  */
    /* ------------------------------------------------------------------ */

    function absUrl(href) {
        try { return new URL(href, BASE + '/').href; } catch (e) { return ''; }
    }

    function cleanTitle(s) {
        return (s || '')
            .replace(/\s+/g, ' ')
            .replace(/\(?\b(19|20)\d{2}\b\)?/g, '')
            .replace(/дивитися\s+онлайн.*$/i, '')
            .replace(/смотреть\s+онлайн.*$/i, '')
            .replace(/\b(українською|в хорошій якості|безкоштовно)\b.*$/i, '')
            .replace(/^\s*(фільм|серіал|мультфільм)\s+/i, '')
            .replace(/[\s\-–—|:,/]+$/, '')
            .trim();
    }

    function pickImg(img) {
        if (!img) return '';
        var s = img.getAttribute('data-src') || img.getAttribute('data-original') ||
                img.getAttribute('data-lazy-src') || img.getAttribute('src') || '';
        if (!s) {
            var ss = img.getAttribute('data-srcset') || img.getAttribute('srcset') || '';
            if (ss) s = ss.split(',')[0].trim().split(' ')[0];
        }
        if (!s || /^data:/.test(s)) return '';
        return absUrl(s);
    }

    // Точний парсер під шаблон uaflix: <div class="video-item"><a class="vi-img" href><img alt="UA / Original">
    function parseList(html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var nodes = doc.querySelectorAll('.video-item');
        var out = [], seen = {};
        for (var i = 0; i < nodes.length && out.length < MAX_ITEMS; i++) {
            var n = nodes[i];
            var a = n.querySelector('a[href]');
            var img = n.querySelector('img');
            if (!a || !img) continue;
            var url = absUrl(a.getAttribute('href'));
            var poster = pickImg(img);
            if (!url || !poster || seen[url]) continue;
            seen[url] = 1;
            var alt = (img.getAttribute('alt') || a.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
            var vt = n.querySelector('.vi-title');
            var parts = alt.split(/\s+\/\s+/);
            var ua = cleanTitle((vt && vt.textContent) || parts[0]);
            var orig = parts.length > 1 ? cleanTitle(parts[parts.length - 1]) : '';
            if (!ua) continue;
            out.push({ url: url, poster: poster, title: alt || ua, title_ua: ua, title_orig: orig, year: 0 });
        }
        return out.length ? out : parseGeneric(html);
    }

    function parseGeneric(html) {
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var root = doc.querySelector('#dle-content, .main-content, main, .content, #content') || doc.body;
        var map = {}, order = [];
        var links = root.querySelectorAll('a[href]');

        for (var i = 0; i < links.length; i++) {
            var a = links[i];
            var url = absUrl(a.getAttribute('href'));
            if (!url || url.indexOf('uafix.net') < 0) continue;
            var path = url.split('#')[0].split('?')[0];
            // сторінка фільму DLE: /12345-nazva.html або /films/.../12345-nazva.html
            if (!/\/\d+-[^\/]+\.html$/.test(path)) continue;

            var it = map[path];
            if (!it) { it = map[path] = { url: path, poster: '', title: '', year: 0 }; order.push(path); }

            var img = a.querySelector('img');
            if (!img) {
                var box = a.parentNode;
                for (var up = 0; up < 3 && box && !img; up++, box = box.parentNode) {
                    if (box.querySelectorAll && box.querySelectorAll('a[href]').length <= 4) img = box.querySelector('img');
                }
            }
            if (img && !it.poster) it.poster = pickImg(img);

            var cands = [a.getAttribute('title'), img && img.getAttribute('alt'), a.textContent];
            for (var c = 0; c < cands.length; c++) {
                var t = (cands[c] || '').replace(/\s+/g, ' ').trim();
                if (t.length > 1 && t.length < 160 && !it.title) it.title = t;
            }
            if (!it.year) {
                var ym = ((a.textContent || '') + ' ' + (a.getAttribute('title') || '') + ' ' + (img ? img.getAttribute('alt') || '' : '')).match(/\b(19|20)\d{2}\b/);
                if (ym) it.year = parseInt(ym[0], 10);
            }
            if (!it.year) { // рік у картці-контейнері
                var p = a.parentNode, hops = 0;
                while (p && hops < 3 && !it.year) {
                    if (p.querySelectorAll && p.querySelectorAll('a[href]').length <= 4) {
                        var m2 = (p.textContent || '').match(/\b(20[0-3]\d|19\d{2})\b/);
                        if (m2) it.year = parseInt(m2[0], 10);
                    }
                    p = p.parentNode; hops++;
                }
            }
        }

        var out = [];
        for (var k = 0; k < order.length && out.length < MAX_ITEMS; k++) {
            var o = map[order[k]];
            if (!o.poster || !o.title) continue;
            var raw = o.title;
            var parts = raw.split(/\s+\/\s+/);
            o.title_ua = cleanTitle(parts[0]);
            o.title_orig = parts[1] ? cleanTitle(parts[1]) : '';
            if (!o.year) { var my = raw.match(/\b(19|20)\d{2}\b/); if (my) o.year = parseInt(my[0], 10); }
            if (!o.title_ua) continue;
            out.push(o);
        }
        return out;
    }

    /* ------------------------------------------------------------------ */
    /*  TMDB                                                               */
    /* ------------------------------------------------------------------ */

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

    function enrich(item, done) {
        if (item._enriched) return done();
        var queries = [];
        if (item.title_orig) queries.push(item.title_orig);
        queries.push(item.title_ua);

        function finish() { item._enriched = true; done(); }

        function trySearch(qi) {
            if (qi >= queries.length) return finish();
            tmdbGet('search/multi?include_adult=false&query=' + encodeURIComponent(queries[qi]), function (res) {
                var list = (res && res.results || []).filter(function (r) {
                    return (r.media_type === 'movie' || r.media_type === 'tv') && (r.backdrop_path || r.poster_path);
                });
                var best = null;
                if (item.year) {
                    best = list.filter(function (r) {
                        var y = parseInt(((r.release_date || r.first_air_date || '') + '').slice(0, 4), 10);
                        return y && Math.abs(y - item.year) <= 1;
                    })[0];
                }
                if (!best && !item.year) best = list[0];
                if (!best) return trySearch(qi + 1);

                tmdbGet(best.media_type + '/' + best.id + '?append_to_response=videos&include_video_language=uk,en,null', function (d) {
                    d = d || best;
                    d.source = 'tmdb';
                    d.method = best.media_type;
                    item.type = best.media_type;
                    item.card = d;
                    item.backdrop = tmdbImg(d.backdrop_path || best.backdrop_path, 'w1280');
                    item.overview = d.overview || best.overview || '';
                    item.rating = d.vote_average || best.vote_average || 0;
                    item.genres = (d.genres || []).map(function (g) { return g.name; }).slice(0, 3);
                    var y = parseInt(((d.release_date || d.first_air_date || '') + '').slice(0, 4), 10);
                    if (y) item.year = y;
                    var vids = (d.videos && d.videos.results || []).filter(function (v) { return v.site === 'YouTube'; });
                    var tr = vids.filter(function (v) { return v.type === 'Trailer'; })[0] || vids[0];
                    item.trailer = tr ? tr.key : '';
                    finish();
                }, function () { trySearch(qi + 1); });
            }, function () { trySearch(qi + 1); });
        }
        trySearch(0);
    }

    function enrichAll(items, firstN, onFirst) {
        var queue = items.slice(), active = 0, firstDone = 0, fired = false;
        var need = Math.min(firstN, items.length);
        function fire() { if (!fired) { fired = true; onFirst(); } }
        function pump() {
            while (active < 3 && queue.length) {
                (function (it) {
                    active++;
                    enrich(it, function () {
                        active--;
                        if (items.indexOf(it) < need) { firstDone++; if (firstDone >= need) fire(); }
                        pump();
                    });
                })(queue.shift());
            }
        }
        setTimeout(fire, 7000); // не чекаємо вічно
        if (!items.length) return fire();
        pump();
    }

    /* ------------------------------------------------------------------ */
    /*  Кеш + «нове»                                                       */
    /* ------------------------------------------------------------------ */

    function loadItems(ok, err) {
        var cached = null;
        try { cached = Lampa.Storage.get('uafix_cache', ''); } catch (e) {}
        if (cached && cached.time && cached.items && Date.now() - cached.time < CACHE_TTL && cached.items.length) {
            return ok(cached.items, false);
        }
        getHtml(PAGE_URL, function (html) {
            var items = parseList(html);
            console.log('[uafix] parsed items:', items.length);
            try { window.uafix_last_html = html; } catch (e) {}
            if (!items.length) {
                if (cached && cached.items && cached.items.length) return ok(cached.items, false);
                return err('parse');
            }
            var seen = [];
            try { seen = Lampa.Storage.get('uafix_seen', []) || []; } catch (e) {}
            var firstRun = !seen.length;
            items.forEach(function (it) { it.is_new = !firstRun && seen.indexOf(it.url) < 0; });
            try {
                Lampa.Storage.set('uafix_seen', items.map(function (i) { return i.url; }).concat(seen).slice(0, 300));
            } catch (e) {}
            ok(items, true);
        }, function () {
            if (cached && cached.items && cached.items.length) return ok(cached.items, false);
            err('network');
        });
    }

    function saveCache(items) {
        try {
            var slim = items.map(function (i) {
                return {
                    url: i.url, poster: i.poster, title: i.title, year: i.year, title_ua: i.title_ua, title_orig: i.title_orig,
                    is_new: i.is_new, backdrop: i.backdrop, overview: i.overview, rating: i.rating, genres: i.genres,
                    trailer: i.trailer, type: i.type, card: i.card, _enriched: i._enriched
                };
            });
            Lampa.Storage.set('uafix_cache', { time: Date.now(), items: slim });
        } catch (e) {}
    }

    /* ------------------------------------------------------------------ */
    /*  Стилі                                                              */
    /* ------------------------------------------------------------------ */

    function injectCss() {
        if ($('#uafix-style').length) return;
        $('head').append('<style id="uafix-style">' + [
            '.uafix{position:relative;left:0;top:0;width:100%;height:100vh;min-height:30em;overflow:hidden;background:#06091a;color:#fff;font-family:"Bebas Neue","Oswald","Arial Narrow",Impact,sans-serif}',
            '.uafix__bg{position:absolute;inset:0;background-size:cover;background-position:center top;opacity:0;transition:opacity .9s ease;transform:scale(1.03)}',
            '.uafix__bg.on{opacity:1}',
            '.uafix__shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(6,9,26,.92) 0%,rgba(6,9,26,.55) 38%,rgba(6,9,26,0) 65%),linear-gradient(0deg,rgba(6,9,26,.95) 0%,rgba(6,9,26,0) 45%)}',
            '.uafix__content{position:absolute;left:4%;bottom:12%;width:46%;transition:opacity .28s ease,transform .28s ease}',
            '.uafix__content.out{opacity:0;transform:translateY(1.2em)}',
            '.uafix__title{font-size:4.4em;line-height:.95;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:.01em;text-shadow:0 .1em .4em rgba(0,0,0,.6);margin-bottom:.35em}',
            '.uafix__meta{display:flex;align-items:center;flex-wrap:wrap;gap:.7em;font-size:1.15em;font-family:Arial,sans-serif;font-weight:700;margin-bottom:.8em;opacity:.95}',
            '.uafix__chip{background:#ffc928;color:#111;border-radius:.3em;padding:.1em .55em;font-size:.85em}',
            '.uafix__chip--new{background:#ff4d4d;color:#fff}',
            '.uafix__rate{background:rgba(255,255,255,.14);border-radius:.3em;padding:.1em .55em}',
            '.uafix__rate:before{content:"\\2605";color:#ffc928;margin-right:.3em}',
            '.uafix__desc{font-family:Arial,sans-serif;font-size:1.25em;line-height:1.45;max-width:34em;opacity:.85;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:1.2em}',
            '.uafix__btns{display:flex;gap:.8em;margin-bottom:1em}',
            '.uafix__btn{font-family:Arial,sans-serif;font-weight:900;font-size:1.15em;text-transform:uppercase;padding:.7em 1.4em;border:.12em solid rgba(255,255,255,.7);border-radius:.25em;background:rgba(0,0,0,.25);transition:background .2s,color .2s,transform .2s;cursor:pointer}',
            '.uafix__btn--main{background:#ffc928;border-color:#ffc928;color:#111}',
            '.uafix__btn.focus,.uafix__btn:hover{background:#fff;color:#111;border-color:#fff;transform:scale(1.06)}',
            '.uafix__bar{width:22em;max-width:100%;height:.22em;background:rgba(255,255,255,.18);border-radius:1em;overflow:hidden}',
            '.uafix__bar i{display:block;height:100%;width:0;background:#ffc928}',
            '.uafix__bar i.run{animation:uafixbar linear forwards}',
            '@keyframes uafixbar{from{width:0}to{width:100%}}',
            '.uafix__strip{position:absolute;right:0;top:0;height:100%;display:flex;align-items:stretch;transition:all .5s ease}',
            '.uafix__poster{position:relative;width:9em;margin-left:-1.1em;overflow:hidden;cursor:pointer;transform:skewX(-4deg);transform-origin:bottom;transition:width .5s ease,margin .5s ease,opacity .5s ease,filter .3s;filter:brightness(.8);box-shadow:-.4em 0 1.2em rgba(0,0,0,.5)}',
            '.uafix__poster:hover{filter:brightness(1.1)}',
            '.uafix__poster.gone{width:0;margin-left:0;opacity:0}',
            '.uafix__poster>div{position:absolute;inset:0 -2em;background-size:cover;background-position:center}',
            '.uafix__poster span{position:absolute;left:50%;bottom:1em;transform:translateX(-50%) rotate(180deg) skewX(4deg);writing-mode:vertical-rl;font-size:1.9em;font-weight:900;font-style:italic;text-transform:uppercase;white-space:nowrap;max-height:88%;overflow:hidden;text-overflow:ellipsis;text-shadow:0 0 .3em #000,0 0 .6em #000}',
            '.uafix__trailer{position:fixed;left:0;top:0;width:100%;height:100%;z-index:99999;background:#000}',
            '.uafix__trailer iframe{width:100%;height:100%;border:0}',
            '.uafix__trailer-yt{position:absolute;left:1em;top:1em;padding:.6em 1.1em;background:rgba(0,0,0,.7);color:#fff;border-radius:.4em;font-family:Arial,sans-serif;font-size:1.1em;text-decoration:none}',
            '.uafix__trailer-close{position:absolute;right:1em;top:1em;width:2.2em;height:2.2em;line-height:2.2em;text-align:center;background:rgba(0,0,0,.6);color:#fff;border-radius:50%;cursor:pointer;font-family:Arial,sans-serif;font-size:1.4em}',
            '.uafix__msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;font-family:Arial,sans-serif;font-size:1.5em;text-align:center;opacity:.85;padding:2em}',
            '.uafix__msg small{margin-top:1em;opacity:.6;font-size:.65em}'
        ].join('\n') + '</style>');
    }

    /* ------------------------------------------------------------------ */
    /*  Компонент                                                          */
    /* ------------------------------------------------------------------ */

    function Component(object) {
        var self = this;
        var html = $('<div class="uafix"></div>');
        var bgA = $('<div class="uafix__bg"></div>'), bgB = $('<div class="uafix__bg"></div>');
        var shade = $('<div class="uafix__shade"></div>');
        var content = $('<div class="uafix__content"></div>');
        var strip = $('<div class="uafix__strip"></div>');
        var items = [], idx = 0, token = 0, btnIdx = 1, timer = null, activeBg = 0, alive = true, ready = false;
        var titleEl, metaEl, descEl, btnsEl, barEl, btns;

        function cardOf(it) { return it && it.card ? it.card : null; }

        function buildContent() {
            titleEl = $('<div class="uafix__title"></div>');
            metaEl = $('<div class="uafix__meta"></div>');
            descEl = $('<div class="uafix__desc"></div>');
            btnsEl = $('<div class="uafix__btns"></div>');
            barEl = $('<div class="uafix__bar"><i></i></div>');

            var bTrailer = $('<div class="uafix__btn selector uafix__btn--main">&#9654; Трейлер</div>');
            var bMore = $('<div class="uafix__btn selector">Докладніше</div>');
            var bFav = $('<div class="uafix__btn selector">♡ У колекцію</div>');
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

            function playTrailer(it, key) {
                console.log('[uafix] play trailer', key);
                stopTimer();
                $('.uafix__trailer').remove();
                var box = $('<div class="uafix__trailer"><iframe allowfullscreen referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" frameborder="0"></iframe><a class="uafix__trailer-yt" target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=' + key + '">Відкрити на YouTube &#8599;</a><div class="uafix__trailer-close">&#10005;</div></div>');
                var org = '';
                try { org = '&origin=' + encodeURIComponent(location.origin) + '&widget_referrer=' + encodeURIComponent(location.origin); } catch (e) {}
                box.find('iframe').attr('src', 'https://www.youtube.com/embed/' + key + '?autoplay=1&rel=0&playsinline=1&hl=uk&enablejsapi=1' + org);
                $('body').append(box);

                function close() {
                    box.remove();
                    Lampa.Controller.toggle('uafix');
                    startTimer();
                }
                box.find('.uafix__trailer-close').on('click', close);
                Lampa.Controller.add('uafix_trailer', {
                    toggle: function () { Lampa.Controller.collectionSet(box); },
                    left: function () {}, right: function () {}, up: function () {}, down: function () {},
                    enter: function () {},
                    back: close
                });
                Lampa.Controller.toggle('uafix_trailer');
            }

            bTrailer.on('hover:enter', once(function () {
                var it = items[idx];
                console.log('[uafix] trailer click', it && it.title_ua, it && it.trailer, !!(it && it.card));
                if (!it) return;
                if (it.trailer) return playTrailer(it, it.trailer);
                var c = cardOf(it);
                if (!c) return Lampa.Noty.show('Трейлер не знайдено');
                Lampa.Noty.show('Шукаю трейлер…');
                tmdbGet(it.type + '/' + c.id + '/videos', function (r) {
                    var v = (r && r.results || []).filter(function (x) { return x.site === 'YouTube'; });
                    var tr = v.filter(function (x) { return x.type === 'Trailer'; })[0] || v[0];
                    if (tr) { it.trailer = tr.key; playTrailer(it, tr.key); }
                    else Lampa.Noty.show('Трейлер не знайдено');
                }, function () { Lampa.Noty.show('Трейлер не знайдено'); }, 'en-US');
            }));
            bMore.on('hover:enter', once(function () {
                var it = items[idx], c = cardOf(it);
                stopTimer();
                if (c) {
                    Lampa.Activity.push({ url: '', component: 'full', id: c.id, method: it.type, card: c, source: 'tmdb' });
                } else if (Lampa.Search && Lampa.Search.open) {
                    Lampa.Search.open({ input: it.title_ua });
                } else Lampa.Noty.show('Фільм не знайдено в TMDB');
            }));
            bFav.on('hover:enter', once(function () {
                var c = cardOf(items[idx]);
                if (!c) return Lampa.Noty.show('Фільм не знайдено в TMDB');
                try {
                    var has = Lampa.Favorite.check(c).book;
                    if (has) Lampa.Favorite.remove('book', c); else Lampa.Favorite.add('book', c);
                    updateFav();
                } catch (e) { Lampa.Noty.show('Колекція недоступна'); }
            }));
            content.append(titleEl, metaEl, descEl, btnsEl, barEl);
        }

        function updateFav() {
            var c = cardOf(items[idx]), has = false;
            try { has = !!(c && Lampa.Favorite.check(c).book); } catch (e) {}
            btns.eq(2).html(has ? '♥ В колекції' : '♡ У колекцію');
        }

        function fillContent(it) {
            titleEl.text(it.title_ua);
            var meta = [];
            if (it.is_new) meta.push('<span class="uafix__chip uafix__chip--new">Новинка</span>');
            if (it.rating) meta.push('<span class="uafix__rate">' + Number(it.rating).toFixed(1) + '</span>');
            if (it.year) meta.push('<span>' + it.year + '</span>');
            if (it.genres && it.genres.length) meta.push('<span>' + it.genres.join(', ') + '</span>');
            metaEl.html(meta.join(''));
            descEl.text(it.overview || '').toggle(!!it.overview);
            updateFav();
        }

        function setBg(url) {
            var show = activeBg ? bgA : bgB, hide = activeBg ? bgB : bgA;
            var img = new Image();
            var t = token;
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

        function renderStrip(animate) {
            var n = items.length, list = [];
            for (var k = 1; k <= Math.min(STRIP_COUNT, n - 1); k++) list.push((idx + k) % n);
            strip.empty();
            list.forEach(function (i) {
                var it = items[i];
                var el = $('<div class="uafix__poster"><div></div><span></span></div>');
                el.find('div').css('background-image', 'url("' + it.poster + '")');
                el.find('span').text(it.title_ua);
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
            var it = items[idx];
            setBg(it.backdrop || it.poster);

            function paint() {
                fillContent(it);
                content.removeClass('out');
                startTimer();
            }
            if (first) paint();
            else {
                content.addClass('out');
                var t = token;
                setTimeout(function () { if (t === token) paint(); }, 280);
            }

            if (dir > 0 && strip.children().length && !first) {
                strip.children().first().addClass('gone');
                var t2 = token;
                setTimeout(function () { if (t2 === token) renderStrip(); }, 480);
            } else renderStrip();

            // коли TMDB-дані підвантажаться — оновити, якщо ще цей слайд
            if (!it._enriched) {
                var t3 = token;
                enrich(it, function () {
                    if (t3 !== token || !alive) return;
                    setBg(it.backdrop || it.poster);
                    fillContent(it);
                });
            }
        }

        function go(dir) { show(idx + dir, dir); }

        function focusBtn() {
            try { Lampa.Controller.collectionFocus(btns.eq(btnIdx)[0], html); } catch (e) {}
        }

        function showMessage(text, sub) {
            html.empty().append('<div class="uafix__msg"><div>' + text + '</div>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>');
        }

        /* --- життєвий цикл Lampa --- */

        this.create = function () {
            injectCss();
            self.activity.loader(true);
            html.append(bgA, bgB, shade, content, strip);
            buildContent();

            loadItems(function (list, fresh) {
                if (!alive) return;
                items = list;
                console.log('[uafix] enriching', items.length);
                enrichAll(items, 2, function () {
                    if (!alive || ready) return;
                    try {
                        console.log('[uafix] show first; enriched:', items.filter(function (x) { return x._enriched; }).length);
                        self.activity.loader(false);
                        show(0, 0);
                        self.start();
                        if (fresh) setTimeout(function () { saveCache(items); }, 9000);
                    } catch (e) {
                        console.log('[uafix] ERROR', e && (e.stack || e.message || e));
                        self.activity.loader(false);
                        showMessage('Помилка плагіна: ' + (e && e.message || e));
                    }
                });
            }, function (why) {
                if (!alive) return;
                self.activity.loader(false);
                showMessage('Не вдалося завантажити список із uafix.net',
                    why === 'parse'
                        ? 'Сторінку відкрито, але фільми не розпізнано — структура сайту могла змінитися.'
                        : 'Сайт недоступний напряму. Вкажіть проксі: Lampa.Storage.set("uafix_proxy", "https://…/?url={url}")');
                self.start();
            });
            return this.render();
        };

        this.render = function () { return html; };

        this.start = function () {
            if (Lampa.Activity.active() && Lampa.Activity.active().activity !== self.activity) return;
            Lampa.Controller.add('uafix', {
                toggle: function () {
                    Lampa.Controller.collectionSet(html);
                    focusBtn();
                },
                left: function () {
                    if (btnIdx > 0) { btnIdx--; focusBtn(); startTimer(); }
                    else Lampa.Controller.toggle('menu');
                },
                right: function () {
                    if (btnIdx < btns.length - 1) { btnIdx++; focusBtn(); startTimer(); }
                },
                up: function () { go(-1); },
                down: function () { go(1); },
                enter: function () { $(btns[btnIdx]).trigger('hover:enter'); },
                back: function () { Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('uafix');
            html.off('wheel.uafix').on('wheel.uafix', function (e) {
                var d = (e.originalEvent || e).deltaY;
                if (d) go(d > 0 ? 1 : -1);
            });
            startTimer();
        };

        this.pause = function () { stopTimer(); };
        this.stop = function () { stopTimer(); };
        this.destroy = function () {
            alive = false;
            stopTimer();
            token++;
            html.remove();
            items = [];
        };
    }

    /* ------------------------------------------------------------------ */
    /*  Меню                                                               */
    /* ------------------------------------------------------------------ */

    function addMenu() {
        if ($('.menu .menu__item[data-action="uafix_new"]').length) return;
        var item = $(
            '<li class="menu__item selector" data-action="uafix_new">' +
                '<div class="menu__ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="2"/>' +
                '<path d="M10 9l5 3-5 3V9z" fill="currentColor"/></svg></div>' +
                '<div class="menu__text">Новинки Netflix UA</div>' +
            '</li>'
        );
        item.on('hover:enter', function () {
            Lampa.Activity.push({ url: '', title: 'Новинки Netflix UA', component: 'uafix_new', page: 1 });
        });
        $('.menu .menu__list').eq(0).append(item);
    }

    function init() {
        Lampa.Component.add('uafix_new', Component);
        addMenu();
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') init(); });
})();
