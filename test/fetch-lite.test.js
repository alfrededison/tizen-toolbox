'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { resolveGitHubRelease } = require('../packages/fetch-lite');

const asset = (name) => ({ name, browser_download_url: 'https://dl/' + name, size: 1000 });
const found = (name) => ({ name, url: 'https://dl/' + name, size: 1000 });

// Releases newest first, like the GitHub API.
function fakeGitHub(releases, latestTag) {
    const server = http.createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/repos/me/tools/releases/latest') {
            return res.end(JSON.stringify(releases.find((r) => r.tag_name === latestTag)));
        }
        if (req.url === '/repos/me/tools/releases?per_page=30') return res.end(JSON.stringify(releases));
        res.statusCode = 404;
        res.end('{}');
    });
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((c) => server.close(c)) })));
}

test('owner/repo uses the Latest release; owner/repo:name finds the newest release with that package', async (t) => {
    const gh = await fakeGitHub([
        { tag_name: 'ytmod-v0.3.0-rc1', prerelease: true, assets: [asset('ytmod-unsigned.wgt')] },
        { tag_name: 'ytmod-v0.2.0', assets: [asset('ytmod-unsigned.wgt')] },
        { tag_name: 'v1.0.1', assets: [asset('notes.txt'), asset('installer-unsigned.wgt')] },
        { tag_name: 'ytmod-v0.1.1', assets: [asset('ytmod-unsigned.wgt')] },
        { tag_name: 'v1.0.0', assets: [asset('installer-unsigned.wgt'), asset('ytmod-unsigned.wgt')] }
    ], 'v1.0.1');
    process.env.TBOX_GITHUB_API = gh.url;
    t.after(async () => { delete process.env.TBOX_GITHUB_API; await gh.close(); });

    assert.deepStrictEqual(await resolveGitHubRelease('me/tools'), { repo: 'me/tools', tag: 'v1.0.1', assets: [found('installer-unsigned.wgt')] });
    assert.deepStrictEqual(await resolveGitHubRelease('me/tools:YTMOD'), { repo: 'me/tools', tag: 'ytmod-v0.2.0', assets: [found('ytmod-unsigned.wgt')] });
    assert.strictEqual((await resolveGitHubRelease('me/tools:installer')).tag, 'v1.0.1');
    await assert.rejects(resolveGitHubRelease('me/tools:jellyfin'), /No release of me\/tools has a \.wgt\/\.tpk matching "jellyfin" \(found: ytmod-unsigned\.wgt, installer-unsigned\.wgt\)/);
    await assert.rejects(resolveGitHubRelease('not a repo'), /Expected owner\/repo/);
});

test('several packages in a release are all returned, none picked', async (t) => {
    const gh = await fakeGitHub([
        { tag_name: 'v3-tv', assets: [asset('other.wgt')] },
        { tag_name: 'v2', assets: [asset('notes.txt'), asset('tv.wgt'), asset('androidtv.wgt'), asset('tv-debug.tpk'), asset('App.wgt'), asset('app.wgt')] }
    ], 'v2');
    process.env.TBOX_GITHUB_API = gh.url;
    t.after(async () => { delete process.env.TBOX_GITHUB_API; await gh.close(); });
    const names = async (spec) => (await resolveGitHubRelease(spec)).assets.map((a) => a.name);

    assert.deepStrictEqual(await names('me/tools'), ['tv.wgt', 'androidtv.wgt', 'tv-debug.tpk', 'App.wgt', 'app.wgt']);
    assert.deepStrictEqual(await names('me/tools:tv'), ['tv.wgt', 'androidtv.wgt', 'tv-debug.tpk']);
    assert.deepStrictEqual(await names('me/tools:debug'), ['tv-debug.tpk']);
    // A full file name means that file, even when other names contain it.
    assert.deepStrictEqual(await names('me/tools:TV.wgt'), ['tv.wgt']);
    // Names that differ only in case: the one typed, or both when neither is.
    assert.deepStrictEqual(await names('me/tools:App.wgt'), ['App.wgt']);
    assert.deepStrictEqual(await names('me/tools:app.wgt'), ['app.wgt']);
    assert.deepStrictEqual(await names('me/tools:APP.wgt'), ['App.wgt', 'app.wgt']);
});
