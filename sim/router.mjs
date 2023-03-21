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

export function compatibleDonors(recipientType, donors) {
  if (!COMPATIBLE_DONORS[recipientType]) throw new RangeError('Unsupported recipient blood type: ' + recipientType);
  if (!Array.isArray(donors)) throw new TypeError('donors must be an array');
  const allowed = COMPATIBLE_DONORS[recipientType];
  return donors.filter((d) => d && d.active === true && allowed.includes(d.bloodType));
}

export function eligibility(donor, requestIso, cooldownDays = 90) {
  if (!donor || donor.active !== true) return { eligible: false, reason: 'inactive' };
  const at = Date.parse(requestIso);
  if (!Number.isFinite(at)) throw new RangeError('requestIso must be a timestamp');
  if (!donor.lastDonation) return { eligible: true, reason: 'ready', waitDays: null };
  const last = Date.parse(donor.lastDonation + 'T00:00:00Z');
  if (!Number.isFinite(last)) return { eligible: false, reason: 'invalid-date' };
  const requestDay = Date.parse(new Date(at).toISOString().slice(0, 10) + 'T00:00:00Z');
  const waitDays = Math.floor((requestDay - last) / DAY_MS);
  if (waitDays < cooldownDays) return { eligible: false, reason: 'cooldown', waitDays };
  return { eligible: true, reason: 'ready', waitDays };
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const donors = JSON.parse(readFileSync(process.argv[2] || path.join(here, 'donors.json'), 'utf8'));
  const request = JSON.parse(readFileSync(process.argv[3] || path.join(here, 'request.json'), 'utf8'));
  const candidates = compatibleDonors(request.recipientType, donors).filter((d) => eligibility(d, request.requestedAt).eligible);
  process.stdout.write(JSON.stringify({ requestId: request.requestId, candidates: candidates.map((d) => ({ id: d.id, bloodType: d.bloodType, km: d.km })) }, null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();