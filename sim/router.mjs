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
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}

export function maskContact(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).replace(/[^\d+]/g, '');
  if (text.length <= 4) return '****';
  if (text.length <= 7) return text.slice(0, 2) + '*'.repeat(text.length - 4) + text.slice(-2);
  return text.slice(0, 2) + '*'.repeat(Math.max(3, text.length - 6)) + text.slice(-4);
}

function maskName(name) {
  const parts = String(name).trim().split(/\s+/);
  return parts.length > 1 ? parts[0] + ' ' + parts[parts.length - 1][0].toUpperCase() + '.' : parts[0];
}

export function validateRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new TypeError('request must be an object');
  if (typeof request.requestId !== 'string' || !request.requestId.trim()) throw new RangeError('requestId is required');
  if (!BLOOD_TYPES.includes(request.recipientType)) throw new RangeError('Unsupported recipient blood type: ' + request.recipientType);
  if (request.urgency !== 'standard' && request.urgency !== 'critical') throw new RangeError('urgency must be standard or critical');
  if (typeof request.requestedAt !== 'string' || !ISO_TIMESTAMP.test(request.requestedAt)) throw new RangeError('requestedAt must be an ISO timestamp with zone');
  if (parseDay(request.requestedAt.slice(0, 10)) === null) throw new RangeError('requestedAt has an invalid calendar date');
  const at = Date.parse(request.requestedAt);
  if (!Number.isFinite(at)) throw new RangeError('requestedAt is not a real timestamp');
  const dayMs = parseDay(new Date(at).toISOString().slice(0, 10));
  if (dayMs === null) throw new RangeError('requestedAt has an invalid date');
  return { dayMs };
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('options must be an object');
  const limit = options.limit === undefined ? 5 : options.limit;
  const minMatches = options.minMatches === undefined ? Math.min(3, limit) : options.minMatches;
  const cooldownDays = options.cooldownDays === undefined ? 90 : options.cooldownDays;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new RangeError('limit must be an integer from 1 to 20');
  if (!Number.isInteger(minMatches) || minMatches < 1 || minMatches > limit) throw new RangeError('minMatches must be an integer from 1 to limit');
  if (!Number.isInteger(cooldownDays) || cooldownDays < 1 || cooldownDays > 3650) throw new RangeError('cooldownDays must be an integer from 1 to 3650');
  return { limit, minMatches, cooldownDays };
}

export function eligibility(donor, dayMs, cooldownDays = 90) {
  if (!donor || donor.active !== true) return { eligible: false, reason: 'inactive' };
  if (donor.lastDonation === undefined || donor.lastDonation === null || donor.lastDonation === '') return { eligible: true, reason: 'ready', waitDays: null, readyOn: null };
  const lastMs = parseDay(donor.lastDonation);
  if (lastMs === null || lastMs > dayMs) return { eligible: false, reason: 'invalid-date' };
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
  const settings = validateOptions(options);
  const allowed = COMPATIBLE_DONORS[request.recipientType];
  const primaryRadius = RADIUS_KM[request.urgency];
  const relaxedRadius = RELAXED_RADIUS_KM[request.urgency];
  const skipped = { invalidRecord: 0, duplicateId: 0, inactive: 0, incompatible: 0, cooldown: 0, outOfRange: 0 };
  const seen = new Set();
  const candidates = [];
  let eligibleCompatible = 0;
  for (const donor of donors) {
    if (!donor || typeof donor !== 'object' || Array.isArray(donor)) { skipped.invalidRecord += 1; continue; }
    const id = typeof donor.id === 'string' ? donor.id.trim() : '';
    const name = typeof donor.name === 'string' ? donor.name.trim() : '';
    if (!id || !name || !BLOOD_TYPES.includes(donor.bloodType) || !Number.isFinite(donor.km) || donor.km < 0) { skipped.invalidRecord += 1; continue; }
    if (seen.has(id)) { skipped.duplicateId += 1; continue; }
    seen.add(id);
    if (donor.active !== true) { skipped.inactive += 1; continue; }
    if (!allowed.includes(donor.bloodType)) { skipped.incompatible += 1; continue; }
    const check = eligibility(donor, dayMs, settings.cooldownDays);
    if (check.reason === 'invalid-date') { skipped.invalidRecord += 1; continue; }
    if (!check.eligible) { skipped.cooldown += 1; continue; }
    eligibleCompatible += 1;
    if (donor.km > relaxedRadius) { skipped.outOfRange += 1; continue; }
    const exactType = donor.bloodType === request.recipientType;
    const townMatch = String(donor.town || '').trim().toLowerCase() === String(request.town || '').trim().toLowerCase();
    const score = Number((donor.km + (exactType ? 0 : 4) + (townMatch ? -2 : 0) + (check.waitDays !== null && check.waitDays < 120 ? 1.5 : 0)).toFixed(2));
    candidates.push({ donor: { ...donor, id, name, town: typeof donor.town === 'string' ? donor.town.trim() : '' }, check, exactType, score });
  }
  const byScore = (a, b) => a.score - b.score || a.donor.km - b.donor.km || a.donor.id.localeCompare(b.donor.id);
  const allSorted = candidates.slice().sort(byScore);
  const primary = allSorted.filter((c) => c.donor.km <= primaryRadius);
  const relaxed = primary.length < settings.minMatches;
  const pool = relaxed ? allSorted : primary;
  const selected = pool.slice(0, settings.limit).map(({ donor, check, exactType, score }) => ({
    id: donor.id, displayName: maskName(donor.name), bloodType: donor.bloodType, town: donor.town, km: donor.km,
    score, exactType, waitDays: check.waitDays, readyOn: check.readyOn, contactMasked: maskContact(donor.phone)
  }));
  const warnings = [];
  if (relaxed) warnings.push('expanded_search_radius');
  if (selected.length < settings.minMatches) warnings.push('shortage_fewer_than_' + settings.minMatches);
  return {
    requestId: request.requestId.trim(), recipientType: request.recipientType, urgency: request.urgency,
    hospital: typeof request.hospital === 'string' ? request.hospital.trim() : '', town: typeof request.town === 'string' ? request.town.trim() : '',
    generatedAt: request.requestedAt, radiusKm: relaxed ? relaxedRadius : primaryRadius, relaxedRadius: relaxed,
    eligibleCompatible, skipped, warnings, selected
  };
}

export function parseCliArgs(argv) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--limit' || arg === '--min') {
      if (i + 1 >= argv.length) throw new RangeError(arg + ' requires a value');
      options[arg === '--limit' ? 'limit' : 'minMatches'] = Number(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--')) {
      throw new RangeError('Unknown option: ' + arg);
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

function runCli() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const { positional, options } = parseCliArgs(process.argv.slice(2));
  const donorsPath = path.resolve(positional[0] || path.join(here, 'donors.json'));
  const requestPath = path.resolve(positional[1] || path.join(here, 'request.json'));
  const donors = JSON.parse(readFileSync(donorsPath, 'utf8'));
  const request = JSON.parse(readFileSync(requestPath, 'utf8'));
  process.stdout.write(JSON.stringify(buildPingPlan(donors, request, options), null, 2) + '\n');
}

const invokedDirectly = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try { runCli(); } catch (error) { process.stderr.write('error: ' + error.message + '\n'); process.exitCode = 1; }
}