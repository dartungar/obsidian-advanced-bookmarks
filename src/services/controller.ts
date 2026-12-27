import { App, Component, Notice, TAbstractFile } from 'obsidian';
import type AdvancedBookmarksPlugin from '../main';
import type { BookmarkData, BookmarkFolder, FolderChoice } from '../types';
import { descendantIds } from '../model/data';
import { coreGroups } from '../bookmarks/parse';
import { CoreBookmarks } from '../bookmarks/core';
import { NoteIndex } from './notes';
import { BookmarkStorage } from './storage';
import { BaseSources } from '../bases/sources';

export class BookmarkController extends Component {
	readonly core: CoreBookmarks;
	readonly notes: NoteIndex;
	readonly bases: BaseSources;
	private listeners = new Set<() => void>();
	private timer: number | null = null;
	readonly storage: BookmarkStorage;
	private renameListeners = new Set<(oldPath: string, path: string) => void>();

	constructor(readonly app: App, readonly data: BookmarkData, private plugin: AdvancedBookmarksPlugin) {
		super();
		this.storage = new BookmarkStorage(plugin, data, () => this.emit());
		this.core = this.addChild(new CoreBookmarks(app, () => this.emit()));
		this.notes = new NoteIndex(app);
		this.bases = this.addChild(new BaseSources(app, () => this.emit()));
	}

	onload(): void {
		const update = () => { this.notes.invalidate(); this.bases.invalidate(); this.schedule(); };
		this.registerEvent(this.app.metadataCache.on('changed', update));
		this.registerEvent(this.app.metadataCache.on('resolved', update));
		this.registerEvent(this.app.vault.on('create', update));
		this.registerEvent(this.app.vault.on('modify', update));
		this.registerEvent(this.app.vault.on('delete', update));
		this.registerEvent(this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
			const path = file.path;
			for (const listener of this.renameListeners) listener(oldPath, path);
			this.storage.rename(oldPath, path);
			update();
		}));
		// Core Bookmarks exposes no public change event. Poll only while a view is open.
		this.plugin.registerInterval(window.setInterval(() => {
			if (this.listeners.size) { void this.core.refresh(); this.bases.poll(); }
		}, 2000));
	}

	onunload(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.listeners.clear(); this.renameListeners.clear();
	}

	subscribe(callback: () => void): () => void {
		this.listeners.add(callback);
		return () => { this.listeners.delete(callback); };
	}

	emit(): void { for (const listener of this.listeners) listener(); }

	private schedule(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => { this.timer = null; this.emit(); }, 250);
	}

	onRename(callback: (oldPath: string, path: string) => void): () => void {
		this.renameListeners.add(callback);
		return () => { this.renameListeners.delete(callback); };
	}

	saveFolder(folder: BookmarkFolder, original?: BookmarkFolder): Promise<boolean> {
		const draft = structuredClone(folder);
		const expected = original && structuredClone(original);
		return this.storage.update((data) => {
			const existing = data.folders.findIndex((item) => item.id === draft.id);
			const current = data.folders[existing];
			// Ordering can change in the background as new matches arrive.
			if (expected && (!current || JSON.stringify({ ...expected, manualOrder: undefined }) !==
				JSON.stringify({ ...current, manualOrder: undefined }))) {
				new Notice('This folder changed elsewhere. Reopen it before saving.'); return false;
			}
			const parent = draft.parentId;
			if (parent && (descendantIds(data.folders, draft.id).has(parent) ||
				!data.folders.some((item) => item.id === parent) && !coreGroups(this.core.items).some((item) => item.id === parent))) {
				new Notice('Select an existing parent outside this folder.'); return false;
			}
			if (!current) data.folders.push(draft);
			else data.folders[existing] = { ...draft, manualOrder: current.manualOrder };
			return true;
		});
	}

	async deleteFolder(id: string): Promise<void> {
		await this.storage.update((data) => {
			const ids = descendantIds(data.folders, id);
			data.folders = data.folders.filter((folder) => !ids.has(folder.id));
			for (const child of ids) delete data.folderNotes[child];
			for (const [parent, order] of Object.entries(data.itemOrder)) {
				if (ids.has(parent)) delete data.itemOrder[parent];
				else data.itemOrder[parent] = order.filter((child) => !ids.has(child));
			}
			data.collapsed = data.collapsed.filter((child) => !ids.has(child));
		});
	}

	choices(exclude?: string): FolderChoice[] {
		const excluded = exclude ? descendantIds(this.data.folders, exclude) : new Set<string>();
		const core = coreGroups(this.core.items);
		const names = new Map(core.map((item) => [item.id, item.name]));
		const name = (folder: BookmarkFolder, seen = new Set<string>()): string => {
			if (!folder.parentId || seen.has(folder.id)) return folder.name;
			seen.add(folder.id);
			const parent = this.data.folders.find((item) => item.id === folder.parentId);
			const prefix = parent ? name(parent, seen) : names.get(folder.parentId);
			return prefix ? `${prefix} / ${folder.name}` : folder.name;
		};
		return [...core, ...this.data.folders.filter((folder) => !excluded.has(folder.id)).map((folder) => ({ id: folder.id, name: name(folder) }))];
	}
}
