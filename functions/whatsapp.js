const { createHash, createHmac, timingSafeEqual } = require('node:crypto');
const { FieldValue } = require('firebase-admin/firestore');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');

const REGION = 'asia-south1';
const ADMIN = 'manmohan531993@gmail.com';
const STAFF = new Set([ADMIN, 'sonamagarwal463@gmail.com']);
const DEFAULTS = { enabled: false, mode: 'test', deliveryEnabled: false, dailyBudget: 0, monthlyBudget: 0, utilityRate: 0, marketingRate: 0, currency: 'INR' };

function phone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;
  return /^\d{11,15}$/.test(digits) ? digits : '';
}
function isSenderReady(data) { const number = phone(data?.display_phone_number); return !!number && data?.status === 'CONNECTED' && (!number.startsWith('1555') || data.name_status === 'APPROVED'); }
const INTERNAL_TEST_RECIPIENT = phone('9903513996');
function requireStaff(request, admin = false) {
  const email = request.auth?.token?.email?.toLowerCase();
  if (!request.auth?.token?.email_verified || !(admin ? email === ADMIN : STAFF.has(email))) throw new HttpsError('permission-denied', 'WhatsApp access is not allowed for this account.');
  return email;
}
function secretConfig(secret) {
  try { return JSON.parse(secret.value() || '{}'); } catch { return {}; }
}
function validAccessToken(value) { return typeof value === 'string' && /^[\x21-\x7E]{40,}$/.test(value); }
function errorText(error) { return String(error?.message || error).slice(0, 240); }
function localDay(date = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date); }
function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function signatureValid(rawBody, signature, appSecret) {
  if (!appSecret || !Buffer.isBuffer(rawBody)) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
function templateBody(template, parameters) {
  const body = (template.components || []).find(part => part.type === 'BODY')?.text || '';
  return body.replace(/\{\{(\d+)\}\}/g, (_, index) => String(parameters[Number(index) - 1] || ''));
}
function firstName(value, saved) {
  return String(saved || '').trim() || String(value || '').trim().split(/\s+/)[0] || '';
}
function deliveredProductSummary(order) {
  const cakeTypes = new Set(['Regular cake', 'Custom cake', 'Theme cake', 'Tier cake']);
  const products = Array.isArray(order.products) && order.products.length ? order.products : [{
    type: order.cakeType || 'Order', quantity: cakeTypes.has(order.cakeType) ? Number.parseFloat(order.cakeWeight) : order.quantity,
  }];
  return products.map(product => {
    const type = String(product.type || 'Item').trim().slice(0, 80);
    const value = Number(product.quantity);
    const quantity = Number.isFinite(value) && value > 0 ? Number(value.toFixed(2)) : 1;
    return `${type} (${quantity} ${cakeTypes.has(type) ? 'lb' : 'pcs'})`;
  }).join(', ').slice(0, 1000);
}
function deliveryDateText(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}
function matchesDeliveryTemplate(template) {
  const components = template.components || [];
  const body = components.find(part => part.type === 'BODY')?.text || '';
  const indexes = [...body.matchAll(/\{\{(\d+)\}\}/g)].map(match => Number(match[1]));
  return indexes.includes(1) && indexes.includes(2) && indexes.every(index => index === 1 || index === 2 || index === 3) &&
    !components.some(part => part.type !== 'BODY' && /\{\{/.test(JSON.stringify(part)));
}
function shouldSendDeliveryMessage(before, after) {
  return !!after && ['Delivered', 'Closed'].includes(after.status) && !['Delivered', 'Closed'].includes(before?.status) && after.deliveryMessageDecision === 'send';
}
function settingsData(snapshot) { return { ...DEFAULTS, ...(snapshot.data() || {}) }; }

module.exports = (db, secret) => {
  const settingsRef = db.doc('whatsappSettings/main');
  const messages = db.collection('whatsappMessages');
  const templates = db.collection('whatsappTemplates');
  const campaigns = db.collection('whatsappCampaigns');

  async function meta(path, method = 'GET', body) {
    const config = secretConfig(secret);
    const version = /^v\d+\.\d+$/.test(config.graphVersion || '') ? config.graphVersion : 'v27.0';
    if (!validAccessToken(config.accessToken)) throw new HttpsError('failed-precondition', 'Saved Meta access token is invalid. Replace it in Firebase Secret Manager.');
    let response;
    try {
      response = await fetch(`https://graph.facebook.com/${version}/${path}`, {
        method, headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new HttpsError('unavailable', 'Could not reach Meta. Please try again.');
    }
    let result;
    try { result = await response.json(); }
    catch { throw new HttpsError('unavailable', 'Meta returned an unreadable response. Please try again.'); }
    if (!response.ok) throw new HttpsError('failed-precondition', `Meta API ${result.error?.code || response.status}: ${result.error?.message || 'Request failed'}`);
    return result;
  }
  let senderCache = { checkedAt: 0, value: null };
  async function senderReadiness() {
    if (senderCache.value && Date.now() - senderCache.checkedAt < 5 * 60000) return senderCache.value;
    const config = secretConfig(secret);
    if (!/^\d+$/.test(String(config.phoneNumberId || ''))) throw new HttpsError('failed-precondition', 'Set the WhatsApp phone number ID in Firebase Secret Manager.');
    const result = await meta(`${config.phoneNumberId}?fields=display_phone_number,verified_name,name_status,status`);
    const value = { number: result.display_phone_number, verifiedName: result.verified_name, nameStatus: result.name_status || '', status: result.status || '',
      sendReady: isSenderReady(result) };
    senderCache = { checkedAt: Date.now(), value };
    return value;
  }
  async function eligible(clientId, category) {
    const client = await db.doc(`clients/${clientId}`).get();
    const data = client.data();
    const number = phone(data?.whatsappPhone || data?.phone);
    const consent = data?.whatsappConsent || {};
    if (!client.exists || data.hidden || !number || consent.optedOut || !consent.optedIn || !consent.date || !consent.source) return null;
    if (category === 'MARKETING' && !consent.marketing) return null;
    if (category === 'UTILITY' && !consent.delivery) return null;
    return { id: clientId, name: data.name, firstName: firstName(data.name, data.firstName), phone: number };
  }
  async function enqueue({ clientId, templateId, parameters = [], mediaUrl = '', scheduledAt, source = 'manual', orderId = '', campaignId = '', key = '' }, sender) {
    const template = await templates.doc(String(templateId)).get();
    const t = template.data();
    if (!t || t.status !== 'APPROVED') throw new HttpsError('failed-precondition', 'Choose a Meta approved template.');
    if (!['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(t.category)) throw new HttpsError('failed-precondition', 'Template category is unavailable.');
    if (!Array.isArray(parameters) || parameters.length > 20 || parameters.some(value => typeof value !== 'string' || value.length > 1024)) throw new HttpsError('invalid-argument', 'Invalid template parameters.');
    const headerFormat = (t.components || []).find(part => part.type === 'HEADER')?.format;
    if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerFormat) && (!/^https:\/\/[^\s]+$/i.test(mediaUrl) || mediaUrl.length > 2000)) throw new HttpsError('invalid-argument', 'This template needs a public HTTPS media link.');
    if (mediaUrl && !/^https:\/\/[^\s]+$/i.test(mediaUrl)) throw new HttpsError('invalid-argument', 'Media link must use HTTPS.');
    const client = await eligible(String(clientId), t.category);
    if (!client) throw new HttpsError('failed-precondition', 'Client has no valid number or matching WhatsApp consent.');
    parameters = parameters.map(value => value.replaceAll('{{client_name}}', client.firstName));
    const currentSettings = settingsData(await settingsRef.get());
    if (currentSettings.mode === 'test' && !(secretConfig(secret).testRecipients || []).map(phone).includes(client.phone)) throw new HttpsError('failed-precondition', 'In test mode, this client must be an approved Meta test recipient.');
    const due = scheduledAt ? new Date(scheduledAt) : new Date();
    if (Number.isNaN(due.getTime()) || due.getTime() > Date.now() + 366 * 86400000) throw new HttpsError('invalid-argument', 'Invalid scheduled date.');
    const ref = key ? messages.doc(hash(key)) : messages.doc();
    const record = { clientId: client.id, clientName: client.name, phone: client.phone, templateId: template.id, templateName: t.name,
      language: t.language, category: t.category, parameters, mediaUrl, headerFormat: headerFormat || '', content: templateBody(t, parameters), status: due.getTime() > Date.now() ? 'Scheduled' : 'Pending',
      scheduledAt: due.toISOString(), createdAt: FieldValue.serverTimestamp(), source, orderId, campaignId, sentBy: sender,
      estimatedCost: Number(t.category === 'MARKETING' ? currentSettings.marketingRate : currentSettings.utilityRate),
      mode: currentSettings.mode, attempts: 0 };
    if (key) { try { await ref.create(record); } catch (error) { if (error.code === 6) return ref.id; throw error; } }
    else await ref.set(record);
    return ref.id;
  }

  const callable = handler => onCall({ region: REGION, secrets: [secret], enforceAppCheck: false }, handler);
  const plainCallable = handler => onCall({ region: REGION, enforceAppCheck: false }, handler);

  const whatsappGetSettings = plainCallable(async request => {
    requireStaff(request);
    const data = settingsData(await settingsRef.get());
    return { ...data, callbackUrl: 'https://whatsappwebhook-sat6c3baaq-el.a.run.app' };
  });
  const whatsappSaveSettings = plainCallable(async request => {
    requireStaff(request, true);
    const input = request.data || {};
    const data = { enabled: input.enabled === true, mode: input.mode === 'production' ? 'production' : 'test', deliveryEnabled: input.deliveryEnabled === true,
      dailyBudget: Number(input.dailyBudget) || 0, monthlyBudget: Number(input.monthlyBudget) || 0,
      utilityRate: Number(input.utilityRate) || 0, marketingRate: Number(input.marketingRate) || 0, currency: 'INR', updatedAt: FieldValue.serverTimestamp() };
    if ([data.dailyBudget, data.monthlyBudget, data.utilityRate, data.marketingRate].some(value => !Number.isFinite(value) || value < 0)) throw new HttpsError('invalid-argument', 'Budget and rates must be zero or more.');
    await settingsRef.set(data, { merge: true });
    return { ok: true };
  });
  const whatsappTestConnection = callable(async request => {
    requireStaff(request);
    return senderReadiness();
  });
  const whatsappSenderStatus = callable(async request => { requireStaff(request); return senderReadiness(); });
  const whatsappSendTest = callable(async request => {
    const sender = requireStaff(request);
    if (!(await senderReadiness()).sendReady) throw new HttpsError('failed-precondition', 'Meta has not approved the display name for the API sender number yet. Check WhatsApp Manager → Phone numbers.');
    const settings = settingsData(await settingsRef.get());
    const config = secretConfig(secret);
    const recipient = INTERNAL_TEST_RECIPIENT;
    if (!/^\d+$/.test(String(config.phoneNumberId || ''))) throw new HttpsError('failed-precondition', 'Set the WhatsApp phone number ID in the Firebase secret.');
    const template = settings.deliveryTemplateId ? (await templates.doc(settings.deliveryTemplateId).get()).data() : null;
    if (template?.status !== 'APPROVED' || template?.category !== 'UTILITY' || !matchesDeliveryTemplate(template)) throw new HttpsError('failed-precondition', 'Select an approved bakery delivery template before sending a test.');
    const parameters = ['Sonam', 'Test cake (1 lb)'];
    if (/\{\{3\}\}/.test(template.components?.find(part => part.type === 'BODY')?.text || '')) parameters.push(deliveryDateText(localDay()));
    const ref = messages.doc();
    await ref.set({ clientId: '', clientName: 'Internal test recipient', phone: recipient, templateId: settings.deliveryTemplateId, templateName: template.name, language: template.language, category: 'UTILITY', parameters, content: templateBody(template, parameters), status: 'Processing', scheduledAt: new Date().toISOString(), createdAt: FieldValue.serverTimestamp(), source: 'test', orderId: '', campaignId: '', sentBy: sender, estimatedCost: Number(settings.utilityRate || 0), mode: settings.mode, attempts: 1 });
    try {
      const result = await meta(`${config.phoneNumberId}/messages`, 'POST', { messaging_product: 'whatsapp', to: recipient, type: 'template', template: { name: template.name, language: { code: template.language }, components: [{ type: 'body', parameters: parameters.map(text => ({ type: 'text', text })) }] } });
      await ref.update({ status: 'API accepted', messageId: result.messages?.[0]?.id || '', acceptedAt: FieldValue.serverTimestamp(), sentDay: localDay(), sentMonth: localDay().slice(0, 7) });
      return { id: ref.id, recipientLastFour: recipient.slice(-4) };
    } catch (error) { await ref.update({ status: 'Failed', failureReason: errorText(error) }); throw error instanceof HttpsError ? error : new HttpsError('unavailable', errorText(error)); }
  });
  const whatsappSyncTemplates = callable(async request => {
    requireStaff(request, true);
    const config = secretConfig(secret);
    if (!/^\d+$/.test(String(config.wabaId || ''))) throw new HttpsError('failed-precondition', 'Set wabaId in MANNAM_WHATSAPP_CONFIG.');
    let path = `${config.wabaId}/message_templates?fields=id,name,language,status,category,components&limit=100`;
    let count = 0;
    for (let page = 0; page < 10; page++) {
      const result = await meta(path);
      for (const item of result.data || []) {
        await templates.doc(hash(`${item.name}|${item.language}`)).set({ ...item, syncedAt: FieldValue.serverTimestamp() }); count++;
      }
      if (!result.paging?.next) break;
      const next = new URL(result.paging.next);
      path = `${config.wabaId}/message_templates?${next.searchParams.toString()}`;
    }
    return { count };
  });
  const whatsappQueueMessage = callable(async request => {
    const sender = requireStaff(request);
    const settings = settingsData(await settingsRef.get());
    if (!settings.enabled) throw new HttpsError('failed-precondition', 'WhatsApp integration is disabled.');
    const id = await enqueue({ ...request.data, source: 'manual' }, sender);
    return { id };
  });
  const whatsappQueueCampaign = callable(async request => {
    const sender = requireStaff(request);
    const settings = settingsData(await settingsRef.get());
    if (!settings.enabled) throw new HttpsError('failed-precondition', 'WhatsApp integration is disabled.');
    const { clientIds, templateId, parameters, mediaUrl, scheduledAt, name, festival } = request.data || {};
    if (!Array.isArray(clientIds) || clientIds.length < 1 || clientIds.length > 500 || !name || String(name).length > 100) throw new HttpsError('invalid-argument', 'Select 1–500 clients and name this campaign.');
    const ref = campaigns.doc();
    await ref.set({ name: String(name).slice(0, 100), festival: String(festival || '').slice(0, 80), templateId, scheduledAt: scheduledAt || '', createdBy: sender, createdAt: FieldValue.serverTimestamp(), status: 'Queueing' });
    let queued = 0; const errors = [];
    for (const clientId of new Set(clientIds)) {
      try { await enqueue({ clientId, templateId, parameters, mediaUrl, scheduledAt, source: 'campaign', campaignId: ref.id, key: `campaign:${ref.id}:${clientId}` }, sender); queued++; }
      catch (error) { errors.push({ clientId, reason: errorText(error) }); }
    }
    await ref.update({ status: queued ? 'Queued' : 'Empty', queued, skipped: errors.length });
    return { id: ref.id, queued, skipped: errors };
  });
  const whatsappCancelCampaign = plainCallable(async request => {
    requireStaff(request);
    const id = String(request.data?.id || ''); if (!id) throw new HttpsError('invalid-argument', 'Campaign ID is required.');
    await campaigns.doc(id).update({ status: 'Cancelled' });
    const snapshot = await messages.where('campaignId', '==', id).get();
    for (const doc of snapshot.docs) if (['Pending', 'Scheduled'].includes(doc.data().status)) await doc.ref.update({ status: 'Cancelled' });
    return { ok: true };
  });
  const whatsappRetryMessage = callable(async request => {
    requireStaff(request);
    const ref = messages.doc(String(request.data?.id || ''));
    if (!(await senderReadiness()).sendReady) throw new HttpsError('failed-precondition', 'Meta must approve the API sender display name before retrying.');
    await db.runTransaction(async tx => { const snap = await tx.get(ref); if (snap.data()?.status !== 'Failed') throw new HttpsError('failed-precondition', 'Only failed messages can be retried.'); tx.update(ref, { status: 'Pending', scheduledAt: new Date().toISOString(), failureReason: '', attempts: 0 }); });
    return { ok: true };
  });
  const whatsappUpdateConsent = plainCallable(async request => {
    requireStaff(request);
    const { clientId, client, optedIn, delivery, marketing, optedOut, whatsappPhone } = request.data || {};
    if (!phone(whatsappPhone)) throw new HttpsError('invalid-argument', 'A valid WhatsApp phone number is required.');
    let ref; let profile = {};
    if (clientId) {
      ref = db.doc(`clients/${String(clientId)}`);
      if (!(await ref.get()).exists) throw new HttpsError('not-found', 'Client profile was not found.');
    } else {
      const name = String(client?.name || '').trim(); const number = String(client?.phone || '').trim();
      if (!name || name.length > 100 || !phone(number)) throw new HttpsError('invalid-argument', 'Choose a client from the order history.');
      const match = await db.collection('orders').where('phone', '==', number).limit(20).get();
      if (!match.docs.some(doc => doc.data().customer?.trim().toLowerCase() === name.toLowerCase())) throw new HttpsError('failed-precondition', 'This client is not in the order history.');
      ref = db.collection('clients').doc();
      profile = { name, firstName: firstName(name, client.firstName), lastName: String(client.lastName ?? name.split(/\s+/).slice(1).join(' ')).trim(), phone: number, address: String(client.address || '').slice(0,500), hidden: false,
        location: client.location === 'Inside complex' ? 'Inside complex' : 'Outside complex', residentReferral: client.residentReferral === true };
    }
    await ref.set({ ...profile, whatsappPhone: phone(whatsappPhone), whatsappConsent: { optedIn: optedIn === true, delivery: delivery === true, marketing: marketing === true, optedOut: optedOut === true, source: 'in person', date: new Date().toISOString() } }, { merge: true });
    return { ok: true };
  });

  async function backfillDeliveryConsent(sender) {
    const marker = db.doc('whatsappSettings/delivery-consent-backfill-v1');
    const now = new Date();
    const claimed = await db.runTransaction(async tx => {
      const previous = (await tx.get(marker)).data();
      if (previous?.status === 'complete' || (previous?.status === 'running' && now.getTime() - Date.parse(previous.startedAt || '') < 10 * 60000)) return false;
      tx.set(marker, { status: 'running', startedAt: now.toISOString(), startedBy: sender });
      return true;
    });
    if (!claimed) return { ok: true, alreadyStarted: true };
    try {
      const [profiles, orders] = await Promise.all([db.collection('clients').get(), db.collection('orders').get()]);
      const optedOutNumbers = new Set(profiles.docs.filter(doc => doc.data().whatsappConsent?.optedOut === true).map(doc => phone(doc.data().whatsappPhone || doc.data().phone)).filter(Boolean));
      const key = (name, number) => `${String(name || '').trim().toLowerCase()}|${number}`;
      const existing = new Set(profiles.docs.map(doc => key(doc.data().name, phone(doc.data().phone))));
      const hidden = new Set(profiles.docs.filter(doc => doc.data().hidden).map(doc => key(doc.data().name, phone(doc.data().phone))));
      const updates = [];
      for (const doc of profiles.docs) {
        const data = doc.data(); const number = phone(data.whatsappPhone || data.phone);
        if (!number || data.hidden || optedOutNumbers.has(number)) continue;
        const consent = data.whatsappConsent || {};
        updates.push({ ref: doc.ref, data: { whatsappPhone: number, whatsappConsent: { optedIn: true, delivery: true, marketing: consent.marketing === true, optedOut: false, source: consent.source || 'in person', date: consent.date || now.toISOString() } } });
      }
      for (const doc of orders.docs) {
        const data = doc.data(); const number = phone(data.phone); const name = String(data.customer || '').trim(); const profileKey = key(name, number);
        if (!number || !name || optedOutNumbers.has(number) || existing.has(profileKey) || hidden.has(profileKey)) continue;
        existing.add(profileKey);
        updates.push({ ref: db.collection('clients').doc(), data: { name, firstName: firstName(name, data.customerFirstName), lastName: String(data.customerLastName || name.split(/\s+/).slice(1).join(' ')).trim(), phone: String(data.phone).trim(), whatsappPhone: number,
          address: String(data.address || '').slice(0, 500), location: data.location === 'Inside complex' ? 'Inside complex' : 'Outside complex', residentReferral: data.residentReferral === true, hidden: false,
          whatsappConsent: { optedIn: true, delivery: true, marketing: false, optedOut: false, source: 'in person', date: now.toISOString() } } });
      }
      for (let start = 0; start < updates.length; start += 400) {
        const batch = db.batch();
        for (const update of updates.slice(start, start + 400)) batch.set(update.ref, update.data, { merge: true });
        await batch.commit();
      }
      await marker.set({ status: 'complete', completedAt: FieldValue.serverTimestamp(), updated: updates.length, existingProfiles: profiles.size, ordersChecked: orders.size }, { merge: true });
      return { ok: true, updated: updates.length };
    } catch (error) {
      await marker.set({ status: 'failed', failureReason: errorText(error), failedAt: FieldValue.serverTimestamp() }, { merge: true });
      throw error;
    }
  }
  const whatsappBackfillDeliveryConsent = plainCallable(async request => backfillDeliveryConsent(requireStaff(request)));

  async function processMessage(doc) {
    const data = doc.data();
    if (!['Pending', 'Scheduled', 'Blocked'].includes(data.status) || Date.parse(data.scheduledAt) > Date.now()) return;
    const settings = settingsData(await settingsRef.get());
    if (!settings.enabled) return;
    const config = secretConfig(secret);
    if (!config.accessToken || !config.phoneNumberId || !config.wabaId) return;
    if (data.source === 'delivery-test') {
      if (data.phone !== INTERNAL_TEST_RECIPIENT || !data.orderId) { await doc.ref.update({ status: 'Cancelled', failureReason: 'Invalid test copy.' }); return; }
    } else {
      const consent = await eligible(data.clientId, data.category);
      if (!consent || consent.phone !== data.phone) { await doc.ref.update({ status: 'Cancelled', failureReason: 'Client consent or number changed.' }); return; }
    }
    if (settings.mode === 'test' && !(config.testRecipients || []).map(phone).includes(data.phone)) { await doc.ref.update({ status: 'Cancelled', failureReason: 'Recipient is not on the test list.' }); return; }
    const sender = await senderReadiness();
    if (!sender.sendReady) {
      if (data.status !== 'Blocked') await doc.ref.update({ status: 'Blocked', failureReason: 'API sender display name is awaiting Meta approval.' });
      return;
    }
    const day = localDay(); const month = day.slice(0, 7);
    const daySpend = (await messages.where('sentDay', '==', day).get()).docs.reduce((sum, item) => sum + Number(item.data().estimatedCost || 0), 0);
    const monthSpend = (await messages.where('sentMonth', '==', month).get()).docs.reduce((sum, item) => sum + Number(item.data().estimatedCost || 0), 0);
    if ((settings.dailyBudget > 0 && daySpend + data.estimatedCost > settings.dailyBudget) || (settings.monthlyBudget > 0 && monthSpend + data.estimatedCost > settings.monthlyBudget)) return;
    const claimed = await db.runTransaction(async tx => { const current = await tx.get(doc.ref); if (!['Pending', 'Scheduled', 'Blocked'].includes(current.data()?.status)) return false; tx.update(doc.ref, { status: 'Processing', processingAt: FieldValue.serverTimestamp(), attempts: FieldValue.increment(1) }); return true; });
    if (!claimed) return;
    try {
      const components = data.parameters.length ? [{ type: 'body', parameters: data.parameters.map(text => ({ type: 'text', text })) }] : [];
      if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(data.headerFormat) && data.mediaUrl) components.unshift({ type: 'header', parameters: [{ type: data.headerFormat.toLowerCase(), [data.headerFormat.toLowerCase()]: { link: data.mediaUrl } }] });
      const result = await meta(`${config.phoneNumberId}/messages`, 'POST', { messaging_product: 'whatsapp', to: data.phone, type: 'template', template: { name: data.templateName, language: { code: data.language }, ...(components.length ? { components } : {}) } });
      await doc.ref.update({ status: 'API accepted', messageId: result.messages?.[0]?.id || '', acceptedAt: FieldValue.serverTimestamp(), sentDay: day, sentMonth: month, failureReason: '' });
    } catch (error) {
      const attempts = (data.attempts || 0) + 1;
      const senderNotApproved = /Meta API 131037/.test(errorText(error));
      if (senderNotApproved) senderCache.checkedAt = 0;
      await doc.ref.update({ status: senderNotApproved ? 'Blocked' : attempts >= 3 ? 'Failed' : 'Pending', scheduledAt: new Date(Date.now() + attempts * 60000).toISOString(), failureReason: errorText(error) });
    }
  }
  const whatsappProcessQueue = onSchedule({ region: REGION, schedule: 'every 1 minutes', secrets: [secret], maxInstances: 1, timeoutSeconds: 540 }, async () => {
    await backfillDeliveryConsent('one-time queue migration');
    const snapshot = await messages.where('status', 'in', ['Pending', 'Scheduled', 'Blocked']).limit(50).get();
    for (const doc of snapshot.docs) await processMessage(doc);
    const sender = await senderReadiness().catch(() => null);
    if (sender?.sendReady) {
      const failed = await messages.where('status', '==', 'Failed').limit(500).get();
      for (const doc of failed.docs) {
        const data = doc.data();
        if (!['delivery', 'delivery-test'].includes(data.source) || !/131037/.test(data.failureReason || '') || data.messageId || Date.parse(data.scheduledAt || '') < Date.now() - 24 * 3600000) continue;
        await db.runTransaction(async tx => {
          const current = await tx.get(doc.ref);
          if (current.data()?.status === 'Failed' && /131037/.test(current.data()?.failureReason || '') && !current.data()?.messageId) tx.update(doc.ref, { status: 'Pending', attempts: 0, scheduledAt: new Date().toISOString(), failureReason: '' });
        });
      }
    }
  });
  const whatsappDeliveryAutomation = onDocumentWritten({ region: REGION, document: 'orders/{orderId}', secrets: [secret] }, async event => {
    const before = event.data?.before.data(); const after = event.data?.after.data();
    if (!shouldSendDeliveryMessage(before, after)) return;
    const settings = settingsData(await settingsRef.get()); if (!settings.enabled || !settings.deliveryEnabled || !settings.deliveryTemplateId) return;
    const normalizedPhone = phone(after.phone);
    try {
      const template = (await templates.doc(settings.deliveryTemplateId).get()).data();
      const parameters = [firstName(after.customer, after.customerFirstName), deliveredProductSummary(after)];
      if (/\{\{3\}\}/.test(template?.components?.find(part => part.type === 'BODY')?.text || '')) parameters.push(deliveryDateText(after.dueDate));
      const normalizedClients = normalizedPhone ? await db.collection('clients').where('whatsappPhone', '==', normalizedPhone).limit(20).get() : null;
      const rawClients = await db.collection('clients').where('phone', '==', after.phone).limit(20).get();
      const candidates = new Map([...(normalizedClients?.docs || []), ...rawClients.docs].map(doc => [doc.id, doc]));
      const name = String(after.customer || '').trim().toLowerCase();
      const eligibleClients = [...candidates.values()].filter(doc => {
        const data = doc.data(); const consent = data.whatsappConsent || {};
        return !data.hidden && phone(data.whatsappPhone || data.phone) === normalizedPhone && consent.optedIn === true && consent.delivery === true && consent.optedOut !== true && !!consent.date && !!consent.source;
      });
      const client = eligibleClients.find(doc => String(doc.data().name || '').trim().toLowerCase() === name) || eligibleClients[0];
      if (!client) throw new Error('No client profile with delivery consent matches this order phone number.');
      await enqueue({ clientId: client.id, templateId: settings.deliveryTemplateId, parameters, source: 'delivery', orderId: event.params.orderId, key: `delivery:${event.params.orderId}` }, 'delivery review');
      if (after.deliveryMessageTestCopy === true) {
        const ref = messages.doc(hash(`delivery-test:${event.params.orderId}`));
        try { await ref.create({ clientId: '', clientName: 'Internal test', phone: INTERNAL_TEST_RECIPIENT, templateId: settings.deliveryTemplateId,
          templateName: template.name, language: template.language, category: template.category, parameters, mediaUrl: '', headerFormat: '',
          content: templateBody(template, parameters), status: 'Pending', scheduledAt: new Date().toISOString(), createdAt: FieldValue.serverTimestamp(),
          source: 'delivery-test', orderId: event.params.orderId, campaignId: '', sentBy: 'delivery review', estimatedCost: Number(settings.utilityRate || 0), mode: settings.mode, attempts: 0 }); }
        catch (error) { if (error.code !== 6) throw error; }
      }
    }
    catch (error) { await db.collection('whatsappAudit').add({ type: 'delivery_enqueue_failed', orderId: event.params.orderId, reason: errorText(error), at: FieldValue.serverTimestamp() }); }
  });
  const whatsappSetDeliveryTemplate = plainCallable(async request => {
    requireStaff(request, true);
    const ref = templates.doc(String(request.data?.id || '')); const snap = await ref.get();
    const template = snap.data();
    if (template?.status !== 'APPROVED' || template?.category !== 'UTILITY') throw new HttpsError('failed-precondition', 'Choose an approved Utility template.');
    if (!matchesDeliveryTemplate(template)) throw new HttpsError('failed-precondition', `${template.name || 'This template'} cannot be used for delivery confirmation. Its body needs {{1}} for the client name and {{2}} for products and quantity; {{3}} for the delivery date is optional.`);
    await settingsRef.set({ deliveryTemplateId: ref.id }, { merge: true }); return { ok: true };
  });

  const whatsappWebhook = onRequest({ region: REGION, secrets: [secret], cors: false }, async (req, res) => {
    const config = secretConfig(secret);
    if (req.method === 'GET') {
      if (req.query['hub.mode'] === 'subscribe' && config.verifyToken && req.query['hub.verify_token'] === config.verifyToken) return res.status(200).send(String(req.query['hub.challenge'] || ''));
      return res.sendStatus(403);
    }
    if (req.method !== 'POST' || !config.appSecret) return res.sendStatus(403);
    const signature = String(req.get('x-hub-signature-256') || '');
    if (!signatureValid(req.rawBody, signature, config.appSecret)) return res.sendStatus(403);
    for (const entry of req.body?.entry || []) for (const change of entry.changes || []) {
      for (const status of change.value?.statuses || []) {
        const id = String(status.id || ''); if (!id) continue;
        const eventKey = hash(`status:${id}:${status.status}:${status.timestamp}`);
        const eventRef = db.doc(`whatsappWebhookEvents/${eventKey}`);
        try { await eventRef.create({ kind: 'status', messageId: id, status: status.status, receivedAt: FieldValue.serverTimestamp() }); } catch (error) { if (error.code === 6) continue; throw error; }
        const found = await messages.where('messageId', '==', id).limit(1).get();
        if (found.empty) continue;
        const rank = { 'API accepted': 0, Sent: 1, Delivered: 2, Read: 3, Failed: 4 };
        const next = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed' }[status.status];
        if (!next) continue;
        const ref = found.docs[0].ref;
        await db.runTransaction(async tx => { const current = await tx.get(ref); const previous = current.data()?.status; if (previous === 'Read' || (next !== 'Failed' && (rank[previous] || 0) >= rank[next])) return;
          tx.update(ref, { status: next, [`${next.toLowerCase()}At`]: new Date(Number(status.timestamp) * 1000).toISOString(), ...(next === 'Failed' ? { failureReason: String(status.errors?.[0]?.title || 'Delivery failed').slice(0, 240) } : {}) }); });
      }
      for (const incoming of change.value?.messages || []) {
        if (!incoming.id) continue;
        const ref = db.doc(`whatsappIncoming/${hash(incoming.id)}`);
        try { await ref.create({ messageId: incoming.id, from: phone(incoming.from), type: incoming.type || '', text: String(incoming.text?.body || '').slice(0, 5000), receivedAt: new Date(Number(incoming.timestamp) * 1000).toISOString() }); } catch (error) { if (error.code !== 6) throw error; }
        if (/^(stop|unsubscribe|opt\s*out)$/i.test(String(incoming.text?.body || '').trim())) {
          const number = phone(incoming.from);
          for (const field of ['whatsappPhone', 'phone']) {
            const matches = await db.collection('clients').where(field, '==', number).get();
            for (const client of matches.docs) await client.ref.set({ whatsappConsent: { optedIn: false, delivery: false, marketing: false, optedOut: true, source: 'WhatsApp STOP', date: new Date().toISOString() } }, { merge: true });
          }
        }
      }
    }
    return res.sendStatus(200);
  });
  return { whatsappGetSettings, whatsappSaveSettings, whatsappTestConnection, whatsappSenderStatus, whatsappSendTest, whatsappSyncTemplates, whatsappQueueMessage, whatsappQueueCampaign, whatsappCancelCampaign, whatsappRetryMessage, whatsappUpdateConsent, whatsappBackfillDeliveryConsent, whatsappProcessQueue, whatsappDeliveryAutomation, whatsappSetDeliveryTemplate, whatsappWebhook };
};
module.exports.helpers = { phone, isSenderReady, templateBody, firstName, deliveredProductSummary, deliveryDateText, matchesDeliveryTemplate, shouldSendDeliveryMessage, signatureValid, localDay, validAccessToken };
