import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOOD_TYPES, COMPATIBLE_DONORS, buildPingPlan, compatibleDonors, eligibility, maskContact, parseDay } from './router.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REQUEST = { requestId: 't1', recipientType: 'A+', urgency: 'standard', hospital: 'Clinic', town: 'Riverside', requestedAt: '2026-12-20T08:00:00Z' };
const makeDonor = (over = {}) => ({ id: 'd1', name: 'Maya Torres', bloodType: 'A+', town: 'Riverside', km: 4, lastDonation: '2026-08-01', active: true, phone: '+15550101', ...over });
const day = parseDay('2026-12-20');

test('compatibility matrix follows red-cell donor rules', () => {
  assert.equal(BLOOD_TYPES.length, 8);
  assert.deepEqual(COMPATIBLE_DONORS['O-'], ['O-']);
  assert.equal(COMPATIBLE_DONORS['AB+'].length, 8);
  assert.deepEqual(COMPATIBLE_DONORS['A+'], ['O-', 'O+', 'A-', 'A+']);
  assert.equal(compatibleDonors('A+', [makeDonor(), makeDonor({ id: 'd2', bloodType: 'B+' })]).length, 1);
});

test('calendar day parser rejects impossible dates', () => {
  assert.equal(typeof parseDay('2024-02-29'), 'number');
  assert.equal(parseDay('2026-02-29'), null);
  assert.equal(parseDay('2026-2-3'), null);
});

test('cooldown allows exactly day 90 and blocks day 89', () => {
  const ready = eligibility(makeDonor({ lastDonation: '2026-09-21' }), day);
  assert.equal(ready.eligible, true);
  assert.equal(ready.waitDays, 90);
  assert.equal(ready.readyOn, '2026-12-20');
  const blocked = eligibility(makeDonor({ lastDonation: '2026-09-22' }), day);
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.reason, 'cooldown');
  assert.equal(blocked.readyOn, '2026-12-21');
  assert.equal(eligibility(makeDonor({ active: false }), day).reason, 'inactive');
  assert.equal(eligibility(makeDonor({ lastDonation: '' }), day).waitDays, null);
  assert.equal(eligibility(makeDonor({ lastDonation: '2026-12-25' }), day).reason, 'invalid-date');
});

test('contact masking preserves only a short prefix and suffix', () => {
  assert.equal(maskContact('+1 (555) 0101'), '+1***0101');
  assert.equal(maskContact('12'), '****');
  assert.equal(maskContact('1234567'), '12***67');
});

test('plan ranks exact town matches first and skips cooldown and incompatible donors', () => {
  const donors = [
    makeDonor(),
    makeDonor({ id: 'd2', name: 'Owen Kim', bloodType: 'O-', km: 2, lastDonation: '2026-09-21', phone: '+15550102' }),
    makeDonor({ id: 'd3', bloodType: 'A+', km: 10, lastDonation: '2026-10-01' }),
    makeDonor({ id: 'd4', bloodType: 'B+', km: 5 }),
    makeDonor({ id: 'd6', name: 'Noah Silva', bloodType: 'O+', town: 'Lakeside', km: 3, lastDonation: '' })
  ];
  const plan = buildPingPlan(donors, REQUEST);
  assert.deepEqual(plan.selected.map((d) => d.id), ['d1', 'd2', 'd6']);
  assert.equal(plan.selected[0].displayName, 'Maya T.');
  assert.equal(plan.relaxedRadius, false);
  assert.equal(plan.skipped.cooldown, 1);
  assert.equal(plan.skipped.incompatible, 1);
  assert.equal(plan.selected[1].contactMasked, '+1***0102');
});

test('critical shortage relaxes radius and flags remaining shortage', () => {
  const donors = [makeDonor({ km: 4 }), makeDonor({ id: 'd7', name: 'Hana Sato', km: 49, lastDonation: '2026-01-15' }), makeDonor({ id: 'd8', km: 80, lastDonation: '2026-01-15' })];
  const plan = buildPingPlan(donors, { ...REQUEST, urgency: 'critical' }, { limit: 1, minMatches: 2 });
  assert.equal(plan.relaxedRadius, true);
  assert.equal(plan.radiusKm, 75);
  assert.equal(plan.selected.length, 1);
  assert.deepEqual(plan.warnings, ['expanded_search_radius', 'shortage_fewer_than_2']);
  assert.equal(plan.skipped.outOfRange, 1);
});

test('plan skips duplicate ids and malformed donor rows without throwing', () => {
  const donors = [makeDonor(), makeDonor({ km: 1 }), makeDonor({ id: 'd2', name: '' }), null, makeDonor({ id: 'd3', bloodType: 'A++' }), makeDonor({ id: 'd4', km: -2 })];
  const plan = buildPingPlan(donors, REQUEST);
  assert.deepEqual(plan.selected.map((d) => d.id), ['d1']);
  assert.equal(plan.skipped.duplicateId, 1);
  assert.equal(plan.skipped.invalidRecord, 4);
});

test('strict request and option validation rejects calendar and bound errors', () => {
  assert.throws(() => buildPingPlan([], { ...REQUEST, requestedAt: '2026-12-20 08:00' }), /ISO timestamp/);
  assert.throws(() => buildPingPlan([], { ...REQUEST, requestedAt: '2026-02-30T08:00:00Z' }), /calendar date/);
  assert.throws(() => buildPingPlan([], { ...REQUEST, recipientType: 'Z+' }), /Unsupported recipient/);
  assert.throws(() => buildPingPlan([], REQUEST, { limit: 0 }), /limit/);
  assert.throws(() => buildPingPlan([], REQUEST, { limit: 2, minMatches: 3 }), /minMatches/);
  assert.throws(() => buildPingPlan([], REQUEST, { cooldownDays: 1.5 }), /cooldownDays/);
  assert.throws(() => buildPingPlan([], REQUEST, null), /options must be an object/);
});

test('CLI emits JSON plan, honors limit flag, and rejects unknown flag', () => {
  const ok = spawnSync(process.execPath, [path.join(here, 'router.mjs'), '--limit', '4', '--min', '4'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  const plan = JSON.parse(ok.stdout);
  assert.equal(plan.requestId, 'req-2026-1220-01');
  assert.equal(plan.selected.length, 4);
  assert.equal(plan.relaxedRadius, true);
  const bad = spawnSync(process.execPath, [path.join(here, 'router.mjs'), '--limit'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /requires a value/);
});