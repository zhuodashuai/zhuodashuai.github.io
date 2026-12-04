import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root=new URL('../../../',import.meta.url);
const manifestURL=new URL('../fixtures/published125-raw/manifest.json',import.meta.url);
const kernelURL=new URL('../../dictionary/query-cache-origins/4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259/kernel/',import.meta.url);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
export const PUBLISHED125_COMMIT='4e5efdc32665d29cb46520018605d0d0f9797abf';
let pendingManifest,pendingKernel;
async function manifest(){
  return pendingManifest??=(async()=>{
    const bytes=await readFile(manifestURL);
    assert.equal(bytes.length,12422);assert.equal(sha(bytes),'aaa39156b722358a6f37daae8e92843ebac9a59d1214f3dd28874944ca4f5390','Exact published125 archive manifest');
    const value=JSON.parse(bytes);assert.equal(value.kind,'actual-published125-git-blobs');assert.equal(value.gitCommit,PUBLISHED125_COMMIT);
    assert.equal(value.normalization,'none');assert.equal(value.files.length,37);assert.equal(new Set(value.files.map(row=>row.file)).size,37);
    return value;
  })();
}

// A finite historical source reader. It never reads or normalizes a current
// semantic body, never imports archived code and never grants runtime authority.
export async function authenticatePublished125Asset(file,bytes){
  const row=(await manifest()).files.find(row=>row.file==='vocab/'+file);
  assert(row,'Unknown published125 archive asset: '+file);assert(Buffer.isBuffer(bytes));
  assert.equal(bytes.length,row.bytes,file+': published125 raw length');
  assert.equal(sha(bytes),row.sha256,file+': published125 raw integrity');
  assert.equal(gitBlob(bytes),row.gitBlob,file+': actual published125 Git blob');
  const text=bytes.toString('utf8');assert(Buffer.from(text).equals(bytes),'Published125 source must be UTF-8');return text;
}
export async function readPublished125Asset(file){
  const row=(await manifest()).files.find(row=>row.file==='vocab/'+file);assert(row,'Unknown published125 archive asset: '+file);
  assert.match(row.storage,/^tooling\/(?:tests\/fixtures\/published125-raw\/vocab\/|dictionary\/query-cache-origins\/4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259\/kernel\/vocab\/)[a-z0-9./-]+$/u);
  assert(!row.storage.includes('..'));return authenticatePublished125Asset(file,await readFile(new URL(row.storage,root)));
}

export async function loadHistorical125Kernel(){
  return pendingKernel??=(async()=>{
    const bytes=await readFile(new URL('provenance.json',kernelURL));
    assert.equal(bytes.length,10157);assert.equal(sha(bytes),'f8dd303449a14c3c81cfcbb1f93713eea03d4282f905b75a3b2869b228658d1b');
    const proof=JSON.parse(bytes);assert.equal(proof.kind,'exact-historical4497-source-kernel');assert.equal(proof.files.length,25);
    for(const row of proof.files){
      assert.match(row.file,/^vocab\/js\/[a-z0-9-]+\.js$/u);
      const raw=await readFile(new URL(row.file,kernelURL));assert.equal(raw.length,row.bytes);assert.equal(sha(raw),row.sha256);assert.equal(gitBlob(raw),row.gitBlob);
    }
    const raw=await readFile(new URL('vocab/js/chinese-query-cache-release.js',kernelURL));
    const marker='export const CHINESE_QUERY_CACHE_RELEASE = freeze(',text=raw.toString('utf8');assert.equal(text.split(marker).length,2);assert(text.endsWith(');\n'));
    const release=JSON.parse(text.slice(text.indexOf(marker)+marker.length,-3));
    assert.equal(release.engineBinding,'906404e880562a13d1889876bc21951ef287aa8d0e7a4ec48713fe11f3e61a0d');assert.equal(release.buildVersion,'4497ffbbad7fe1bf8e739fd871a77b7408540db6aded8cad58a49961197f3259');
    return {root:fileURLToPath(kernelURL),url:kernelURL,release,proof};
  })();
}
