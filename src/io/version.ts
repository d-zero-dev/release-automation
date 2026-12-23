import { readFileSync } from 'node:fs';

/**
 * The version of this package. It is read when the module loads, before any
 * command runs: in the repository of the package itself, generating a release
 * rewrites the file it comes from.
 */
export const PACKAGE_VERSION: string = (
	JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
		version: string;
	}
).version;
