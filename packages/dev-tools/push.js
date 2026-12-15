#!/usr/bin/env node
'use strict';

// Sends a .wgt/.tpk to the TV Installer over the LAN.
//
//   npm run push -- dist/app.wgt --tv 192.168.1.20 --pin 123456
//   npm run push -- --url owner/repo          # TV downloads the latest GitHub release (asks which package if it has several)
//   npm run push -- --updates                 # check the apps installed from GitHub for newer releases
//   npm run push -- --cert                    # upload certs/ so the TV signs every install
//
// --tv and --pin can also come from TV_HOST / TV_PIN, or from .tvrc.json
// (created on first successful push, git-ignored).

const fs = require('fs');
const path = require('path');
const http = require('http');
const readline = require('readline');

const ROOT = require('./lib/root');
const RC = path.join(ROOT, '.tvrc.json');
const { signingConfig } = require('./lib/sign');
// The same owner/repo[:name] syntax the Installer accepts. A peer dependency:
// every project that uses these tools has it (as a workspace or a dependency).
const { RELEASE_SPEC_RE } = require('@tizen-toolbox/fetch-lite');

function parseArgs(argv) {
    const out = { files: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--tv') out.tv = argv[++i];
        else if (a === '--pin') out.pin = argv[++i];
        else if (a === '--url') out.url = argv[++i];
        else if (a === '--force') out.force = true;
        else if (a === '--cert') out.cert = true;
        else if (a === '--updates') out.updates = true;
        else out.files.push(a);
    }
    return out;
}

function request(opts, body) {
    return new Promise((resolve, reject) => {
        const req = http.request(Object.assign({ agent: false }, opts), (res) => {
            let s = '';
            res.on('data', (c) => (s += c));
            res.on('end', () => {
                let json = {};
                try { json = JSON.parse(s); } catch (e) { /* ignore */ }
                resolve({ status: res.statusCode, body: json });
            });
        });
        req.on('error', reject);
        req.setTimeout(240000, () => req.destroy(new Error('Timed out talking to the TV')));
        if (body) req.write(body);
        req.end();
    });
}

function sizeText(bytes) {
    if (!bytes) return '';
    return bytes >= 1048576 ? `(${(bytes / 1048576).toFixed(1)} MB)` : `(${Math.max(1, Math.round(bytes / 1024))} KB)`;
}

// The release has several packages and the TV installed none. Lists them and
// asks which one; resolves the chosen one, or null when there is nobody to ask
// or no choice was made.
async function choosePackage(body) {
    console.log(`Release ${body.tag} of ${body.repo} has ${body.choices.length} packages:`);
    body.choices.forEach((c, i) => console.log(`  ${i + 1}) ${c.name}  ${sizeText(c.size)}`));
    if (!process.stdin.isTTY) {
        // owner/repo:name only takes names made of letters, digits, "_", "." and "-".
        if (body.choices.every((c) => RELEASE_SPEC_RE.test(`${body.repo}:${c.name}`))) {
            console.error(`Choose one with --url ${body.repo}:<file name>`);
        } else {
            console.error('Choose one with --url <its address>:');
            body.choices.forEach((c) => console.error(`  ${c.url}`));
        }
        return null;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((resolve) => {
        // Ctrl-D or Ctrl-C closes the prompt without an answer: same as Enter.
        rl.once('close', () => resolve(''));
        rl.question(`Install which one? [1-${body.choices.length}, Enter to cancel] `, resolve);
    });
    rl.close();
    const choice = /^\d+$/.test(answer.trim()) ? body.choices[Number(answer.trim()) - 1] : null;
    if (!choice) console.error('Nothing installed.');
    return choice || null;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    let rc = {};
    try { rc = JSON.parse(fs.readFileSync(RC, 'utf8')); } catch (e) { /* none yet */ }
    const tv = args.tv || process.env.TV_HOST || rc.tv;
    const pin = args.pin || process.env.TV_PIN || rc.pin;
    if (!tv || !pin) {
        console.error('Usage: npm run push -- <file.wgt> --tv <TV IP> --pin <PIN shown on the TV>');
        process.exit(2);
    }
    const [host, port] = tv.includes(':') ? tv.split(':') : [tv, '8093'];
    const q = args.force ? '?force=1' : '';

    let res;
    if (args.updates) {
        console.log(`Asking ${host}:${port} to check its GitHub sources for updates ...`);
        res = await request({ host, port, method: 'POST', path: '/api/sources/check', headers: { 'X-PIN': pin } });
        if (res.status === 200) {
            const list = res.body.sources;
            if (!list.length) console.log('Nothing was installed from a GitHub release yet (npm run push -- --url owner/repo).');
            for (const s of list) {
                const state = s.checkError ? `could not be checked: ${s.checkError}` : s.installed === false ? 'no longer on the TV'
                    : s.updateAvailable ? `${s.latest.tag} available` : 'up to date';
                console.log(`  ${s.name || s.id}  ${s.tag}  ${state}`);
            }
            const updates = list.filter((s) => s.updateAvailable);
            if (updates.length) console.log('Update with:');
            for (const s of updates) console.log(`  npm run push -- --url ${s.spec}`);
            fs.writeFileSync(RC, JSON.stringify({ tv, pin }, null, 2));
            return;
        }
    } else if (args.cert) {
        const c = signingConfig();
        if (c.samsung === false) throw new Error('No Samsung distributor certificate in certs/ (run npm run cert first).');
        if (!c.authorPwd || c.authorPwd !== c.distributorPwd) throw new Error('The TV keeps one password for both certificates; put it in certs/password.txt.');
        for (const f of [c.authorKey, c.distributorKey]) if (!fs.existsSync(f)) throw new Error('Missing ' + f);
        console.log(`Uploading the signing certificate to ${host}:${port} ...`);
        const body = Buffer.from(JSON.stringify({
            author: fs.readFileSync(c.authorKey).toString('base64'),
            distributor: fs.readFileSync(c.distributorKey).toString('base64'),
            password: c.authorPwd,
        }));
        res = await request({ host, port, method: 'POST', path: '/api/cert', headers: { 'X-PIN': pin, 'Content-Type': 'application/json', 'Content-Length': body.length } }, body);
        if (res.status === 200) {
            const b = res.body;
            console.log(`The TV now signs every install with ${b.label} (TVs: ${b.distributor.duids.join(', ') || 'none'}).`);
            for (const w of b.warnings || []) console.warn('Warning: ' + w);
            fs.writeFileSync(RC, JSON.stringify({ tv, pin }, null, 2));
            return;
        }
    } else if (args.url) {
        const installUrl = (url, asset) => {
            const body = Buffer.from(JSON.stringify({ url, asset: asset || null }));
            return request({ host, port, method: 'POST', path: '/api/install-url' + q, headers: { 'X-PIN': pin, 'Content-Type': 'application/json', 'Content-Length': body.length } }, body);
        };
        console.log(`Asking the TV to install ${args.url} ...`);
        res = await installUrl(args.url);
        if (res.body.code === 'CHOOSE_PACKAGE' && res.body.choices) {
            const choice = await choosePackage(res.body);
            if (!choice) process.exit(2);
            console.log(`Asking the TV to install ${choice.name} ...`);
            res = await installUrl(res.body.spec || args.url, choice.name);
        }
    } else {
        const file = args.files[0];
        if (!file || !fs.existsSync(file)) {
            console.error('File not found: ' + (file || '(none given)'));
            process.exit(2);
        }
        const data = fs.readFileSync(file);
        console.log(`Uploading ${path.basename(file)} (${(data.length / 1024).toFixed(0)} KB) to ${host}:${port} ...`);
        res = await request({ host, port, method: 'POST', path: '/api/install' + q, headers: { 'X-PIN': pin, 'Content-Type': 'application/octet-stream', 'Content-Length': data.length } }, data);
    }

    if (res.status === 200 && res.body.ok) {
        console.log(`Installed ${res.body.name || ''} ${res.body.packageId} v${res.body.version || '?'}`);
        fs.writeFileSync(RC, JSON.stringify({ tv, pin }, null, 2));
        return;
    }
    console.error(`Failed (HTTP ${res.status}): ${res.body.error || 'see output'}`);
    if (res.body.output) console.error(res.body.output);
    if (res.body.hint) console.error(res.body.hint);
    process.exit(1);
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
