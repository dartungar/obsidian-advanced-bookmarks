import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { App } from 'obsidian';
import type AdvancedBookmarksPlugin from '../src/main';
import type { BookmarkData } from '../src/types';
import { loadBookmarkData, updateFolderPaths, updateNotePaths } from '../src/model/data';
import { BookmarkController } from '../src/services/controller';
import { FolderNotes } from '../src/services/folder-notes';

function fixture() {
	const disk = loadBookmarkData({
		folders: [{ id: 'custom:a', name: 'Projects', kind: 'dynamic', sort: 'manual', manualOrder: ['Work/B.md'],
			base: { path: 'Work/Test.base', view: 'Active' },
			rules: [{ field: 'folder', operator: 'contains', value: ' Work ', property: '' }] }],
		folderNotes: { 'custom:a': 'Work/Overview.md' },
	});
	const plugin = {
		loadData: async () => structuredClone(disk),
		saveData: async (value: BookmarkData) => { Object.assign(disk, structuredClone(value)); },
	};
	const controller = new BookmarkController({} as App, structuredClone(disk), plugin as unknown as AdvancedBookmarksPlugin);
	return { controller, disk, plugin };
}

void test('queued updates preserve external folders even before external settings notification', async () => {
	const { controller, disk } = fixture();
	const first = controller.storage.update((data) => { data.settings.showCounts = false; });
	const second = controller.storage.update((data) => { data.collapsed.push('custom:a'); });
	disk.folders.push({ ...disk.folders[0]!, id: 'custom:b', name: 'External' });
	await Promise.all([first, second]);
	assert.deepEqual(disk.folders.map((item) => item.name), ['Projects', 'External']);
	assert.equal(disk.settings.showCounts, false);
	assert.deepEqual(disk.collapsed, ['custom:a']);
	assert.deepEqual(controller.data, disk);
	disk.folders[0]!.name = 'Changed';
	await controller.storage.update();
	assert.equal(controller.data.folders[0]?.name, 'Changed');
});

void test('write failure keeps canceled edits, deletions and unlinking out of future saves', async () => {
	const { controller, plugin, disk } = fixture();
	const write = plugin.saveData;
	plugin.saveData = async () => { throw new Error('Disk full'); };
	const draft = { ...controller.data.folders[0]!, name: 'Attempt' };
	assert.equal(await controller.saveFolder(draft), false);
	draft.name = 'Canceled';
	assert.equal(controller.data.folders[0]?.name, 'Projects');
	await new FolderNotes(controller).unlink(draft.id);
	assert.equal(controller.data.folderNotes[draft.id], 'Work/Overview.md');
	await controller.deleteFolder(draft.id);
	assert.deepEqual(controller.data, disk);
	plugin.saveData = write;
	await controller.storage.update((data) => { data.collapsed.push(draft.id); });
	assert.equal(disk.folders[0]?.name, 'Projects');
	assert.equal(disk.folderNotes[draft.id], 'Work/Overview.md');
});

void test('editing across a rename preserves updated rule, Base and manual paths and rejects stale external edits', async () => {
	const { controller, disk } = fixture();
	const original = structuredClone(controller.data.folders[0]!);
	const draft = { ...structuredClone(original), name: 'Edited' };
	updateFolderPaths(original, 'Work', 'Jobs');
	updateFolderPaths(draft, 'Work', 'Jobs');
	await controller.storage.update((data) => updateNotePaths(data, 'Work', 'Jobs'));
	assert.ok(await controller.saveFolder(draft, original));
	assert.equal(disk.folders[0]?.name, 'Edited');
	assert.equal(disk.folders[0]?.rules[0]?.value, 'Jobs');
	assert.equal(disk.folders[0]?.base?.path, 'Jobs/Test.base');
	assert.deepEqual(disk.folders[0]?.manualOrder, ['Jobs/B.md']);
	disk.folders[0].name = 'External';
	assert.equal(await controller.saveFolder(draft, controller.data.folders[0]), false);
	assert.equal(controller.data.folders[0]?.name, 'External');
});

void test('a burst of renames is persisted together before the next queued edit', async () => {
	const { controller, plugin, disk } = fixture();
	const write = plugin.saveData;
	const paths: string[] = [];
	plugin.saveData = async (data) => {
		paths.push(data.folderNotes['custom:a']!);
		await write(data);
	};
	controller.storage.rename('Work', 'Clients');
	controller.storage.rename('Clients', 'Jobs');
	await controller.storage.update((data) => { data.settings.showCounts = false; });
	assert.deepEqual(paths, ['Jobs/Overview.md', 'Jobs/Overview.md']);
	assert.equal(disk.settings.showCounts, false);
});
