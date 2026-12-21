import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const lines = file => readFileSync(new URL(file, import.meta.url), 'utf8').trim().split(/\r?\n/);
const events = lines('../results/epoch-102-104.jsonl').map(line => JSON.parse(line));
function one(event, label) {
    const matches = events.filter(e => e.event === event && e.label === label);
    assert.equal(matches.length, 1, event + ' ' + label);
    return matches[0];
}
const activation = one('active').absoluteSlot - one('active').slotIndex;
assert.equal(activation, 936000);
assert.equal(one('complete').passed, true);
const receipts = new Set();
for (const scheme of ['Ed25519','ML-DSA-44']) {
    for (const mode of ['baseline','floating','locked10','locked50']) {
        const label = scheme + ' ' + mode;
        const r = one('receipt',label);
        const {pre,post,deltas,slot} = one('outcome',label);
        assert.equal(slot,r.slot);
        assert.equal(slot < activation,mode === 'baseline');
        assert.match(r.id,/^[a-f0-9]{64}$/);
        receipts.add(r.id);
        assert.equal(one('presigned',label).hash,r.hash);
        assert.deepEqual(r.err,mode === 'locked10' ? {InstructionError:[1,{Custom:32}]} : null);
        assert.deepEqual(deltas,[pre.from-post.from,post.to-pre.to,post.withheld-pre.withheld]);
        assert.deepEqual(deltas,mode === 'locked10' ? [0,0,0] : mode === 'baseline' ? [1000,990,10] : [1000,950,50]);
    }
}
assert.equal(receipts.size,8);
console.log('Edgenet snapshot: 8 distinct receipts, packet hashes, outcomes and fee deltas verified');

const evidence = lines('evidence/mix.log');
const outcomes = new Map();
const ids = new Set();
const counts = {};
let blocks = 0, transient = 0;
for (const line of evidence) {
    const [kind,slot,size,errors,hash,encoded] = line.split(' ');
    if (kind === 'OUTCOMES') {
        assert.ok(!outcomes.has(slot));
        const rows = JSON.parse(size);
        outcomes.set(slot,rows);
        for (const key of rows) counts[key] = (counts[key] ?? 0) + 1;
    } else if (kind === 'MIXED') {
        const rows = outcomes.get(slot);
        assert.equal(new Set(rows).size,6);
        const ordered = JSON.parse(encoded);
        assert.equal(ordered.length,rows.length);
        assert.equal(Number(size),rows.length);
        ordered.forEach((id,i) => {
            assert.match(id,rows[i].startsWith('2-') ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{128}$/);
            assert.ok(!ids.has(id));
            ids.add(id);
        });
        blocks++;
        if (Number(errors)>0) transient++;
    }
}
const cases = new Set();
for (const version of ['legacy','0','2']) for (const result of ['failed','ok']) {
    assert.equal(counts[version+'-'+result],24);
    cases.add(version+' '+(result==='failed'));
}
assert.deepEqual([blocks,ids.size,transient],[11,129,9]);
assert.equal(evidence.at(-1),'PASS mixed outcomes 11 129 144');
console.log('Local mixed snapshot: 11 qualifying blocks, 129 distinct IDs, six outcomes');

const retry = lines('evidence/retry.log');
assert.equal(retry.length,13);
for (let i=0;i<12;i+=2) {
    const [,key,id,loss] = retry[i].match(/^CUT (\S+ \S+) 1 (\S+) null (.*)$/);
    assert.equal(JSON.parse(loss).code,8190003);
    assert.ok(cases.delete(key));
    const [,again,reads,response] = retry[i+1].match(/^RETRY (\S+ \S+) \d+ 1 (\S+) (.*)$/);
    assert.equal(again,key);
    assert.deepEqual(JSON.parse(reads),[[id,null],[id,'finalized']]);
    const result = JSON.parse(response);
    assert.equal(result.ok,key.endsWith('false'));
    if (!result.ok) assert.deepEqual([result.code,result.custom,result.index],[4615026,1,0]);
}
assert.equal(cases.size,0);
assert.equal(retry.at(-1),'PASS six recovery cases 12 0');
console.log('Local retry snapshot: six matched disconnects and explicit retries');

const filterSnapshot = JSON.parse(readFileSync(new URL('evidence/filter.json',import.meta.url),'utf8'));
const filteredIds = new Set(), filteredCounts = new Map();
const matchedSlots = new Set();
for (const {slot,tags,expected,errors} of filterSnapshot.blocks) {
    assert.ok(!matchedSlots.has(slot));
    matchedSlots.add(slot);
    assert.ok(Number.isInteger(errors) && errors>=0 && errors<=3);
    const selected = tags.filter(tag=>tag.includes('-in-'));
    assert.equal(selected.length,expected.length);
    expected.forEach((id,i)=>{
        const tag=selected[i];
        assert.match(id,tag.startsWith('2-') ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{128}$/);
        filteredIds.add(id);
        filteredCounts.set(tag,(filteredCounts.get(tag)??0)+1);
    });
}
assert.equal(filteredIds.size,39);
for (const v of ['legacy','0','2']) {
    assert.equal(filteredCounts.get(v+'-in-ok'),7);
    assert.equal(filteredCounts.get(v+'-in-fail'),6);
}
assert.deepEqual([...matchedSlots],[12,16,18,19,20,22,23,24,25]);
assert.deepEqual(filterSnapshot.summary,{"start":12,"resume":16,"end":25,"gap":[13,14,15],"slots":14,"matched":9,"quiet":5,"included":39,"excluded":21,"alt":13,"mixed":6,"comparisons":27});
console.log('Local account filter: 39 unique matches across nine slots, including 13 v0 lookup matches');
