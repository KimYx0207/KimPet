const assert = require('node:assert/strict');
const { test } = require('node:test');
const releasePlan = require('../.github/scripts/release-plan.cjs');

const VERSION = '1.0.2';
const TAG = `v${VERSION}`;
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const TAG_SHA = 'c'.repeat(40);

function apiError(status) {
  return Object.assign(new Error(`GitHub API returned ${status}`), { status });
}

// Only read endpoints are provided: the planner must not create or mutate a
// release, ref or tag while deciding whether a workflow may proceed.
function fixture() {
  const state = {
    release: null, releases: [], ref: null, tags: new Map(),
    releaseError: null, listError: null, refError: null, tagError: null,
  };
  const calls = [];
  const context = {
    repo: { owner: 'example-owner', repo: 'example-repo' },
    ref: 'refs/heads/main', sha: SHA, eventName: 'push',
  };
  const github = { rest: {
    repos: {
      async getReleaseByTag(args) {
        calls.push(['release', args]);
        if (state.releaseError) throw state.releaseError;
        if (!state.release) throw apiError(404);
        return { data: state.release };
      },
      async listReleases() {
        throw new Error('Use pagination so drafts on later pages are included');
      },
    },
    git: {
      async getRef(args) {
        calls.push(['ref', args]);
        if (state.refError) throw state.refError;
        if (!state.ref) throw apiError(404);
        return { data: state.ref };
      },
      async getTag(args) {
        calls.push(['tag', args]);
        if (state.tagError) throw state.tagError;
        if (!state.tags.has(args.tag_sha)) throw apiError(404);
        return { data: state.tags.get(args.tag_sha) };
      },
    },
  } };
  github.paginate = async (method, args) => {
    assert.equal(method, github.rest.repos.listReleases);
    calls.push(['list', args]);
    if (state.listError) throw state.listError;
    return state.releases;
  };
  return { state, calls, context, github,
    run: (extra = {}) => releasePlan({ github, context, version: VERSION, ...extra }),
  };
}

const proceed = { tag: TAG, build: true, publish: true };
const skip = { tag: TAG, build: false, publish: false };

test('a new main version with no release or tag may build and publish', async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), proceed);
  assert.deepEqual(f.calls, [
    ['release', { ...f.context.repo, tag: TAG }],
    ['list', { ...f.context.repo, per_page: 100 }],
    ['ref', { ...f.context.repo, ref: `tags/${TAG}` }],
  ]);
});

test('the default release version comes from package.json', async () => {
  const f = fixture();
  const version = require('../package.json').version;
  const result = await releasePlan({ github: f.github, context: f.context });
  assert.deepEqual(result, { tag: `v${version}`, build: true, publish: true });
  assert.equal(f.calls[0][1].tag, `v${version}`);
});

test('manual builds on another branch do not inspect GitHub release state or publish', async () => {
  const f = fixture();
  f.context.ref = 'refs/heads/preview';
  f.context.eventName = 'workflow_dispatch';
  f.state.releaseError = apiError(403);
  assert.deepEqual(await f.run(), { tag: TAG, build: true, publish: false });
  assert.deepEqual(f.calls, []);
});

test('a matching version tag can proceed with a tag at the workflow commit', async () => {
  const f = fixture();
  f.context.ref = `refs/tags/${TAG}`;
  f.state.ref = { object: { type: 'commit', sha: SHA } };
  assert.deepEqual(await f.run(), proceed);
  assert.deepEqual(f.calls.map(([name]) => name), ['release', 'list', 'ref']);
});

for (const ref of ['refs/tags/v1.0.20', 'refs/tags/1.0.2', 'refs/tags/v1.0.2-beta']) {
  test(`a tag that does not exactly match package version is rejected: ${ref}`, async () => {
    const f = fixture();
    f.context.ref = ref;
    await assert.rejects(f.run(), /does not match package version/);
    assert.deepEqual(f.calls, []);
  });
}

for (const prerelease of [false, true]) {
  test(`an already published release skips both stages without consulting its tag (prerelease=${prerelease})`, async () => {
    const f = fixture();
    f.state.release = { draft: false, prerelease, target_commitish: 'main' };
    f.state.refError = apiError(500);
    assert.deepEqual(await f.run(), skip);
    assert.deepEqual(f.calls.map(([name]) => name), ['release']);
  });
}

for (const endpoint of ['release', 'ref']) {
  for (const status of [403, 500, 503]) {
    test(`${endpoint} API ${status} fails closed instead of being treated as an absent release/tag`, async () => {
      const f = fixture();
      const error = apiError(status);
      f.state[`${endpoint}Error`] = error;
      await assert.rejects(f.run(), (actual) => actual === error);
      assert.equal(f.calls.at(-1)[0], endpoint);
    });
  }
}

test('an existing lightweight tag at the workflow commit can be reused', async () => {
  const f = fixture();
  f.state.ref = { object: { type: 'commit', sha: SHA } };
  assert.deepEqual(await f.run(), proceed);
});

test('a lightweight tag at a different commit is never overwritten or reused', async () => {
  const f = fixture();
  f.state.ref = { object: { type: 'commit', sha: OTHER_SHA } };
  await assert.rejects(f.run(), /does not point/);
});

test('an annotated tag is resolved to its commit before allowing publication', async () => {
  const f = fixture();
  f.state.ref = { object: { type: 'tag', sha: TAG_SHA } };
  f.state.tags.set(TAG_SHA, { object: { type: 'commit', sha: SHA } });
  assert.deepEqual(await f.run(), proceed);
  assert.deepEqual(f.calls.at(-1), ['tag', { ...f.context.repo, tag_sha: TAG_SHA }]);
});

test('an annotated tag pointing at a different commit is rejected', async () => {
  const f = fixture();
  f.state.ref = { object: { type: 'tag', sha: TAG_SHA } };
  f.state.tags.set(TAG_SHA, { object: { type: 'commit', sha: OTHER_SHA } });
  await assert.rejects(f.run(), /does not point/);
});

for (const status of [404, 403, 500]) {
  test(`failure to resolve an existing annotated tag (${status}) prevents publishing`, async () => {
    const f = fixture();
    const error = apiError(status);
    f.state.ref = { object: { type: 'tag', sha: TAG_SHA } };
    f.state.tagError = error;
    await assert.rejects(f.run(), (actual) => actual === error);
  });
}

test('a by-tag 404 still finds a draft in the paginated list and permits its exact target commit', async () => {
  const f = fixture();
  f.state.releases = [{ tag_name: TAG, draft: true, target_commitish: SHA }];
  assert.deepEqual(await f.run(), proceed);
  assert.deepEqual(f.calls.map(([name]) => name), ['release', 'list', 'ref']);
});

for (const target of [OTHER_SHA, 'main', SHA.slice(0, 7)]) {
  test(`a tagless draft with an inexact target is rejected: ${target}`, async () => {
    const f = fixture();
    f.state.releases = [{ tag_name: TAG, draft: true, target_commitish: target }];
    await assert.rejects(f.run(), /target does not match/);
  });
}

test('a draft with the correct existing tag uses that tag rather than target_commitish', async () => {
  const f = fixture();
  f.state.releases = [{ tag_name: TAG, draft: true, target_commitish: 'old-release-branch' }];
  f.state.ref = { object: { type: 'commit', sha: SHA } };
  assert.deepEqual(await f.run(), proceed);
});

test('a draft at the right target cannot bypass an existing conflicting tag', async () => {
  const f = fixture();
  f.state.releases = [{ tag_name: TAG, draft: true, target_commitish: SHA }];
  f.state.ref = { object: { type: 'commit', sha: OTHER_SHA } };
  await assert.rejects(f.run(), /does not point/);
});

test('publication rechecks remote state after preparation and skips a release published in between', async () => {
  const f = fixture();
  assert.deepEqual(await f.run(), proceed);
  f.calls.length = 0;
  f.state.release = { draft: false, target_commitish: SHA };
  assert.deepEqual(await f.run(), skip);
  assert.deepEqual(f.calls.map(([name]) => name), ['release']);
});

test('a by-tag 404 followed by a published release in the list skips publication without consulting the tag', async () => {
  const f = fixture();
  f.state.releases = [{ tag_name: TAG, draft: false, target_commitish: SHA }];
  f.state.refError = apiError(500);
  assert.deepEqual(await f.run(), skip);
  assert.deepEqual(f.calls.map(([name]) => name), ['release', 'list']);
});

test('multiple drafts with the same tag are ambiguous and cannot authorize publication', async () => {
  const f = fixture();
  f.state.releases = [
    { id: 101, tag_name: TAG, draft: true, target_commitish: SHA },
    { id: 102, tag_name: TAG, draft: true, target_commitish: SHA },
  ];
  await assert.rejects(f.run(), /draft/i);
  assert.deepEqual(f.calls.map(([name]) => name), ['release', 'list']);
});

test('drafts and published releases for other tags do not affect a new version', async () => {
  const f = fixture();
  f.state.releases = [
    { tag_name: 'v0.9.0', draft: true, target_commitish: OTHER_SHA },
    { tag_name: 'v1.0.20', draft: true, target_commitish: OTHER_SHA },
    { tag_name: 'v1.0.1', draft: false, target_commitish: OTHER_SHA },
  ];
  assert.deepEqual(await f.run(), proceed);
});

for (const status of [403, 500, 404]) {
  test(`paginated release discovery failure (${status}) is propagated rather than treated as an empty list`, async () => {
    const f = fixture();
    const error = apiError(status);
    f.state.listError = error;
    await assert.rejects(f.run(), (actual) => actual === error);
    assert.deepEqual(f.calls.map(([name]) => name), ['release', 'list']);
  });
}

test('an annotated tag cycle is rejected without repeated unbounded lookups', async () => {
  const f = fixture();
  f.state.ref = { object: { type: 'tag', sha: TAG_SHA } };
  f.state.tags.set(TAG_SHA, { object: { type: 'tag', sha: TAG_SHA } });
  await assert.rejects(f.run(), /Cyclic tag/);
  assert.equal(f.calls.filter(([name]) => name === 'tag').length, 1);
});

test('a tag that resolves to a tree instead of a commit cannot authorize publication', async () => {
  const f = fixture();
  f.state.ref = { object: { type: 'tree', sha: SHA } };
  await assert.rejects(f.run(), /does not point/);
});

test('invalid package versions fail before making any GitHub API request', async () => {
  const f = fixture();
  for (const version of ['', '1.0', '../1.0.2', null, 102]) {
    await assert.rejects(f.run({ version }), /Invalid package version/);
  }
  assert.deepEqual(f.calls, []);
});
