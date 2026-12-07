const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { phone, isSenderReady, templateBody, firstName, deliveredProductSummary, deliveryDateText, matchesDeliveryTemplate, shouldSendDeliveryMessage, signatureValid, localDay, validAccessToken } = require('./whatsapp').helpers;

test('rejects truncated or control-character Meta tokens before building an HTTP header', () => {
  assert.equal(validAccessToken('\u0016'), false);
  assert.equal(validAccessToken('EAA\n' + 'x'.repeat(80)), false);
  assert.equal(validAccessToken('EAA' + 'x'.repeat(80)), true);
});

test('normalizes India client numbers and rejects incomplete ones', () => {
  assert.equal(phone('9903513996'), '919903513996');
  assert.equal(phone('+91 99035 13996'), '919903513996');
  assert.equal(phone('123'), '');
});
test('requires an approved name for Meta-provided 555 senders', () => {
  assert.equal(isSenderReady({ display_phone_number: '+1 555-833-8281', status: 'CONNECTED', name_status: 'AVAILABLE_WITHOUT_REVIEW' }), false);
  assert.equal(isSenderReady({ display_phone_number: '+1 555-833-8281', status: 'CONNECTED', name_status: 'APPROVED' }), true);
  assert.equal(isSenderReady({ display_phone_number: '+91 99999 99999', status: 'CONNECTED', name_status: 'AVAILABLE_WITHOUT_REVIEW' }), true);
});
test('previews approved template body with ordered parameters', () => {
  assert.equal(templateBody({ components: [{type:'BODY',text:'Dear {{1}}, order {{2}} is ready.'}] }, ['Sonam','AB12']), 'Dear Sonam, order AB12 is ready.');
});
test('uses a stored first name or the first word of an older full name', () => {
  assert.equal(firstName('Ritika Thakur'), 'Ritika');
  assert.equal(firstName('  Sonam Agarwal  '), 'Sonam');
  assert.equal(firstName('Mary Jane Singh', 'Mary Jane'), 'Mary Jane');
});
test('describes every delivered product with its quantity', () => {
  assert.equal(deliveredProductSummary({ products: [{ type: 'Regular cake', quantity: 1.5 }, { type: 'Hamper', quantity: 2 }] }), 'Regular cake (1.5 lb), Hamper (2 pcs)');
  assert.equal(deliveredProductSummary({ cakeType: 'Cupcake', quantity: 12 }), 'Cupcake (12 pcs)');
});
test('accepts delivery date as the third body variable', () => {
  assert.equal(matchesDeliveryTemplate({ components: [{ type: 'BODY', text: 'Hi {{1}}, thank you for ordering {{2}}.' }] }), true);
  assert.equal(matchesDeliveryTemplate({ components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} on {{3}}.' }, { type: 'BUTTONS', buttons: [{ type: 'PHONE_NUMBER', text: 'Call us', phone_number: '+919903513996' }] }] }), true);
  assert.equal(matchesDeliveryTemplate({ components: [{ type: 'BODY', text: 'Hi {{1}}, order {{2}} on {{4}}.' }] }), false);
  assert.equal(deliveryDateText('2026-12-03'), '3 December 2026');
});
test('queues delivery only after an explicit send decision on the first delivery', () => {
  assert.equal(shouldSendDeliveryMessage({status:'Ready'}, {status:'Delivered',deliveryMessageDecision:'send'}), true);
  assert.equal(shouldSendDeliveryMessage({status:'Ready'}, {status:'Closed',deliveryMessageDecision:'send'}), true);
  assert.equal(shouldSendDeliveryMessage({status:'Ready'}, {status:'Delivered',deliveryMessageDecision:'reject'}), false);
  assert.equal(shouldSendDeliveryMessage({status:'Delivered'}, {status:'Closed',deliveryMessageDecision:'send'}), false);
  assert.equal(shouldSendDeliveryMessage({status:'Ready'}, {status:'Delivered'}), false);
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
