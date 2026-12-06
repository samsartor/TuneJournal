<!--
	"Discard feel changes?" (PLAN.md §14 "Feel view"): asked when another piece is about to load in
	the player while the Feel view's draft has unsaved edits. Keep editing cancels the load and
	reopens the view; Escape counts as Keep editing.
-->
<script lang="ts">
	import { untitled } from '#lib/domain/format.ts';
	import { feel } from '#lib/store/feel.svelte.ts';
	import { library } from '#lib/store/library.svelte.ts';

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let answered = false;
	const piece = $derived(feel.draft?.pieceId ? library.doc?.pieces[feel.draft.pieceId] : undefined);
	const name = $derived(piece ? (piece.title ?? untitled(piece.kind)) : 'this tune');

	$effect(() => {
		if (!dialog) return;
		if (feel.asking && !dialog.open) {
			answered = false;
			dialog.showModal();
		} else if (!feel.asking && dialog.open) dialog.close();
	});

	function answer(discard: boolean) {
		answered = true;
		feel.answer(discard);
		dialog?.close();
	}
</script>

<dialog
	bind:this={dialog}
	role="alertdialog"
	aria-labelledby="{uid}-heading"
	aria-describedby="{uid}-text"
	onclose={() => {
		if (!answered) feel.answer(false);
	}}
>
	<h2 id="{uid}-heading">Discard feel changes?</h2>
	<p id="{uid}-text" class="muted">
		How {name} plays was changed in the Feel view, and not saved to a profile.
	</p>
	<div class="buttons">
		<button type="button" class="btn-quiet" onclick={() => answer(false)}>Keep editing</button>
		<button type="button" class="danger" onclick={() => answer(true)}>Discard</button>
	</div>
</dialog>

<style>
	dialog {
		width: min(24rem, calc(100% - 2 * var(--space-3)));
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg);
		color: var(--color-text);
		box-shadow: var(--shadow);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.4);
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.125rem;
	}

	p {
		margin: 0 0 var(--space-3);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}

	.danger {
		background: var(--color-danger);
	}
</style>
