import { Notice } from 'obsidian';
import type AdvancedBookmarksPlugin from '../main';
import type { BookmarkData } from '../types';
import { loadBookmarkData, updateNotePaths } from '../model/data';

type Change = (data: BookmarkData) => boolean | void | Promise<boolean>;

/** Apply queued edits to the latest persisted data. */
export class BookmarkStorage {
	private pending = Promise.resolve();
	private renames: [string, string][] | null = null;

	constructor(private plugin: AdvancedBookmarksPlugin, private data: BookmarkData, private changed: () => void) {}

	/** Coalesce consecutive rename events, preserving their order relative to user edits. */
	rename(oldPath: string, path: string): void {
		if (this.renames) { this.renames.push([oldPath, path]); return; }
		const batch: [string, string][] = [[oldPath, path]];
		this.renames = batch;
		void this.enqueue((data) => {
			let changed = false;
			for (const [from, to] of batch) if (updateNotePaths(data, from, to)) changed = true;
			return changed;
		}, batch);
	}

	update(change?: Change): Promise<boolean> {
		this.renames = null;
		return this.enqueue(change);
	}

	private enqueue(change?: Change, batch?: [string, string][]): Promise<boolean> {
		const operation = this.pending.then(async () => {
			if (this.renames === batch) this.renames = null;
			const current = loadBookmarkData(await this.plugin.loadData() as unknown);
			const next = structuredClone(current);
			const write = change && await change(next) !== false;
			if (write) await this.plugin.saveData(next);
			const committed = write ? loadBookmarkData(next) : current;
			if (write || JSON.stringify(committed) !== JSON.stringify(this.data)) {
				Object.assign(this.data, committed);
				this.changed();
			}
			return Boolean(write);
		});
		const result = operation.catch(() => {
			new Notice(change ? 'Could not save bookmark settings. Check vault storage and try again.'
				: 'Could not reload bookmark settings. Check vault storage and try again.');
			return false;
		});
		this.pending = result.then(() => {});
		return result;
	}
}
