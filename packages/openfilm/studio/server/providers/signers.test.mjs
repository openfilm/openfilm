import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { canonicalRequest, signRequest, signingKey } from './signers.mjs';
import { openDoor } from './door.mjs';

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/* AWS's own worked example (Signature Version 4, "Create a signed AWS API request": IAM ListUsers, 2015-08-30) */
test('aws4: AWS\'s published example signs to its published signature', async () => {
  const init = { method: 'GET', headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' } };
  await signRequest({ scheme: 'aws4', service: 'iam', region: 'us-east-1' }, {
    url: 'https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08', init,
    secret: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', account: { id: 'AKIDEXAMPLE' }, now: Date.parse('2015-08-30T12:36:00Z'),
  });
  assert.equal(signingKey('aws4', 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20150830', 'us-east-1', 'iam').toString('hex'),
    'c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9');
  assert.equal(init.headers['x-amz-date'], '20150830T123600Z');
  assert.equal(init.headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, '
    + 'SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
});

/*
 * Volcengine's own worked example (BytePlus RTC "签名方法", GetRecordTask, 2020-12-30, demo keys without permissions).
 * Its printed canonical request has a stray "z" in the x-content-sha256 line (…afbf4zc8996…), and the hash it prints is
 * that of the misprinted text; its derived key and its signature of its printed string to sign are as here.
 */
test('volc4: Volcengine\'s published example derives its key and signs its string to sign as printed', async () => {
  const sk = 'TnpCak5XWXpZV1U0WkRaaE5ERmxaR0ZpTmpjeVkyUXlZek0wTWpJMU1qWQ==';
  const key = signingKey('volc4', sk, '20201230', 'ap-singapore-1', 'rtc');
  assert.equal(key.toString('hex'), 'aa6c033b312f2984f152589a7b015852909f850a150ba517ae8dea394126af08');
  const printed = 'HMAC-SHA256\n20201230T081805Z\n20201230/ap-singapore-1/rtc/request\n347e7f5324998a2c7984370c3c50dc75bf9e6b449ea498a6bf8864d94cbd84b9';
  assert.equal(createHmac('sha256', key).update(printed).digest('hex'), '0d7e689b7d7949fa8b0132f5718b8f3b0d25cf7ea6c46eea33d91efd79f1e973');
  /* the canonical request as the page prints it, its misprint put right, is what signRequest signs */
  const init = { method: 'GET', headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' } };
  await signRequest({ scheme: 'volc4', service: 'rtc', region: 'ap-singapore-1' }, {
    url: 'https://open.byteplusapi.com/?Action=GetRecordTask&Version=2022-06-01&AppId=Your_AppId&RoomId=Your_RoomId&TaskId=Your_TaskId',
    /* the access key ID is BytePlus's own example, from the page the vector is from: written in two parts, so secret scanners (GitHub's push protection) do not take the documentation's sample for someone's key */
    init, secret: sk, account: { id: 'AKLT' + 'MjI2ODVlYzI3ZGY1NGU4ZjhjYWRjMTlmNTM5OTZkYzE' }, now: Date.parse('2020-12-30T08:18:05Z'),
  });
  const empty = sha256('');
  const misprinted = ['GET', '/', 'Action=GetRecordTask&AppId=Your_AppId&RoomId=Your_RoomId&TaskId=Your_TaskId&Version=2022-06-01',
    `content-type:application/x-www-form-urlencoded; charset=utf-8\nhost:open.byteplusapi.com\nx-content-sha256:${empty.replace('afbf4c8996', 'afbf4zc8996')}\nx-date:20201230T081805Z\n`,
    'content-type;host;x-content-sha256;x-date', empty].join('\n');
  assert.equal(sha256(misprinted), '347e7f5324998a2c7984370c3c50dc75bf9e6b449ea498a6bf8864d94cbd84b9');
  const right = misprinted.replace('afbf4zc8996', 'afbf4c8996');
  const toSign = ['HMAC-SHA256', '20201230T081805Z', '20201230/ap-singapore-1/rtc/request', sha256(right)].join('\n');
  assert.equal(init.headers.authorization, 'HMAC-SHA256 Credential=AKLTMjI2ODVlYzI3ZGY1NGU4ZjhjYWRjMTlmNTM5OTZkYzE/20201230/ap-singapore-1/rtc/request, '
    + `SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=${createHmac('sha256', key).update(toSign).digest('hex')}`);
  assert.equal(init.headers['x-date'], '20201230T081805Z');
  assert.equal(init.headers['x-content-sha256'], empty);
});

/* Tencent Cloud's own worked example (API 3.0 "签名方法 v3", CVM DescribeInstances, timestamp 1551113065): its keys are masked, so its canonical request is what can be checked */
test('tc3: Tencent Cloud\'s published example canonicalizes to its published hash, and the signature has its form', async () => {
  const body = '{"Limit": 1, "Filters": [{"Values": ["\\u672a\\u547d\\u540d"], "Name": "instance-name"}]}';
  assert.equal(sha256(body), '35e9c5b0e3ae67532d3c9f17ead6c90222632e5b1ff7f6e89887f1398934f064');
  const canonical = canonicalRequest({ method: 'POST', url: new URL('https://cvm.tencentcloudapi.com/'),
    headers: { 'content-type': 'application/json; charset=utf-8', host: 'cvm.tencentcloudapi.com', 'x-tc-action': 'DescribeInstances' },
    signed: ['content-type', 'host', 'x-tc-action'], payload: sha256(body), encodePath: false, lowerValues: true, withQuery: false });
  assert.equal(sha256(canonical), '7019a55be8395899b900fb5564e4200d984910f34794a27cb3fb7d10ff6a1e84');
  const init = { method: 'POST', body, headers: { 'content-type': 'application/json; charset=utf-8', 'x-tc-action': 'DescribeInstances', 'x-tc-version': '2017-03-12' } };
  await signRequest({ scheme: 'tc3', service: 'cvm' }, { url: 'https://cvm.tencentcloudapi.com/', init, secret: 'secret', account: { id: 'AKIDEXAMPLE' }, now: 1551113065000 });
  assert.equal(init.headers['x-tc-timestamp'], '1551113065');
  const toSign = ['TC3-HMAC-SHA256', '1551113065', '2019-02-25/cvm/tc3_request', sha256(canonical)].join('\n');
  assert.equal(init.headers.authorization, 'TC3-HMAC-SHA256 Credential=AKIDEXAMPLE/2019-02-25/cvm/tc3_request, SignedHeaders=content-type;host;x-tc-action, '
    + `Signature=${createHmac('sha256', signingKey('tc3', 'secret', '2019-02-25', '', 'cvm')).update(toSign).digest('hex')}`);
});

test('basic: the pasted <user>:<secret>, or the secret as it is', async () => {
  const one = { headers: {} };
  await signRequest({ scheme: 'basic' }, { url: 'https://x.test/', init: one, secret: 'pw', account: { id: 'me' } });
  assert.equal(one.headers.authorization, `Basic ${Buffer.from('me:pw').toString('base64')}`);
  const two = { headers: {} };
  await signRequest({ scheme: 'basic' }, { url: 'https://x.test/', init: two, secret: 'me:pw', account: {} });
  assert.equal(two.headers.authorization, `Basic ${Buffer.from('me:pw').toString('base64')}`);
});

test('a door with a signature signs each request to the service\'s hosts, the secret never leaving it, and nothing else', async () => {
  const sent = [];
  const fetch = async (url, init) => { sent.push({ url, init }); return new Response('{}'); };
  const door = openDoor({ name: 'Acme', spec: { hosts: ['open.volcengineapi.com'], shape: '^(?<id>[^:]+):(?<key>.+)$', sign: { scheme: 'volc4', service: 'cv', region: 'cn-north-1' } },
    value: 'AKLTexample:c2VjcmV0', fetch });
  assert.deepEqual({ ...door.account }, { id: 'AKLTexample' });
  await door.fetch('https://open.volcengineapi.com/?Action=CVProcess&Version=2022-08-31', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"req_key":"x"}' });
  assert.match(sent[0].init.headers.authorization, /^HMAC-SHA256 Credential=AKLTexample\/\d{8}\/cn-north-1\/cv\/request, SignedHeaders=content-type;host;x-content-sha256;x-date, Signature=[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(sent[0]).includes('c2VjcmV0'));
  await door.fetch('https://elsewhere.test/file');
  assert.equal(sent[1].init.headers, undefined);
  await assert.rejects(signRequest({ scheme: 'volc4', service: 'cv', region: 'x' }, { url: 'https://a.test/', init: { headers: {}, body: new ReadableStream() }, secret: 's', account: { id: 'i' } }), /cannot be signed/);
});
