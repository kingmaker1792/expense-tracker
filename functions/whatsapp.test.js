const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { phone, templateBody, signatureValid, localDay } = require('./whatsapp').helpers;

test('normalizes India client numbers and rejects incomplete ones', () => {
  assert.equal(phone('9903513996'), '919903513996');
  assert.equal(phone('+91 99035 13996'), '919903513996');
  assert.equal(phone('123'), '');
});
test('previews approved template body with ordered parameters', () => {
  assert.equal(templateBody({ components: [{type:'BODY',text:'Dear {{1}}, order {{2}} is ready.'}] }, ['Sonam','AB12']), 'Dear Sonam, order AB12 is ready.');
});
test('verifies Meta signature against raw request bytes', () => {
  const raw = Buffer.from('{"entry":[]}');
  const signature = `sha256=${createHmac('sha256', 'secret').update(raw).digest('hex')}`;
  assert.equal(signatureValid(raw, signature, 'secret'), true);
  assert.equal(signatureValid(Buffer.from('{"entry":[1]}'), signature, 'secret'), false);
  assert.equal(signatureValid(raw, 'sha256=bad', 'secret'), false);
});
test('Kolkata day is stable across a UTC boundary', () => {
  assert.equal(localDay(new Date('2026-12-01T20:00:00Z')), '2026-12-02');
});
