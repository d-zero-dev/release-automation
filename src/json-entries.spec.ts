import { describe, expect, test } from 'vitest';

import { jsonEntries } from './json-entries.js';

const values = (text: string, open = 0) =>
	jsonEntries(text, open).map(({ key, start, end }) => [key, text.slice(start, end)]);

describe('jsonEntries', () => {
	test('finds the members of an object, whatever their values hold', () => {
		const text = String.raw`{ "a": 1, "b\"": "}, \" ]" , "c": { "a": [ 2 ] }, "d":[],"e" : null }`;
		expect(values(text)).toEqual([
			['a', '1'],
			['b"', String.raw`"}, \" ]"`],
			['c', '{ "a": [ 2 ] }'],
			['d', '[]'],
			['e', 'null'],
		]);
	});

	test('finds the elements of an array inside a text', () => {
		const text = '{"x": [ {"y": []}, "s", -1.5e3, [true] ], "z": 0}';
		expect(values(text, text.indexOf('['))).toEqual([
			[null, '{"y": []}'],
			[null, '"s"'],
			[null, '-1.5e3'],
			[null, '[true]'],
		]);
	});

	test('an empty object or array has none', () => {
		expect(jsonEntries('{ }', 0)).toEqual([]);
		expect(jsonEntries('[]', 0)).toEqual([]);
	});
});
