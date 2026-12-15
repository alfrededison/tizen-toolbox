'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const findRoot = require('../packages/dev-tools/lib/find-root');

const TOOLS = path.join(__dirname, '../packages/dev-tools');

function project(files) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tbox-')));
    for (const [name, content] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
    }
    return dir;
}

const run = (tool, args, cwd, env = {}) => execFileSync(process.execPath, [path.join(TOOLS, tool), ...args], { cwd, encoding: 'utf8', env: Object.assign({}, process.env, { TBOX_ROOT: '' }, env) });

test('the project is found from any folder inside it', () => {
    // Several apps: an app has a package.json and a config.xml of its own, but is not the project.
    const multi = project({
        'package.json': { name: 'multi', tbox: { bump: {} } },
        'apps/one/package.json': { name: 'one' },
        'apps/one/config.xml': '<widget version="1.0.0"/>',
        'apps/one/service/lib/x.js': ''
    });
    for (const sub of ['', 'apps', 'apps/one', 'apps/one/service/lib']) assert.strictEqual(findRoot(path.join(multi, sub)), multi, sub);

    // One app, no "tbox" section: the folder with package.json next to config.xml.
    const single = project({ 'package.json': { name: 'single' }, 'config.xml': '<widget version="1.0.0"/>', 'service/lib/x.js': '' });
    assert.strictEqual(findRoot(path.join(single, 'service/lib')), single);

    // Several apps, no "tbox" section: the nearest such folder is the app, so say where the project is.
    const bare = project({ 'package.json': { name: 'bare' }, 'apps/one/package.json': { name: 'one' }, 'apps/one/config.xml': '' });
    assert.strictEqual(findRoot(path.join(bare, 'apps')), bare);

    // Nothing recognisable: where the command was started.
    const nothing = project({ 'notes.txt': '' });
    assert.strictEqual(findRoot(nothing), nothing);
});

test('bump: every place a version is kept moves together, from a subfolder too, or nothing is written', () => {
    const lock = { name: 'app', version: '0.1.2', packages: { '': { name: 'app', version: '0.1.2' }, 'modules/extra': { version: '0.1.0' } } };
    const dir = project({
        'package.json': { name: 'app', version: '0.1.2', tbox: { app: 'app', bump: {
            app: { label: 'App', tag: 'v', dirs: ['.'], lock: [''] },
            extra: { label: 'Extra', tag: 'extra-v', dirs: ['modules/extra'] }
        } } },
        'package-lock.json': lock,
        'config.xml': '<widget xmlns:tizen="x" id="y" version="0.1.2">\n<tizen:application required_version="3.0"/>\n</widget>\n',
        'service/lib/server.js': "var VERSION = '0.1.2';\n",
        'modules/extra/package.json': { name: 'extra', version: '0.1.0' }
    });
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

    assert.match(run('bump.js', ['app', 'minor'], path.join(dir, 'service/lib')), /App 0\.1\.2 -> 0\.2\.0[\s\S]*git tag v0\.2\.0/);
    assert.match(read('config.xml'), /version="0\.2\.0">/);
    assert.match(read('config.xml'), /required_version="3\.0"/, 'only the widget version');
    assert.strictEqual(JSON.parse(read('package.json')).version, '0.2.0');
    assert.strictEqual(read('service/lib/server.js'), "var VERSION = '0.2.0';\n");
    const after = JSON.parse(read('package-lock.json'));
    assert.deepStrictEqual([after.version, after.packages[''].version, after.packages['modules/extra'].version], ['0.2.0', '0.2.0', '0.1.0']);

    assert.match(run('bump.js', ['extra', '0.1.1'], dir), /Extra 0\.1\.0 -> 0\.1\.1[\s\S]*git tag extra-v0\.1\.1/);
    assert.strictEqual(JSON.parse(read('modules/extra/package.json')).version, '0.1.1');
    assert.strictEqual(JSON.parse(read('package.json')).version, '0.2.0', 'the app is untouched');

    // Out of sync: refused, and nothing changes.
    fs.writeFileSync(path.join(dir, 'service/lib/server.js'), "var VERSION = '9.9.9';\n");
    assert.throws(() => run('bump.js', ['app', 'patch'], dir), /out of sync/);
    assert.strictEqual(JSON.parse(read('package.json')).version, '0.2.0');
    assert.throws(() => run('bump.js', ['nope', 'patch'], dir), /Usage: tbox-bump <app\|extra>/);
});

test('TBOX_ROOT names the project when it is not where the command runs', () => {
    const dir = project({ 'package.json': { name: 'elsewhere', version: '1.0.0', tbox: { bump: { it: { dirs: ['.'] } } } } });
    assert.match(run('bump.js', ['it', 'patch'], os.tmpdir(), { TBOX_ROOT: dir }), /it 1\.0\.0 -> 1\.0\.1/);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.0.1');
});
