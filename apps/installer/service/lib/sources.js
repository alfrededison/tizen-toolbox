'use strict';

// The GitHub releases apps were installed from, so they can be checked for a
// newer release later. One source per package id, kept as JSON in the app's
// private data folder; without a folder they last until the service restarts.
//
// A source: { id (package id), spec ("owner/repo" or "owner/repo:part", as it
// was typed), repo, asset (file name installed), tag (release installed),
// name, version, installedAt, latest: { tag, asset, checkedAt } | null,
// checkError }. "pending" holds an install that is still running (see server.js).

var fs = require('fs');

function createSourceStore(file) {
    var list = null;

    function all() {
        if (list) return list;
        list = [];
        if (file && fs.existsSync(file)) {
            try {
                var saved = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (Array.isArray(saved)) {
                    list = saved.filter(function (s) { return s && typeof s.id === 'string' && typeof s.spec === 'string'; });
                }
            } catch (e) { /* unreadable: start empty */ }
        }
        return list;
    }

    // Written beside the file and renamed, so a power cut can't leave half a file.
    function write() {
        if (!file) return;
        try {
            fs.writeFileSync(file + '.tmp', JSON.stringify(all(), null, 2));
            fs.renameSync(file + '.tmp', file);
        } catch (e) { /* kept in memory only */ }
    }

    function indexOf(id) {
        var l = all();
        for (var i = 0; i < l.length; i++) if (l[i].id === id) return i;
        return -1;
    }

    function get(id) {
        var i = indexOf(id);
        return i === -1 ? null : all()[i];
    }

    function put(source) {
        var i = indexOf(source.id);
        if (i === -1) all().push(source);
        else all()[i] = source;
        write();
        return source;
    }

    function remove(id) {
        var i = indexOf(id);
        if (i === -1) return false;
        all().splice(i, 1);
        write();
        return true;
    }

    return { file: file || null, all: all, get: get, put: put, remove: remove, write: write };
}

module.exports = { createSourceStore: createSourceStore };
