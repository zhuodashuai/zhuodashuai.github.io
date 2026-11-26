import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

// Only the two genuine published125 navigation documents missing from the
// existing37-file archive. This supplement does not loosen that archive or
// transform current documents into historical source bytes.
const pins=new Map([
 ['guide.html',{bytes:221729,sha256:'2ae1ec1ad8ba0865f901e33a6ae092252bdeca9190841e60db000ae4987135d6',gitBlob:'f30c3587e2c6e55ff9a1c90223ca0bc176a9b90d'}],
 ['quick-notes.html',{bytes:4864,sha256:'c1c04926447960ce1ca7fe447da2ac92c1b3b9202184d86aebbe964d718d2a37',gitBlob:'5e79714f029dd98b9a0c0305c08560bc311ba42d'}]
]);
export const PUBLISHED125_NAVIGATION_FILES=Object.freeze([...pins.keys()]);
export const PUBLISHED125_NAVIGATION_COMMIT='4e5efdc32665d29cb46520018605d0d0f9797abf';
export function authenticatePublished125NavigationAsset(file,bytes){
 const expected=pins.get(file);assert(expected,'Unknown published125 navigation asset: '+file);assert(Buffer.isBuffer(bytes));
 assert.equal(bytes.length,expected.bytes,file+': exact historical byte length');
 assert.equal(createHash('sha256').update(bytes).digest('hex'),expected.sha256,file+': exact historical SHA256');
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),expected.gitBlob,file+': actual published125 Git blob');
 const text=bytes.toString('utf8');assert(Buffer.from(text).equals(bytes),'Historical navigation source must be UTF-8');return text;
}
export async function readPublished125NavigationAsset(file){
 assert(pins.has(file),'Unknown published125 navigation asset: '+file);
 return authenticatePublished125NavigationAsset(file,await readFile(new URL('../fixtures/published125-navigation/'+file,import.meta.url)));
}
