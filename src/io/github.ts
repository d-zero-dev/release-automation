import type { HttpResponse, RequestLimits } from './http.js';

import { send } from './http.js';

/**
 * A minimal GitHub REST and GraphQL client for one repository.
 * @example
 * const gh = createGitHub({ token: process.env.GH_TOKEN!, repository: 'owner/name' });
 * await gh.rest('GET', '/repos/{repo}/pulls?state=open');
 */
export interface GitHub {
	readonly repository: string;
	/**
	 * Calls a REST endpoint. `{repo}` in the path is replaced with the repository.
	 * @returns The parsed JSON response, or `null` for an empty one
	 */
	rest<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
	/** Follows the `next` links of a list endpoint and returns every item. */
	paginate<T = unknown>(path: string): Promise<T[]>;
	/** Calls the GraphQL endpoint. */
	graphql<T = unknown>(query: string, variables: Record<string, unknown>): Promise<T>;
}

/**
 * An error response of the GitHub API.
 * @example
 * if (error instanceof GitHubError && error.status === 404) {}
 */
export class GitHubError extends Error {
	readonly status: number;

	/**
	 * @param status - The HTTP status
	 * @param message - The request and the response body
	 */
	constructor(status: number, message: string) {
		super(`GitHub API ${status}: ${message}`);
		this.status = status;
	}
}

const API = 'https://api.github.com';

/**
 * A request ends after {@link REQUEST_TIMEOUT_MS}, and a GET is tried again
 * when GitHub does not answer or answers with a 5xx (see {@link send}).
 * @param options - The token and the repository, and the limits of a request
 * @param options.token - A token with the permissions the command needs
 * @param options.repository - `owner/name`
 * @returns The client
 * @example
 * createGitHub({ token, repository: process.env.GITHUB_REPOSITORY! });
 */
export function createGitHub(
	options: {
		readonly token: string;
		readonly repository: string;
	} & RequestLimits,
): GitHub {
	const headers = {
		authorization: `Bearer ${options.token}`,
		accept: 'application/vnd.github+json',
		'x-github-api-version': '2022-11-28',
		'user-agent': '@d-zero/release-automation',
	};
	const url = (path: string) =>
		path.startsWith('http')
			? path
			: `${API}${path.replaceAll('{repo}', options.repository)}`;

	/**
	 * @param method - The HTTP method
	 * @param path - The path or URL
	 * @param body - The JSON body
	 * @returns The response
	 */
	async function request(
		method: string,
		path: string,
		body?: unknown,
	): Promise<HttpResponse> {
		const response = await send(
			{
				name: path,
				url: url(path),
				method,
				headers:
					body === undefined
						? headers
						: { ...headers, 'content-type': 'application/json' },
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			},
			options,
		);
		if (!response.ok) {
			throw new GitHubError(response.status, `${method} ${path}: ${response.text}`);
		}
		return response;
	}

	return {
		repository: options.repository,
		async rest<T>(method: string, path: string, body?: unknown): Promise<T> {
			const { text } = await request(method, path, body);
			return (text === '' ? null : JSON.parse(text)) as T;
		},
		async paginate<T>(path: string): Promise<T[]> {
			const items: T[] = [];
			let next: string | null = url(
				`${path}${path.includes('?') ? '&' : '?'}per_page=100`,
			);
			while (next !== null) {
				const response: HttpResponse = await request('GET', next);
				const page = JSON.parse(response.text) as T[] | Record<string, unknown>;
				if (Array.isArray(page)) {
					items.push(...page);
				} else {
					const list = Object.values(page).find((value) => Array.isArray(value)) as
						| T[]
						| undefined;
					items.push(...(list ?? []));
				}
				const link = response.headers.get('link') ?? '';
				next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1] ?? null;
			}
			return items;
		},
		async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
			const { text } = await request('POST', '/graphql', { query, variables });
			const result = JSON.parse(text) as { data?: T; errors?: unknown[] };
			if (result.errors && result.errors.length > 0) {
				throw new Error(`GitHub GraphQL: ${JSON.stringify(result.errors)}`);
			}
			return result.data as T;
		},
	};
}
