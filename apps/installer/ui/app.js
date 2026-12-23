/* TV UI of the Installer. Plain ES5 so it runs on every Tizen web engine. */
(function () {
    'use strict';

    var API = 'http://127.0.0.1:8093';
    var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27 };

    var apps = [];
    var focusIndex = 0;
    var sources = null; // apps installed from GitHub releases; null until loaded
    var sourcesError = '';
    var sourceIndex = -1; // -1: the Check for updates button above the list
    var pane = 'apps'; // the list the remote moves in: 'apps' or 'sources'
    var actionMode = false;
    var actionIndex = 0;
    var confirmUninstall = false;
    var sourcesBusy = false; // a check for updates or an update is running
    var ownId = null; // the Installer's own package id
    var lanUrl = '';
    var serviceOk = false;
    // The service sends the PIN only to requests without an Origin header, as
    // the TV UI's are; it goes back with every request in case some of ours
    // (e.g. POSTs) carry an Origin and so need it.
    var pin = '';

    function $(id) { return document.getElementById(id); }

    function request(method, path, body, cb) {
        var xhr = new XMLHttpRequest();
        xhr.open(method, API + path, true);
        // Opening an app may take up to 30 s and uninstalling longer; status polls stay short.
        // Checking asks GitHub about each source in turn, and updating downloads, signs and installs.
        xhr.timeout = /\/sources\/(check|update)$/.test(path) ? 900000 : method === 'POST' ? 120000 : 15000;
        if (body) xhr.setRequestHeader('Content-Type', 'application/json');
        if (pin) xhr.setRequestHeader('X-PIN', pin);
        xhr.onload = function () {
            var data = null;
            try { data = JSON.parse(xhr.responseText); } catch (e) { data = {}; }
            if (xhr.status >= 200 && xhr.status < 300) cb(null, data);
            else cb(new Error(data.error || ('HTTP ' + xhr.status)), data);
        };
        xhr.onerror = function () { cb(new Error('Service not reachable')); };
        xhr.ontimeout = function () { cb(new Error('Service timed out')); };
        xhr.send(body ? JSON.stringify(body) : null);
    }

    // ---- service bootstrap -------------------------------------------------

    function startService() {
        if (typeof tizen === 'undefined') return;
        try {
            var pkgId = tizen.application.getCurrentApplication().appInfo.packageId;
            tizen.application.launchAppControl(
                new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service'),
                pkgId + '.InstallerService',
                function () { },
                function (e) { showLocalLog('Could not start the service: ' + e.message); }
            );
        } catch (e) {
            showLocalLog('Could not start the service: ' + e.message);
        }
    }

    function registerKeys() {
        if (typeof tizen === 'undefined' || !tizen.tvinputdevice) return;
        var keys = ['ColorF0Red', 'ColorF1Green'];
        for (var i = 0; i < keys.length; i++) {
            try { tizen.tvinputdevice.registerKey(keys[i]); } catch (e) { /* ignore */ }
        }
    }

    // ---- rendering -----------------------------------------------------------

    var localLog = [];
    function showLocalLog(msg) {
        localLog.push(msg);
        if (!serviceOk) $('log').textContent = localLog.join('\n');
    }

    function badge(ok, text) {
        return '<span class="' + (ok ? 'ok' : 'bad') + '">' + (ok ? '✓ ' : '✗ ') + text + '</span>';
    }

    function esc(s) {
        return String(s === null || s === undefined ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function renderStatus(s) {
        var d = s.devInfo || {};
        $('ver').textContent = 'v' + s.version + (s.platformVersion ? ' · Tizen ' + s.platformVersion : '') + (s.duid ? ' · DUID ' + s.duid : '');
        var sig = s.signing || {};
        $('checks').innerHTML =
            badge(true, 'Service') +
            badge(!!d.devModeEnabled, 'Developer mode') +
            badge(!!d.hostIsLocal, 'Host 127.0.0.1') +
            badge(sig.configured && !sig.error && sig.coversThisTv !== false && sig.matchesInstaller !== false,
                !sig.configured ? 'No signing certificate' : sig.error ? 'Certificate error' :
                    sig.coversThisTv === false ? 'Certificate not for this TV' :
                    sig.matchesInstaller === false ? 'Not the Installer\'s certificate' : 'Signing: ' + esc(sig.name));
        $('lanUrl').textContent = s.lanUrl || 'TV IP unknown';
        lanUrl = s.lanUrl || '';
        ownId = s.ownPackageId;
        if (s.pin) pin = s.pin;
        $('pin').textContent = s.pin || '······';

        var setup = '';
        if (s.devInfoError) {
            setup = 'Cannot read TV settings: ' + esc(s.devInfoError);
        } else if (!d.devModeEnabled || !d.hostIsLocal) {
            setup = 'Installing needs Developer Mode with Host PC IP <b>127.0.0.1</b>.<br>' +
                'Open <b>Apps</b>, press <b>1 2 3 4 5</b>, turn Developer Mode ON, set Host PC IP to 127.0.0.1, then restart the TV ' +
                '(hold the power button until the logo appears).';
        }
        $('setupText').innerHTML = setup;
        $('setup').className = setup ? '' : 'hidden';

        var lines = [];
        for (var i = 0; i < s.log.length; i++) lines.push(s.log[i].t.slice(11, 19) + '  ' + s.log[i].msg);
        var logEl = $('log');
        lines = lines.slice(-9);
        logEl.textContent = lines.join('\n');
        // Drop the oldest lines until the newest fit: long ones wrap, and the font differs per TV.
        while (lines.length > 1 && logEl.scrollHeight > logEl.clientHeight) {
            lines.shift();
            logEl.textContent = lines.join('\n');
        }
    }

    function renderApps() {
        var box = $('apps');
        if (!apps.length) {
            box.innerHTML = '<div class="appRow">No apps listed yet</div>';
            renderActions();
            return;
        }
        var html = '';
        for (var i = 0; i < apps.length; i++) {
            var a = apps[i];
            // While the action bar is open the bar gets the strong highlight, the row a muted one.
            var cls = pane !== 'apps' || i !== focusIndex ? '' : actionMode ? ' picked' : ' focus';
            html += '<div class="appRow' + cls + '">' +
                '<span class="name">' + esc(a.name) + '<span class="id">' + esc(a.id) + '</span></span>' +
                '<span class="ver">' + esc(a.version) + '</span></div>';
        }
        box.innerHTML = html;
        renderActions();
        scrollToFocus(box, focusIndex);
    }

    function sourceState(s) {
        if (s.checkError) return { cls: 'bad', text: 'could not be checked' };
        if (s.installed === false) return { cls: 'bad', text: 'no longer on the TV' };
        if (s.updateAvailable) return { cls: 'new', text: s.latest.tag + ' available' };
        if (!s.latest) return { cls: '', text: 'not checked' };
        return { cls: 'ok', text: 'up to date' };
    }

    // What OK offers for a source, if anything: an app that is gone is installed
    // again rather than updated.
    function sourceActs(s) {
        if (s.installed !== false && !s.updateAvailable) return [];
        return [{ act: 'update', text: s.installed === false ? 'Install' : 'Update' }, { act: 'cancel', text: 'Cancel' }];
    }

    function renderCheckButton() {
        $('checkUpdates').className = 'btn' + (pane === 'sources' && sourceIndex === -1 ? ' focus' : '') +
            (sourcesBusy || !sources || !sources.length ? ' off' : '');
    }

    function renderSourceActions() {
        var open = actionMode && pane === 'sources';
        var html = '';
        if (open) {
            var acts = sourceActs(sources[sourceIndex]);
            for (var i = 0; i < acts.length; i++) {
                html += '<span class="btn' + (i === actionIndex ? ' focus' : '') + '">' + acts[i].text + '</span>';
            }
        }
        $('sourceActions').innerHTML = html;
        $('sourceActions').className = open ? 'actions' : 'actions hidden';
    }

    function renderSources() {
        var box = $('sources');
        renderCheckButton();
        if (!sources || !sources.length) {
            box.innerHTML = '<div class="appRow none">' + (sources
                ? 'None yet. Apps installed from owner/repo on the browser page are listed here.'
                : sourcesError ? 'Could not load the list: ' + esc(sourcesError) : 'Loading…') + '</div>';
            renderSourceActions();
            return;
        }
        var html = '';
        for (var i = 0; i < sources.length; i++) {
            var s = sources[i];
            var st = sourceState(s);
            html += '<div class="appRow sourceRow' + (pane !== 'sources' || i !== sourceIndex ? '' : actionMode ? ' picked' : ' focus') + '">' +
                '<div class="line"><span class="name">' + esc(s.name || s.id) + '</span><span class="ver">' + esc(s.tag) + '</span></div>' +
                '<div class="line"><span class="id spec">' + esc(s.spec) + '</span><span class="state ' + st.cls + '">' + esc(st.text) + '</span></div></div>';
        }
        box.innerHTML = html;
        renderSourceActions();
        scrollToFocus(box, sourceIndex);
    }

    // Keeps the focused row inside the list box (its height depends on the setup
    // warning and the action bar), with one neighbouring row visible when possible.
    function scrollToFocus(box, index) {
        var row = box.children[index];
        if (!row) return;
        var pad = row.offsetHeight;
        var top = row.offsetTop - pad;
        var bottom = row.offsetTop + row.offsetHeight + pad;
        if (top < box.scrollTop) box.scrollTop = Math.max(0, top);
        else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
    }

    // One line under a list for what its actions are doing and how it went.
    var noticeTimers = {};
    function showNotice(id, text, kind) {
        var el = $(id);
        el.textContent = text;
        el.className = 'notice ' + (text ? kind || '' : 'hidden');
        clearTimeout(noticeTimers[id]);
        if (kind === 'ok') noticeTimers[id] = setTimeout(function () { el.className = 'notice hidden'; }, 8000);
    }

    function notice(text, kind) { showNotice('notice', text, kind); }

    function sourceNotice(text, kind) {
        showNotice('sourceNotice', text, kind);
        // The notice takes room from the list.
        if (sources && sources.length) scrollToFocus($('sources'), sourceIndex);
    }

    function renderActions() {
        var bar = $('actions');
        bar.className = actionMode && pane === 'apps' ? 'actions' : 'actions hidden';
        var btns = bar.getElementsByClassName('btn');
        for (var i = 0; i < btns.length; i++) {
            btns[i].className = 'btn' + (btns[i].getAttribute('data-act') === 'uninstall' ? ' danger' : '') + (i === actionIndex ? ' focus' : '');
            if (btns[i].getAttribute('data-act') === 'uninstall') {
                btns[i].textContent = confirmUninstall ? 'Press OK again to uninstall' : 'Uninstall';
            }
        }
    }

    // ---- data ------------------------------------------------------------------

    function pollStatus() {
        request('GET', '/api/status', null, function (err, s) {
            if (err) {
                serviceOk = false;
                $('checks').innerHTML = badge(false, 'Service starting…');
                return;
            }
            var first = !serviceOk;
            serviceOk = true;
            renderStatus(s);
            if (first) loadLists();
        });
    }

    function loadApps() {
        request('GET', '/api/apps', null, function (err, data) {
            if (err) return;
            var keepId = apps[focusIndex] && apps[focusIndex].id;
            apps = data.apps || [];
            focusIndex = 0;
            var kept = false;
            for (var i = 0; i < apps.length; i++) if (apps[i].id === keepId) { focusIndex = i; kept = true; }
            // The action bar was for an app that is gone: don't let it act on another one.
            if (!kept && pane === 'apps') { actionMode = false; confirmUninstall = false; }
            renderApps();
        });
    }

    function loadSources() {
        request('GET', '/api/sources', null, function (err, data) {
            if (err) {
                // A list already shown stays; the next poll tries again.
                sourcesError = err.message;
                if (!sources) renderSources();
                return;
            }
            setSources(data.sources || []);
        });
    }

    function setSources(list) {
        var kept = sources && sources[sourceIndex];
        var open = actionMode && pane === 'sources';
        var act = open ? sourceActs(kept)[actionIndex].act : null;
        sources = list;
        if (sourceIndex !== -1) sourceIndex = 0;
        var found = false;
        for (var i = 0; i < sources.length; i++) if (kept && sources[i].id === kept.id) { sourceIndex = i; found = true; }
        if (open) {
            // The buttons depend on the source's state: stay on the same one, or
            // close the bar when it or its app is gone.
            actionMode = false;
            var acts = found ? sourceActs(sources[sourceIndex]) : [];
            for (var j = 0; j < acts.length; j++) if (acts[j].act === act) { actionIndex = j; actionMode = true; }
            if (!actionMode) sourceNotice('');
        }
        if (!sources.length) sourceIndex = -1;
        if (!sources.length && pane === 'sources') switchPane('apps');
        else renderSources();
    }

    function loadLists() {
        loadApps();
        loadSources();
    }

    function switchPane(to) {
        pane = to;
        renderApps();
        renderSources();
    }

    // OK in the GitHub list.
    function pressSource() {
        // Its notice says what is running; one at a time.
        if (sourcesBusy) return;
        if (sourceIndex === -1) return checkSources();
        var s = sources[sourceIndex];
        if (!sourceActs(s).length) {
            // Nothing to install: say why.
            var name = s.name || s.id;
            if (s.checkError) return sourceNotice(name + ' could not be checked: ' + s.checkError, 'bad');
            return sourceNotice(name + ': ' + sourceState(s).text, 'ok');
        }
        actionMode = true;
        actionIndex = 0;
        sourceNotice(s.id === ownId && s.updateAvailable ? 'Updating TV Installer closes this app. Open it again afterwards.' : '');
        renderSources();
    }

    function doSourceAction(act) {
        var s = sources[sourceIndex];
        actionMode = false;
        sourceNotice('');
        renderSources();
        if (act === 'update') updateSource(s);
    }

    function checkSources() {
        sourcesBusy = true;
        renderCheckButton();
        sourceNotice('Asking GitHub for new releases…');
        request('POST', '/api/sources/check', null, function (err, data) {
            sourcesBusy = false;
            renderCheckButton();
            if (err) return sourceNotice('Could not check for updates: ' + err.message, 'bad');
            var updates = 0;
            var failed = 0;
            for (var i = 0; i < data.sources.length; i++) {
                if (data.sources[i].updateAvailable) updates++;
                if (data.sources[i].checkError) failed++;
            }
            setSources(data.sources);
            sourceNotice((updates ? updates + (updates === 1 ? ' update' : ' updates') + ' available' : failed ? 'No updates found' : 'Everything is up to date') +
                (failed ? ', ' + failed + ' could not be checked' : ''), failed ? 'bad' : 'ok');
        });
    }

    function updateSource(s) {
        var name = s.name || s.id;
        var gone = s.installed === false;
        sourcesBusy = true;
        renderCheckButton();
        sourceNotice((gone ? 'Installing ' : 'Updating ') + name + '…');
        request('POST', '/api/sources/update', { id: s.id }, function (err, data) {
            sourcesBusy = false;
            renderCheckButton();
            if (err && data && data.code === 'CHOOSE_PACKAGE') {
                sourceNotice('Release ' + data.tag + ' of ' + name + ' has several packages. Choose one on the browser page' + (lanUrl ? ', ' + lanUrl : '') + '.', 'bad');
            } else if (err && !data && s.id === ownId) {
                // No answer at all: the service stops when its own package is replaced.
                sourceNotice('The Installer is being replaced. Close this app and open it again to see its version.');
            } else if (err || !data.ok) {
                sourceNotice('Could not ' + (gone ? 'install ' : 'update ') + name + ': ' + (err ? err.message : data.error + (data.hint ? '. ' + data.hint : '')), 'bad');
            } else {
                sourceNotice((gone ? 'Installed ' : 'Updated ') + name + (data.version ? (gone ? ' ' : ' to ') + data.version : ''), 'ok');
            }
            loadLists();
        });
    }

    function doAction(act) {
        var app = apps[focusIndex];
        if (!app) return;
        if (act === 'cancel') {
            actionMode = false;
            confirmUninstall = false;
            return renderApps();
        }
        if (act === 'launch') {
            actionMode = false;
            renderApps();
            notice('Opening ' + app.name + '…');
            return request('POST', '/api/launch', { appId: app.id }, function (err) {
                if (err) notice('Could not open ' + app.name + ': ' + err.message, 'bad');
                else notice('Opened ' + app.name, 'ok');
            });
        }
        if (act === 'uninstall') {
            if (!confirmUninstall) {
                confirmUninstall = true;
                return renderActions();
            }
            confirmUninstall = false;
            actionMode = false;
            renderApps();
            notice('Uninstalling ' + app.name + '…');
            request('POST', '/api/uninstall', { appId: app.id }, function (err, data) {
                if (err || !data.ok) notice('Could not uninstall ' + app.name + ': ' + (err ? err.message : data.error), 'bad');
                else notice('Uninstalled ' + app.name, 'ok');
                loadLists();
            });
        }
    }

    // ---- keys --------------------------------------------------------------------

    document.addEventListener('keydown', function (e) {
        var k = e.keyCode;
        if (k === KEY.BACK || k === KEY.ESC) {
            e.preventDefault();
            if (actionMode && pane === 'sources') return doSourceAction('cancel');
            if (actionMode) { actionMode = false; confirmUninstall = false; return renderApps(); }
            try { tizen.application.getCurrentApplication().exit(); } catch (err) { /* desktop */ }
            return;
        }
        if (actionMode && pane === 'sources') {
            var acts = sourceActs(sources[sourceIndex]);
            if (k === KEY.LEFT) actionIndex = Math.max(0, actionIndex - 1);
            else if (k === KEY.RIGHT) actionIndex = Math.min(acts.length - 1, actionIndex + 1);
            else if (k === KEY.ENTER) return doSourceAction(acts[actionIndex].act);
            else return;
            return renderSourceActions();
        }
        if (actionMode) {
            if (k === KEY.LEFT) actionIndex = Math.max(0, actionIndex - 1);
            else if (k === KEY.RIGHT) actionIndex = Math.min(2, actionIndex + 1);
            else if (k === KEY.ENTER) {
                return doAction($('actions').getElementsByClassName('btn')[actionIndex].getAttribute('data-act'));
            } else return;
            if (actionIndex !== 1) confirmUninstall = false;
            return renderActions();
        }
        if (k === KEY.LEFT) return switchPane('apps');
        if (k === KEY.RIGHT) {
            if (sources && sources.length) switchPane('sources');
            return;
        }
        if (pane === 'sources') {
            if (k === KEY.UP) sourceIndex = Math.max(-1, sourceIndex - 1);
            else if (k === KEY.DOWN) sourceIndex = Math.min(sources.length - 1, sourceIndex + 1);
            else if (k === KEY.ENTER) return pressSource();
            else return;
            return renderSources();
        }
        if (k === KEY.UP) focusIndex = Math.max(0, focusIndex - 1);
        else if (k === KEY.DOWN) focusIndex = Math.min(apps.length - 1, focusIndex + 1);
        else if (k === KEY.ENTER && apps.length) { actionMode = true; actionIndex = 0; confirmUninstall = false; }
        else return;
        renderApps();
    });

    registerKeys();
    renderSources();
    startService();
    pollStatus();
    setInterval(pollStatus, 1500);
    setInterval(loadLists, 15000);
})();
