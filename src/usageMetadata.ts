import { fileURLToPath } from 'node:url';
import type { ModelUsageEntry, TokenUsage } from './types';

export interface StepTime {
	day: number;
	hour: number;
}

export interface Generation {
	identity?: Pick<ModelUsageEntry, 'model' | 'thinkingLevel' | 'label'>;
	day?: number;
	hour?: number;
	tokens?: TokenUsage;
}

const EMPTY_FIELDS: ReadonlyMap<number, number | Uint8Array> = new Map();
const WORKSPACE_FIELDS = new Set([1]);
const STEP_FIELDS = new Set([1, 9]);
const TIMESTAMP_FIELDS = new Set([1]);
const GEN_WRAPPER_FIELDS = new Set([1]);
const GEN_META_FIELDS = new Set([4, 21]);
const TOKEN_FIELDS = new Set([2, 3, 5, 9]);

function asBuffer(data: Uint8Array): Buffer {
	return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

function readFields(
	data: Uint8Array,
	wantedFields: ReadonlySet<number>,
	rejectRepeatedField?: number
): ReadonlyMap<number, number | Uint8Array> {
	const fields = new Map<number, number | Uint8Array>();
	let offset = 0;
	function readVarint(): number {
		let value = 0;
		for (let shift = 0; shift < 70 && offset < data.length; shift += 7) {
			const byte = data[offset++];
			value += (byte & 127) * 2 ** shift;
			if (byte < 128) { return value; }
		}
		return -1;
	}

	while (offset < data.length) {
		const tag = readVarint();
		if (tag < 8 || tag > 0xffffffff) { return EMPTY_FIELDS; }
		const field = tag >>> 3;
		if (field === rejectRepeatedField && fields.has(field)) { return EMPTY_FIELDS; }
		switch (tag & 7) {
			case 0: {
				const value = readVarint();
				if (value < 0) { return EMPTY_FIELDS; }
				if (Number.isSafeInteger(value) && wantedFields.has(field)) { fields.set(field, value); }
				break;
			}
			case 1:
				offset += 8;
				break;
			case 2: {
				const size = readVarint();
				if (size < 0 || size > data.length - offset) { return EMPTY_FIELDS; }
				if (wantedFields.has(field)) { fields.set(field, data.subarray(offset, offset + size)); }
				offset += size;
				break;
			}
			case 5:
				offset += 4;
				break;
			default:
				return EMPTY_FIELDS;
		}
	}
	return offset === data.length ? fields : EMPTY_FIELDS;
}

export function readProjectPath(data: Uint8Array): string | undefined {
	const workspace = readFields(data, WORKSPACE_FIELDS, 1).get(1);
	if (!(workspace instanceof Uint8Array)) { return undefined; }
	const root = readFields(workspace, WORKSPACE_FIELDS).get(1);
	if (!(root instanceof Uint8Array)) { return undefined; }
	const uri = asBuffer(root).toString('utf8');
	if (!uri.startsWith('file:///')) { return undefined; }
	try {
		return fileURLToPath(uri);
	} catch {
		return undefined;
	}
}

function usageKey(data: Uint8Array): string {
	return asBuffer(data).toString('base64');
}

export function indexStepDates(rows: Iterable<Record<string, unknown>>): Map<string, StepTime> {
	const dates = new Map<string, StepTime>();
	let cachedDayStart = 0;
	let cachedNextDayStart = 0;
	for (const { data } of rows) {
		if (!(data instanceof Uint8Array)) { continue; }
		const fields = readFields(data, STEP_FIELDS);
		const timestamp = fields.get(1);
		const usage = fields.get(9);
		if (!(timestamp instanceof Uint8Array) || !(usage instanceof Uint8Array) || !usage.length) { continue; }
		const seconds = readFields(timestamp, TIMESTAMP_FIELDS).get(1);
		if (typeof seconds !== 'number' || seconds <= 0 || seconds > 253402300799) { continue; }
		const timestampMs = seconds * 1000;
		const date = new Date(timestampMs);
		const hour = date.getHours();
		let day: number;
		if (timestampMs >= cachedDayStart && timestampMs < cachedNextDayStart) {
			day = cachedDayStart;
		} else {
			day = date.setHours(0, 0, 0, 0);
			const nextDay = new Date(day);
			nextDay.setDate(nextDay.getDate() + 1);
			cachedDayStart = day;
			cachedNextDayStart = nextDay.setHours(0, 0, 0, 0);
		}
		const key = usageKey(usage);
		const previous = dates.get(key);
		if (!previous) {
			dates.set(key, { day, hour });
		} else {
			dates.set(key, {
				day: previous.day === day ? day : 0,
				hour: previous.hour === hour ? hour : -1
			});
		}
	}
	return dates;
}

function readIdentity(value: number | Uint8Array | undefined): Generation['identity'] {
	if (!(value instanceof Uint8Array)) { return undefined; }
	const label = asBuffer(value).toString('utf8').trim();
	if (!label) { return undefined; }
	const level = label.match(/\s*\(([^()]+)\)$/);
	const model = level ? label.slice(0, level.index).trim() : label;
	return { label, model, thinkingLevel: level ? level[1].trim() : '' };
}

export function readGeneration(data: Uint8Array, dates: ReadonlyMap<string, StepTime>): Generation | undefined {
	const metadata = readFields(data, GEN_WRAPPER_FIELDS).get(1);
	if (!(metadata instanceof Uint8Array)) { return undefined; }
	const fields = readFields(metadata, GEN_META_FIELDS);
	const identity = readIdentity(fields.get(21));
	const usage = fields.get(4);
	if (!(usage instanceof Uint8Array)) { return identity ? { identity } : undefined; }
	const tokens = readTokenUsage(usage);
	const stepTime = dates.size > 0 ? dates.get(usageKey(usage)) : undefined;
	const day = stepTime?.day;
	const hour = stepTime && stepTime.hour >= 0 ? stepTime.hour : undefined;
	if (!identity && !tokens && day === undefined) { return undefined; }
	return { identity, day, hour, tokens };
}

function readTokenUsage(usage: Uint8Array): TokenUsage | undefined {
	const fields = readFields(usage, TOKEN_FIELDS);
	const count = (field: number) => {
		const value = fields.get(field);
		return typeof value === 'number' ? value : 0;
	};
	const input = count(2);
	const output = count(3);
	const cached = count(5);
	if (!input && !output && !cached) { return undefined; }
	return { input, output, cached, thinking: count(9) };
}
