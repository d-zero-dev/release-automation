/** A string, a bracket, or a run of the other characters of a value (a number, `true`, `false`, `null`). */
const TOKEN = /"(?:[^"\\]|\\.)*"|[[\]{}]|[^\s",:[\]{}]+/g;

/**
 * Where a member of an object, or an element of an array, is in a JSON text.
 * @example
 * const entry: JsonEntry = { key: 'a', start: 6, end: 7 };
 */
export interface JsonEntry {
	/** The name of the member; `null` for an element of an array. */
	readonly key: string | null;
	/** The offset of the first character of the value. */
	readonly start: number;
	/** The offset after the last character of the value. */
	readonly end: number;
}

/**
 * Finds the direct members or elements of an object or an array in a JSON
 * text, so that one can be changed without writing the rest again.
 * @param text - A valid JSON text (`JSON.parse` takes it)
 * @param open - The offset of the `{` or `[`
 * @returns The members or elements, in the order of the text
 * @example
 * jsonEntries('{"a": 1}', 0); // [{ key: 'a', start: 6, end: 7 }]
 */
export function jsonEntries(text: string, open: number): JsonEntry[] {
	const isObject = text[open] === '{';
	const entries: JsonEntry[] = [];
	let key: string | null = null;
	let start: number | null = null;
	let depth = 0;
	for (const match of text.slice(open + 1).matchAll(TOKEN)) {
		const [token] = match;
		const at = open + 1 + match.index;
		if (token === '{' || token === '[') {
			start ??= at;
			depth++;
			continue;
		}
		if (token === '}' || token === ']') {
			if (depth === 0) {
				break;
			}
			depth--;
		}
		if (depth > 0) {
			continue;
		}
		if (isObject && key === null) {
			key = JSON.parse(token) as string;
			continue;
		}
		entries.push({ key, start: start ?? at, end: at + token.length });
		key = null;
		start = null;
	}
	return entries;
}
