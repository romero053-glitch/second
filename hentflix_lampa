(function () {
    'use strict';

    var pluginName = 'hentflix_lampa';
    var siteUrl = 'https://v4.hentflix.org/';

    function register() {
        if (!window.Lampa || !Lampa.Component || window.__hentflixLampaReady) return;
        window.__hentflixLampaReady = true;

        Lampa.Component.add(pluginName, function () {
            var html = document.createElement('div');
            html.className = 'hentflix-lampa-view';
            html.style.cssText = 'position:absolute;inset:0;background:#101014;overflow:hidden;';

            var iframe = document.createElement('iframe');
            iframe.src = siteUrl;
            iframe.title = 'Hentflix';
            iframe.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
            iframe.setAttribute('allowfullscreen', '');
            iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            iframe.style.cssText = 'display:block;width:100%;height:100%;border:0;background:#101014;';
            html.appendChild(iframe);

            this.create = function () {
                this.activity.loader(false);
                this.activity.toggle();
                return this.render();
            };

            this.render = function () {
                return html;
            };

            this.start = function () {
                Lampa.Controller.add('content', {
                    toggle: function () {
                        try { iframe.focus(); iframe.contentWindow.focus(); } catch (e) {}
                    },
                    back: function () {
                        Lampa.Activity.backward();
                    }
                });
                Lampa.Controller.toggle('content');
                try { iframe.focus(); iframe.contentWindow.focus(); } catch (e) {}
            };

            this.pause = function () {};

            this.destroy = function () {
                iframe.src = 'about:blank';
                html.remove();
            };
        });

        function addMenuItem() {
            var list = document.querySelector('.menu .menu__list');
            if (!list || list.querySelector('[data-action="' + pluginName + '"]')) return;

            var item = document.createElement('li');
            item.className = 'menu__item selector';
            item.setAttribute('data-action', pluginName);
            item.innerHTML =
                '<div class="menu__ico">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="24" height="24">' +
                        '<circle cx="12" cy="12" r="9"></circle>' +
                        '<path d="M9 9h6l-3 6z"></path>' +
                    '</svg>' +
                '</div>' +
                '<div class="menu__text">Hentflix</div>';

            $(item).on('hover:enter', function () {
                Lampa.Activity.push({
                    url: '',
                    title: 'Hentflix',
                    component: pluginName
                });
            });

            list.appendChild(item);
        }

        if (window.appready) addMenuItem();
        else Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') addMenuItem();
        });
    }

    if (window.appready) register();
    else if (window.Lampa && Lampa.Listener) {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') register();
        });
    } else {
        var timer = setInterval(function () {
            if (window.Lampa && Lampa.Listener) {
                clearInterval(timer);
                register();
            }
        }, 300);
        setTimeout(function () { clearInterval(timer); }, 30000);
    }
})();




