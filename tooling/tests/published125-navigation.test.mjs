import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PUBLISHED125_NAVIGATION_FILES,PUBLISHED125_NAVIGATION_COMMIT,authenticatePublished125NavigationAsset,readPublished125NavigationAsset} from './helpers/published125-navigation.mjs';

test('the finite navigation supplement authenticates exact published125 Git blob identities',async()=>{
 assert.deepEqual(PUBLISHED125_NAVIGATION_FILES,['guide.html','quick-notes.html']);
 assert.equal(PUBLISHED125_NAVIGATION_COMMIT,'4e5efdc32665d29cb46520018605d0d0f9797abf');
 for(const file of PUBLISHED125_NAVIGATION_FILES){
  const raw=await readFile(new URL('./fixtures/published125-navigation/'+file,import.meta.url));
  const text=await readPublished125NavigationAsset(file);assert(Buffer.from(text).equals(raw));
 }
});

test('navigation authentication rejects body, transport and unknown-path mutations',async()=>{
 for(const file of PUBLISHED125_NAVIGATION_FILES){
  const raw=await readFile(new URL('./fixtures/published125-navigation/'+file,import.meta.url));
  const changed=Buffer.from(raw);changed[Math.floor(changed.length/2)]^=1;
  for(const bytes of[raw.subarray(0,-1),Buffer.concat([raw,Buffer.from('\n')]),changed,Buffer.from(raw.toString('utf8').replace(/\n/gu,'\r\n'))]){
   assert.throws(()=>authenticatePublished125NavigationAsset(file,bytes));
  }
 }
 for(const file of['index.html','../guide.html','/guide.html','constructor'])await assert.rejects(readPublished125NavigationAsset(file),/Unknown published125 navigation asset/u);
});
