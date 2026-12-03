/**
 * Changes the first `"version": "<string>"` of a JSON text (the version of a
 * `package.json` or a `lerna.json`) and leaves the rest of the text as it is.
 *
 * The text is not parsed and written again: `lerna version` writes
 * `lerna.json` with two-space indentation, a long array on several lines and
 * no final newline, and a release commit that carries that differs from the
 * style of the repository in more than the version. The bot's commit does not
 * pass the repository's formatter, so the difference would stay and come back
 * with every release. A nested key such as `command.version` is an object, not
 * a string, so it does not match.
 *
 * The result is read as JSON again to check that the top-level `version` is
 * the new one. Only the first string `"version"` is changed, so a text with
 * none, or one whose first is nested (a `scripts.version` before the
 * top-level key), is refused: it would otherwise go out with the wrong version
 * in it.
 * @param text - The JSON text
 * @param version - The new version
 * @param file - The name of the file, for the error
 * @returns The text with the new version
 * @throws {Error} When the text is not JSON, or its top-level `version` is not the new version after the change
 * @example
 * withVersion('{\n\t"version": "1.2.3"\n}\n', '1.3.0', 'package.json'); // '{\n\t"version": "1.3.0"\n}\n'
 */
export function withVersion(text: string, version: string, file: string): string {
	const result = text.replace(
		/("version"\s*:\s*")[^"]*(")/,
		(_match, before: string, after: string) => `${before}${version}${after}`,
	);
	let parsed: { version?: unknown };
	try {
		parsed = JSON.parse(result) as { version?: unknown };
	} catch {
		throw new Error(`${file} is not JSON`);
	}
	if (parsed.version !== version) {
		throw new Error(
			`${file} has no top-level "version" string that can be changed to ${version}`,
		);
	}
	return result;
}
