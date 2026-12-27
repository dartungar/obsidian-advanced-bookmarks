import type { BookmarkData, BookmarkFolder, Rule } from '../types';
import { ruleFolderPath, vaultDirectory } from './paths';
import { SORT_FIELDS } from './sorting';

export function record(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function defaultData(): BookmarkData {
	return { version: 1, folders: [], folderNotes: {}, collapsed: [], itemOrder: {}, settings: { showCounts: true, showFileIcons: true, folderNoteDirectory: 'Bookmark notes' } };
}

export function parseRule(raw: unknown): Rule | null {
	const value = record(raw);
	if (!value || !['tag', 'folder', 'name', 'property'].includes(String(value.field))
		|| !['is', 'contains', 'exists'].includes(String(value.operator))) return null;
	if (typeof value.value !== 'string' || typeof value.property !== 'string') return null;
	return { field: value.field as Rule['field'], operator: value.operator as Rule['operator'],
		value: value.value, property: value.property, negate: value.negate === true };
}

export function loadBookmarkData(raw: unknown): BookmarkData {
	const data = defaultData();
	const value = record(raw);
	if (!value) return data;
	if (value.version !== undefined && value.version !== 1) throw new Error('Unsupported Advanced Bookmarks data version.');
	const ids = new Set<string>();
	if (Array.isArray(value.folders)) for (const entry of value.folders as unknown[]) {
		const folder = record(entry);
		if (!folder || typeof folder.id !== 'string' || !folder.id.startsWith('custom:') || ids.has(folder.id)
			|| typeof folder.name !== 'string' || !folder.name.trim() || !['dynamic', 'group'].includes(String(folder.kind))) continue;
		const rules: Rule[] = [];
		if (Array.isArray(folder.rules)) for (const rawRule of folder.rules as unknown[]) {
			const rule = parseRule(rawRule);
			// Preserve an invalid query as a rule that fails validation; never broaden it.
			rules.push(rule ?? { field: 'name', operator: 'is', value: '', property: '', negate: false });
		}
		ids.add(folder.id);
		const base = record(folder.base);
		data.folders.push({ id: folder.id, name: folder.name.trim(), kind: folder.kind as BookmarkFolder['kind'],
			parentId: typeof folder.parentId === 'string' ? folder.parentId : null,
			match: folder.match === 'any' ? 'any' : 'all', rules,
			source: folder.source === 'base' ? 'base' : 'rules',
			base: base ? { path: typeof base.path === 'string' ? base.path : '', view: typeof base.view === 'string' ? base.view : '' } : undefined,
			sort: Object.prototype.hasOwnProperty.call(SORT_FIELDS, String(folder.sort)) ? folder.sort as BookmarkFolder['sort'] : 'name',
			manualOrder: Array.isArray(folder.manualOrder) ? [...new Set(folder.manualOrder.filter((path): path is string => typeof path === 'string'))] : [],
			sortDirection: folder.sortDirection === 'asc' || folder.sortDirection === 'desc' ? folder.sortDirection
				: folder.sort === 'modified' ? 'desc' : 'asc' });
	}
	// Detach broken links and cycles while preserving the folders themselves.
	for (const folder of data.folders) {
		if (folder.parentId?.startsWith('custom:') && !ids.has(folder.parentId)) folder.parentId = null;
		if (descendantIds(data.folders, folder.id).has(folder.parentId ?? '')) folder.parentId = null;
	}
	const notes = record(value.folderNotes);
	if (notes) for (const [id, path] of Object.entries(notes)) {
		if (typeof path === 'string' && path) data.folderNotes[id] = path;
	}
	if (Array.isArray(value.collapsed)) data.collapsed = value.collapsed.filter((id): id is string => typeof id === 'string');
	const order = record(value.itemOrder);
	if (order) for (const [id, entries] of Object.entries(order)) if ((id === 'root' || id.startsWith('core:') || id.startsWith('custom:')) && Array.isArray(entries)) {
		data.itemOrder[id] = [...new Set(entries.filter((entry): entry is string => typeof entry === 'string'))];
	}
	const settings = record(value.settings);
	if (settings) {
		data.settings.showCounts = settings.showCounts !== false;
		data.settings.showFileIcons = settings.showFileIcons !== false;
		if (typeof settings.folderNoteDirectory === 'string') data.settings.folderNoteDirectory = settings.folderNoteDirectory;
	}
	return data;
}

export function descendantIds(folders: BookmarkFolder[], id: string): Set<string> {
	const ids = new Set([id]);
	let changed = true;
	while (changed) {
		changed = false;
		for (const folder of folders) if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
			ids.add(folder.id);
			changed = true;
		}
	}
	return ids;
}

function renamedPath(path: string, oldPath: string, newPath: string): string {
	return path === oldPath || path.startsWith(`${oldPath}/`) ? newPath + path.slice(oldPath.length) : path;
}

export function updateFolderPaths(folder: BookmarkFolder, oldPath: string, newPath: string): boolean {
	let changed = false;
	if (folder.manualOrder) folder.manualOrder = folder.manualOrder.map((path) => {
		const next = renamedPath(path, oldPath, newPath);
		if (next !== path) changed = true;
		return next;
	});
	if (folder.base) {
		const next = renamedPath(folder.base.path, oldPath, newPath);
		if (next !== folder.base.path) { folder.base.path = next; changed = true; }
	}
	for (const rule of folder.rules) {
		if (rule.field !== 'folder') continue;
		const path = ruleFolderPath(rule.value);
		const next = renamedPath(path, oldPath, newPath);
		if (next !== path) { rule.value = next; changed = true; }
	}
	return changed;
}

export function updateNotePaths(data: BookmarkData, oldPath: string, newPath: string): boolean {
	let changed = false;
	const directory = vaultDirectory(data.settings.folderNoteDirectory);
	if (directory) {
		const next = renamedPath(directory, oldPath, newPath);
		if (next !== directory) { data.settings.folderNoteDirectory = next; changed = true; }
	}
	for (const [id, path] of Object.entries(data.folderNotes)) {
		const next = renamedPath(path, oldPath, newPath);
		if (next !== path) { data.folderNotes[id] = next; changed = true; }
	}
	for (const folder of data.folders) if (updateFolderPaths(folder, oldPath, newPath)) changed = true;
	return changed;
}
