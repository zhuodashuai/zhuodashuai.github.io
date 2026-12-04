import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {authenticatePublished125Asset,readPublished125Asset,loadHistorical125Kernel,PUBLISHED125_COMMIT} from './helpers/published125-raw.mjs';

test('published125 history uses finite exact Git blobs and rejects changed, truncated, mislabeled and unknown assets',async()=>{
  assert.equal(PUBLISHED125_COMMIT,'4e5efdc32665d29cb46520018605d0d0f9797abf');
  for(const file of ['index.html','sw.js','js/expanded-dictionary.js','js/personal-app-v108.js','js/saved-card-search.js','tests/saved-card-search.test.mjs']){
    const bytes=Buffer.from(await readPublished125Asset(file));
    assert.equal(await authenticatePublished125Asset(file,bytes),bytes.toString('utf8'));
    const changed=Buffer.from(bytes);changed[Math.floor(changed.length/2)]^=1;
    await assert.rejects(authenticatePublished125Asset(file,changed),/raw integrity/u);
    await assert.rejects(authenticatePublished125Asset(file,bytes.subarray(1)),/raw length/u);
    await assert.rejects(authenticatePublished125Asset(file,Buffer.concat([bytes,Buffer.from('\n')])) ,/raw length/u);
  }
  await assert.rejects(readPublished125Asset('../sw.js'),/Unknown/u);
  await assert.rejects(readPublished125Asset('js/query-scoped-senses.js'),/Unknown/u);
  const current=await readFile(new URL('../../vocab/js/saved-card-search.js',import.meta.url));
  await assert.rejects(authenticatePublished125Asset('js/saved-card-search.js',current),/raw (?:length|integrity)/u);
});

test('historical125 source kernel remains the genuine archived4497 code, never the new live semantic body',async()=>{
  const {root,release,proof}=await loadHistorical125Kernel();
  assert(root.includes('4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259'));
  assert.equal(release.engineBinding,'906404e880562a13d1889876bc21951ef287aa8d0e7a4ec48713fe11f3e61a0d');
  assert.equal(proof.files.length,25);assert.equal(Object.keys(proof.sourceFiles).length,24);
});
