'use strict';

// The project these tools work on. Everything they read and write (apps/ or
// config.xml, certs/, build/, dist/, .tvrc.json) is relative to it, so the
// same tools serve every repo that installs this package.
//
// It is the folder the command was started in, or the one above it that is
// the project: `npm run` starts commands in the right place, but
// `npx tbox-build` from a subfolder does not. (lib/root.js uses TBOX_ROOT
// instead when that is set.) Going up, the
// first folder whose package.json has a "tbox" section wins; a project
// without one is the nearest folder with a package.json next to a config.xml
// or an apps/ folder. (In that order, so that an app inside apps/, which has
// both files itself, is not taken for the whole project.)

const fs = require('fs');
const path = require('path');

function ancestors(dir) {
    const out = [];
    for (let d = path.resolve(dir); ; d = path.dirname(d)) {
        out.push(d);
        if (path.dirname(d) === d) return out;
    }
}

function readPackage(dir) {
    try {
        return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch (e) {
        return null;
    }
}

function findRoot(start) {
    const dirs = ancestors(start);
    const configured = dirs.find((d) => { const pkg = readPackage(d); return !!(pkg && pkg.tbox); });
    if (configured) return configured;
    const shaped = dirs.find((d) => readPackage(d) && (fs.existsSync(path.join(d, 'config.xml')) || fs.existsSync(path.join(d, 'apps'))));
    return shaped || path.resolve(start);
}

module.exports = findRoot;
