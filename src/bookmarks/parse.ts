import type { CoreBookmark } from '../types';
import { record } from '../model/data';

function fileLabel(path: string, subpath: string): string {
	const filename = path.slice(path.lastIndexOf('/') + 1);
	return filename.replace(/\.md$/i, '') + subpath;
}

/** IDs are global to the tree. Keep existing live IDs when colliding items change places. */
export function parseBookmarks(raw: unknown, previous: CoreBookmark[] = []): CoreBookmark[] {
	const known = new Map<Record<string, unknown>, string>();
	const reserved = new Set<string>();
	function reserve(entries: unknown, depth: number) {
		if (!Array.isArray(entries) || depth > 100) return;
		for (const entry of entries as unknown[]) {
			const item = record(entry);
			if (!item) continue;
			const id = known.get(item);
			if (id) reserved.add(id);
			reserve(item.items, depth + 1);
		}
	}
	function remember(items: CoreBookmark[]) {
		for (const item of items) {
			if (typeof item.original.ctime === 'number') {
				known.set(item.original, item.id);
			}
			remember(item.items);
		}
	}
	remember(previous);
	if (known.size) reserve(raw, 0);
	const counts = new Map<string, number>();
	function parse(entries: unknown, ancestors: string, depth: number): CoreBookmark[] {
		if (!Array.isArray(entries) || depth > 100) return [];
		const bookmarks: CoreBookmark[] = [];
		for (const [index, entry] of (entries as unknown[]).entries()) {
			const item = record(entry);
			if (!item || typeof item.type !== 'string') continue;
			const string = (key: string) => typeof item[key] === 'string' ? item[key] : '';
			const path = string('path'), subpath = string('subpath');
			const fallback = path || string('query') || string('url') || item.type;
			const title = string('title') || (item.type === 'file' && path ? fileLabel(path, subpath) : fallback);
			const base = typeof item.ctime === 'number' ? `core:${item.type}:${item.ctime}`
				: `core:${ancestors}/${encodeURIComponent(string('title') || fallback)}:${index}`;
			let id = known.get(item);
			if (!id) {
				let count = counts.get(base) ?? 0;
				do {
					id = count ? `${base}:${count}` : base;
					count++;
				} while (reserved.has(id));
				counts.set(base, count);
			}
			bookmarks.push({ id, type: item.type, title, path, subpath, query: string('query'), url: string('url'),
				items: parse(item.items, id, depth + 1), original: item });
		}
		return bookmarks;
	}
	return parse(raw, '', 0);
}

export function findBookmark(items: CoreBookmark[], id: string): CoreBookmark | undefined {
	for (const item of items) {
		if (item.id === id) return item;
		const child = findBookmark(item.items, id);
		if (child) return child;
	}
	return undefined;
}

export function coreGroups(bookmarks: CoreBookmark[], prefix = ''): { id: string; name: string }[] {
	return bookmarks.flatMap((item) => {
		if (item.type !== 'group') return [];
		const name = prefix ? `${prefix} / ${item.title}` : item.title;
		return [{ id: item.id, name }, ...coreGroups(item.items, name)];
	});
}
