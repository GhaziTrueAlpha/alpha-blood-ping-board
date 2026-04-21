import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BLOOD_TYPES = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
export const COMPATIBLE_DONORS = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+']
};
const DAY_MS = 86400000;
export const RADIUS_KM = { standard: 20, critical: 35 };
export const RELAXED_RADIUS_KM = { standard: 45, critical: 75 };

export function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}

export function maskContact(raw) {
  const text = String(raw || '').replace(/[^\d+]/g, '');
  if (text.length <= 4) return '****';
  return text.slice(0, 2) + '*'.repeat(Math.max(3, text.length - 6)) + text.slice(-4);
}

function maskName(name) {
  const parts = String(name).trim().split(/\s+/);
  return parts.length > 1 ? parts[0] + ' ' + parts[parts.length - 1][0].toUpperCase() + '.' : parts[0];
}

export function validateRequest(request) {
  if (!request || typeof request !== 'object') throw new TypeError('request must be an object');
  if (typeof request.requestId !== 'string' || !request.requestId.trim()) throw new RangeError('requestId is required');
  if (!BLOOD_TYPES.includes(request.recipientType)) throw new RangeError('Unsupported recipient blood type: ' + request.recipientType);
  if (request.urgency !== 'standard' && request.urgency !== 'critical') throw new RangeError('urgency must be standard or critical');
  const at = Date.parse(request.requestedAt);
  if (!Number.isFinite(at)) throw new RangeError('requestedAt must be an ISO timestamp');
  return { dayMs: parseDay(new Date(at).toISOString().slice(0, 10)) };
}

export function eligibility(donor, dayMs, cooldownDays = 90) {
  if (!donor || donor.active !== true) return { eligible: false, reason: 'inactive' };
  if (!donor.lastDonation) return { eligible: true, reason: 'ready', waitDays: null, readyOn: null };
  const lastMs = parseDay(donor.lastDonation);
  if (lastMs === null) return { eligible: false, reason: 'invalid-date' };
  const waitDays = Math.floor((dayMs - lastMs) / DAY_MS);
  const readyOn = new Date(lastMs + cooldownDays * DAY_MS).toISOString().slice(0, 10);
  if (waitDays < cooldownDays) return { eligible: false, reason: 'cooldown', waitDays, readyOn };
  return { eligible: true, reason: 'ready', waitDays, readyOn };
}

export function compatibleDonors(recipientType, donors) {
  if (!COMPATIBLE_DONORS[recipientType]) throw new RangeError('Unsupported recipient blood type: ' + recipientType);
  if (!Array.isArray(donors)) throw new TypeError('donors must be an array');
  const allowed = COMPATIBLE_DONORS[recipientType];
  return donors.filter((d) => d && d.active === true && allowed.includes(d.bloodType));
}

export function buildPingPlan(donors, request, options = {}) {
  const { dayMs } = validateRequest(request);
  if (!Array.isArray(donors)) throw new TypeError('donors must be an array');
  const limit = options.limit === undefined ? 5 : options.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new RangeError('limit must be an integer from 1 to 20');
  const allowed = COMPATIBLE_DONORS[request.recipientType];
  const primaryRadius = RADIUS_KM[request.urgency];
  const radiusKm = primaryRadius;
  const skipped = { inactive: 0, incompatible: 0, cooldown: 0, outOfRange: 0 };
  const candidates = [];
  for (const donor of donors) {
    if (!donor || donor.active !== true) { skipped.inactive += 1; continue; }
    if (!allowed.includes(donor.bloodType)) { skipped.incompatible += 1; continue; }
    const check = eligibility(donor, dayMs);
    if (!check.eligible) { skipped.cooldown += 1; continue; }
    if (!Number.isFinite(donor.km) || donor.km < 0 || donor.km > radiusKm) { skipped.outOfRange += 1; continue; }
    const exactType = donor.bloodType === request.recipientType;
    const townMatch = String(donor.town || '').trim().toLowerCase() === String(request.town || '').trim().toLowerCase();
    const score = Number((donor.km + (exactType ? 0 : 4) + (townMatch ? -2 : 0) + (check.waitDays !== null && check.waitDays < 120 ? 1.5 : 0)).toFixed(2));
    candidates.push({ donor, check, exactType, score });
  }
  candidates.sort((a, b) => a.score - b.score || a.donor.km - b.donor.km || a.donor.id.localeCompare(b.donor.id));
  const selected = candidates.slice(0, limit).map(({ donor, check, exactType, score }) => ({
    id: donor.id, displayName: maskName(donor.name), bloodType: donor.bloodType, town: donor.town, km: donor.km,
    score, exactType, waitDays: check.waitDays, readyOn: check.readyOn, contactMasked: maskContact(donor.phone)
  }));
  return { requestId: request.requestId.trim(), recipientType: request.recipientType, urgency: request.urgency, hospital: request.hospital, town: request.town, generatedAt: request.requestedAt, radiusKm, relaxedRadius: false, skipped, selected };
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const donors = JSON.parse(readFileSync(process.argv[2] || path.join(here, 'donors.json'), 'utf8'));
  const request = JSON.parse(readFileSync(process.argv[3] || path.join(here, 'request.json'), 'utf8'));
  process.stdout.write(JSON.stringify(buildPingPlan(donors, request), null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();