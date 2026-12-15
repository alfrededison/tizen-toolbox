#!/usr/bin/env node
'use strict';

// Packs the packages that other repos depend on (tizen-ytmod, for one) into
// dist/packages/<name>.tgz. A `packages-v<version>` release carries these
// files, and the other repo names them in its package.json:
//
//   "@tizen-toolbox/sdb-core": "https://github.com/<owner>/tizen-toolbox/releases/download/packages-v1.0.0/sdb-core.tgz"
//
// The file names have no version on purpose: the tag in the address is the
// version, so moving to a new release is a change of tag only.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'packages');
const PACKAGES = ['sdb-core', 'fetch-lite', 'dev-tools'];

const rootVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const name of PACKAGES) {
    const dir = path.join(ROOT, 'packages', name);
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (version !== rootVersion) {
        console.error(`packages/${name} is ${version} but the release (package.json) is ${rootVersion}: run npm run bump:packages`);
        process.exit(1);
    }
    const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', OUT], { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' }));
    const file = path.join(OUT, name + '.tgz');
    fs.renameSync(path.join(OUT, path.basename(filename)), file);
    console.log(`${name} ${version} -> ${path.relative(ROOT, file)} (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
}
