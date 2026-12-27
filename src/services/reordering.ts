import type { BookmarkController } from './controller';
import { buildTree, type TreeNode } from '../model/tree';
import { mergeManualOrder, newManualPaths, orderKey, planMove, type DropPosition } from '../model/order';

export async function moveTreeItem(controller: BookmarkController, sourceId: string, targetId: string, position: DropPosition): Promise<boolean> {
	const { core, notes, bases } = controller;
	const displayed = core.items;
	return controller.storage.update(async (data) => {
		if (displayed !== core.items) return false;
		const tree = buildTree(core.items, data.folders, notes.get(), data.folderNotes, bases.results(data.folders), data.itemOrder);
		const plan = planMove(tree, sourceId, targetId, position);
		if (!plan) return false;
		if (plan.type === 'manual') {
			const folder = data.folders.find((folder) => folder.id === plan.folderId);
			if (!folder || folder.sort !== 'manual') return false;
			folder.manualOrder = mergeManualOrder(folder.manualOrder ?? [], plan.paths);
		} else {
			if (plan.source.type === 'core' && !await core.move(sourceId, plan.parentId, plan.beforeCoreId)) return false;
			if (plan.source.type === 'folder') plan.source.folder.parentId = plan.parentId;
			if (plan.oldParentId !== plan.parentId) {
				const old = orderKey(plan.oldParentId);
				if (data.itemOrder[old]) data.itemOrder[old] = data.itemOrder[old].filter((id) => id !== sourceId);
			}
			data.itemOrder[orderKey(plan.parentId)] = plan.ids;
		}
		return true;
	});
}

export async function rememberManualPaths(controller: BookmarkController, tree: TreeNode[]): Promise<void> {
	const additions = newManualPaths(tree);
	if (!additions.size) return;
	await controller.storage.update((data) => {
		let changed = false;
		for (const folder of data.folders) {
			const paths = additions.get(folder.id);
			if (!paths || folder.sort !== 'manual') continue;
			const order = new Set(folder.manualOrder);
			const size = order.size;
			for (const path of paths) order.add(path);
			if (order.size !== size) { folder.manualOrder = [...order]; changed = true; }
		}
		return changed;
	});
}
