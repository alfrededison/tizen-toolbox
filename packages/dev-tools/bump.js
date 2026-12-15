#!/usr/bin/env node
'use strict';

// Bumps a version everywhere it is recorded. What can be bumped is listed in
// the project's package.json:
//
//   "tbox": { "bump": {
//     "installer": { "label": "Installer", "tag": "v", "dirs": ["apps/installer"], "lock": ["apps/installer"] }
//   } }
//
// In each of `dirs`, whichever of these exist are changed: config.xml (what
// the TV sees), package.json, and the VERSION that service/lib/server.js
// reports. `lock` names the matching package-lock.json entries ("" is the
// project itself). `tag` is the prefix of the release tag.
//
//   tbox-bump installer patch     # 1.0.0 -> 1.0.1
//   tbox-bump installer 1.3.0
//
// Then tag the release: <tag><version>.

const fs = require('fs');
const path = require('path');

const ROOT = require('./lib/root');
const PACKAGE_VERSION = /^ {2}"version": "([^"]+)"/m;

function targets() {
    let pkg;
    try {
        pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    } catch (e) {
        throw new Error(`Cannot read package.json in ${ROOT}: ${e.message}`);
    }
    const list = pkg.tbox && pkg.tbox.bump;
    if (!list || !Object.keys(list).length) throw new Error('package.json has no "tbox.bump" section: nothing to bump');
    return list;
}

function editsFor(target) {
    const edits = [];
    for (const rel of target.dirs || []) {
        const dir = path.join(ROOT, rel);
        const candidates = [
            [path.join(dir, 'config.xml'), /<widget\b[^>]*\bversion="([^"]+)"/],
            [path.join(dir, 'package.json'), PACKAGE_VERSION],
            [path.join(dir, 'service', 'lib', 'server.js'), /^var VERSION = '([^']+)';/m],
        ];
        const found = candidates.filter(([file]) => fs.existsSync(file));
        if (!found.length) throw new Error(`Nothing with a version in ${rel}`);
        for (const [file, re] of found) edits.push(textEdit(file, re));
    }
    if (target.lock && target.lock.length) edits.push(lockEdit(path.join(ROOT, 'package-lock.json'), target.lock));
    return edits;
}

// Tizen widget versions are x.y.z with x, y <= 255 and z <= 65535.
const LIMITS = [255, 255, 65535];

function parse(v) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v || '');
    if (!m) return null;
    const parts = m.slice(1).map(Number);
    return parts.every((n, i) => n <= LIMITS[i]) ? parts : null;
}

function next(current, arg) {
    const [major, minor, patch] = parse(current);
    if (arg === 'major') return `${major + 1}.0.0`;
    if (arg === 'minor') return `${major}.${minor + 1}.0`;
    if (arg === 'patch') return `${major}.${minor}.${patch + 1}`;
    return arg;
}

// Replaces the single match of `re` (whose group 1 is the version) in `file`.
function textEdit(file, re) {
    const text = fs.readFileSync(file, 'utf8');
    const matches = text.match(new RegExp(re.source, re.flags + 'g')) || [];
    if (matches.length !== 1) throw new Error(`Expected one version in ${path.relative(ROOT, file)}, found ${matches.length}`);
    return {
        file,
        current: re.exec(text)[1],
        apply: (v) => text.replace(re, (whole, old) => whole.replace(old, v)),
    };
}

// One edit for all the entries, since they share the file.
function lockEdit(file, keys) {
    const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entries = keys.map((key) => {
        const entry = lock.packages && lock.packages[key];
        if (!entry) throw new Error(`No "${key}" entry in package-lock.json`);
        return entry;
    });
    const versions = entries.map((e) => e.version);
    if (keys.includes('')) versions.push(lock.version);
    const distinct = versions.filter((v, i) => versions.indexOf(v) === i);
    return {
        file,
        current: distinct.length === 1 ? distinct[0] : distinct.join(' / '),
        apply: (v) => {
            for (const entry of entries) entry.version = v;
            if (keys.includes('')) lock.version = v;
            return JSON.stringify(lock, null, 2) + '\n';
        },
    };
}

function main() {
    const [name, arg] = process.argv.slice(2);
    const all = targets();
    const target = all[name];
    if (!target || !arg) {
        console.error(`Usage: tbox-bump <${Object.keys(all).join('|')}> <patch|minor|major|x.y.z>`);
        process.exit(2);
    }
    const edits = editsFor(target);

    const current = edits[0].current;
    const mismatched = edits.filter((e) => e.current !== current);
    if (mismatched.length) {
        throw new Error('Versions are out of sync:\n' +
            edits.map((e) => `  ${path.relative(ROOT, e.file)}: ${e.current}`).join('\n'));
    }
    if (!parse(current)) throw new Error(`Current version ${current} is not x.y.z`);

    const version = next(current, arg);
    if (!parse(version)) throw new Error(`Invalid version "${arg}": use patch, minor, major or x.y.z (max 255.255.65535)`);
    if (version === current) throw new Error(`Already at ${current}`);

    // Compute every file before writing any, so a failure leaves nothing half-bumped.
    const outputs = edits.map((e) => [e.file, e.apply(version)]);
    for (const [file, text] of outputs) fs.writeFileSync(file, text);
    const tag = (target.tag || 'v') + version;
    console.log(`${target.label || name} ${current} -> ${version}`);
    console.log(`Release it: commit, merge to main, then  git tag ${tag} && git push origin ${tag}`);
}

try {
    main();
} catch (err) {
    console.error(err.message);
    process.exit(1);
}
