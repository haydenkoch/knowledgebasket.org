import { onMount, tick } from 'svelte';
import { beforeNavigate } from '$app/navigation';
import {
	changedFields,
	overlayOpen,
	readFields,
	readTyping,
	type EditorField
} from './editor-support';

/** The save may still fail, and then what was typed is gone. */
export const stillSaving = 'Your changes are still being saved. Leave now anyway?';

/** Knows whether a record's form holds unsaved changes, and asks before they are lost. Call it while the page is set up. */
export function unsavedChanges(form: () => HTMLFormElement | undefined, saving: () => boolean) {
	let baseline: Map<string, EditorField> | undefined;
	let dirty = $state(false);

	/** The names of the fields that hold unsaved changes. */
	function edited() {
		const now = form();
		return now && baseline ? changedFields(baseline, readFields(now)).map(({ name }) => name) : [];
	}
	async function check() {
		await tick();
		dirty = edited().length > 0;
	}
	/** What is on screen is now what is stored. */
	async function settle() {
		await tick();
		const now = form();
		if (now) baseline = readFields(now);
		dirty = false;
	}
	/** Something else on the page was saved: take its new values, and keep what was typed as unsaved. */
	async function reload(load: () => Promise<void>) {
		const before = form() && readFields(form()!);
		await load();
		await tick();
		const after = form() && readFields(form()!);
		if (!before || !after || !baseline) return;
		for (const name of new Set([...before.keys(), ...after.keys()])) {
			const now = after.get(name);
			if (before.get(name)?.value === now?.value) continue;
			if (now) baseline.set(name, now);
			else baseline.delete(name);
		}
		await check();
	}

	onMount(() => {
		void settle();
		const warn = (event: BeforeUnloadEvent) => {
			if (dirty) event.preventDefault();
		};
		const shortcut = async (event: KeyboardEvent) => {
			const now = form();
			if (!now || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
			event.preventDefault();
			if (saving() || overlayOpen()) return;
			readTyping(now);
			await check();
			if (dirty) now.requestSubmit();
		};
		addEventListener('beforeunload', warn);
		addEventListener('keydown', shortcut);
		return () => {
			removeEventListener('beforeunload', warn);
			removeEventListener('keydown', shortcut);
		};
	});
	beforeNavigate(({ cancel, willUnload }) => {
		if (willUnload || !dirty) return;
		if (!confirm(saving() ? stillSaving : 'Leave without saving your changes?')) cancel();
	});

	return {
		get dirty() {
			return dirty;
		},
		/** For the page header: "Saving…", "Unsaved changes" or "Saved". */
		get standing() {
			return saving() ? 'Saving…' : dirty ? 'Unsaved changes' : 'Saved';
		},
		check,
		edited,
		settle,
		reload
	};
}
