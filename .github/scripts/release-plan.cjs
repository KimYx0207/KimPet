// Run before building and again before publishing so a rerun never replaces a release.
module.exports = async function releasePlan({ github, context, version = require('../../package.json').version }) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version)) {
    throw new Error(`Invalid package version: ${version}`);
  }

  const tag = `v${version}`;
  const isTag = context.ref.startsWith('refs/tags/');
  if (isTag && context.ref !== `refs/tags/${tag}`) {
    throw new Error(`Tag ${context.ref} does not match package version ${tag}`);
  }

  // Keep manual builds on other branches available without publishing them.
  if (!isTag && context.ref !== 'refs/heads/main') {
    return { tag, build: true, publish: false };
  }

  async function optional(request) {
    try {
      return (await request()).data;
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  }

  let release = await optional(() => github.rest.repos.getReleaseByTag({ ...context.repo, tag }));
  if (!release) {
    // The by-tag endpoint can hide unpublished drafts; listReleases includes them.
    const releases = await github.paginate(github.rest.repos.listReleases, { ...context.repo, per_page: 100 });
    const matching = releases.filter(candidate => candidate.tag_name === tag);
    release = matching.find(candidate => !candidate.draft);
    if (!release) {
      if (matching.length > 1) throw new Error(`Multiple drafts exist for ${tag}`);
      release = matching[0];
    }
  }
  if (release && !release.draft) {
    return { tag, build: false, publish: false };
  }

  const ref = await optional(() => github.rest.git.getRef({ ...context.repo, ref: `tags/${tag}` }));
  if (ref) {
    let object = ref.object;
    const seen = new Set();
    while (object.type === 'tag') {
      if (seen.has(object.sha)) throw new Error(`Cyclic tag reference: ${tag}`);
      seen.add(object.sha);
      object = (await github.rest.git.getTag({ ...context.repo, tag_sha: object.sha })).data.object;
    }
    if (object.type !== 'commit' || object.sha !== context.sha) {
      throw new Error(`Refusing to publish ${tag}: its tag does not point to ${context.sha}`);
    }
  } else if (release && release.target_commitish !== context.sha) {
    throw new Error(`Refusing to resume draft ${tag}: its target does not match ${context.sha}`);
  }

  return { tag, build: true, publish: true };
};
