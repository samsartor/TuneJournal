// The Feel view's drafts (PLAN.md §6.6, §14 "Feel view"). Opened from the player, the view edits
// a *draft* of the playing piece's playback settings (instrument, times through, chords, the
// lilt/accent/attack macros and the per-step edits), starting from its resolved profile with the
// recording's instrument override. The draft plays at once, in memory only (the synth store keeps
// it out of the OPFS audio cache), and lasts until a different piece is loaded in the player;
// loading one while the draft differs from its source asks first (`confirmLoad`). "Save to…"
// writes it to any tag's profile, a new one, or the Default.
//
// Opened from Settings, the view edits one profile instead, with Save and Cancel. If a synth tune
// is loaded (and has no unsaved draft of its own), it plays with the profile being edited meanwhile.

import {
	AS_WRITTEN,
	defaultProfile,
	fullPatch,
	normalizeProfile,
	playbackOf,
	profileFor,
	sameSettings,
	saveFeel,
	sortedProfiles,
	synthOptionsOf,
	updateProfile
} from '#lib/domain/playback.ts';
import { isInstrument, type SynthOptions } from '#lib/domain/synth.ts';
import type { ClipId, PieceId, PlaybackProfileSettings } from '#lib/domain/types.ts';
import { library } from './library.svelte.ts';

/** Edits re-render once they've settled for this long (as the sliders always have). */
export const SETTLE_MS = 400;

export interface FeelDraft {
	/** From the player (a piece's draft, "Save to…") or from Settings (one profile, Save/Cancel). */
	mode: 'piece' | 'profile';
	/** The piece it plays on, if any. */
	pieceId?: PieceId;
	/** The source profile: its tag key (undefined for the Default) and label. */
	key: string | undefined;
	label: string;
	/** What it started from (or was last saved as): Reset goes back here; "edited" compares. */
	source: PlaybackProfileSettings;
	/** As shown, updated on every movement. */
	settings: PlaybackProfileSettings;
	/** As heard: `settings` once they've settled. */
	applied: PlaybackProfileSettings;
}

class FeelStore {
	/** The playing piece's draft, kept after the view closes until another piece loads. */
	draft = $state.raw<FeelDraft>();
	/** A profile being edited from Settings, while its view is open. */
	editing = $state.raw<FeelDraft>();
	/** The view is open (on `editing` if there is one, else on `draft`). */
	open = $state(false);
	/** The discard prompt, waiting for an answer. */
	asking = $state.raw<{ answer: (discard: boolean) => void }>();

	#timer?: ReturnType<typeof setTimeout>;
	/** Render options made from an unsaved draft: the synth store keeps them out of the cache. */
	#unsaved = new WeakSet<SynthOptions>();

	/** The draft the view shows. */
	get view(): FeelDraft | undefined {
		return this.editing ?? this.draft;
	}

	/** The draft differs from its source (for the "edited" mark and the discard prompt). */
	isDirty(d: FeelDraft | undefined = this.view): boolean {
		return !!d && !sameSettings(d.settings, d.source);
	}

	/** Opens the view on the playing piece: its draft, or a new one from its profile. */
	openForPiece(pieceId: PieceId, clipId?: ClipId) {
		this.#settle();
		this.editing = undefined;
		if (this.draft?.pieceId !== pieceId) {
			const doc = library.doc;
			const piece = doc?.pieces[pieceId];
			if (!doc || !piece) return;
			const profile = profileFor(doc, piece);
			const override = clipId ? piece.clips[clipId]?.instrument : undefined;
			const source = normalizeProfile({
				...profile.settings,
				...(isInstrument(override) ? { instrument: override } : {})
			});
			this.draft = fresh('piece', pieceId, profile.key, profile.label, source);
		}
		this.open = true;
	}

	/**
	 * Opens the view on one profile (`key` undefined: the Default), from Settings. It plays on
	 * `playing` (the loaded synth tune's piece) unless that piece has unsaved draft edits.
	 */
	openForProfile(key: string | undefined, playing?: PieceId) {
		const doc = library.doc;
		if (!doc) return;
		const playback = playbackOf(doc);
		const entry =
			key === undefined
				? defaultProfile(playback)
				: sortedProfiles(playback).find((p) => p.key === key);
		if (!entry) return;
		this.#settle();
		const busy =
			playing !== undefined && this.draft?.pieceId === playing && this.isDirty(this.draft);
		this.editing = fresh(
			'profile',
			busy ? undefined : playing,
			entry.key,
			entry.label,
			entry.settings
		);
		this.open = true;
	}

	/** Changes some settings of the draft in view; they play once they've settled (or at once). */
	edit(patch: Partial<PlaybackProfileSettings>, { settled = false } = {}) {
		const d = this.view;
		if (!d) return;
		const merged = { ...d.settings, ...patch };
		if ('steps' in patch && !patch.steps) delete merged.steps;
		this.#replace({ ...d, settings: normalizeProfile(merged) });
		clearTimeout(this.#timer);
		if (settled) this.#settle();
		else this.#timer = setTimeout(() => this.#settle(), SETTLE_MS);
	}

	/** Back to the source profile (as it was when the draft started, or was last saved). */
	reset() {
		const d = this.view;
		if (d) this.#replace({ ...d, settings: d.source });
		this.#settle();
	}

	/** The macros as written, and no step edits. */
	asWritten() {
		this.edit(
			{
				lilt: AS_WRITTEN.lilt,
				accent: AS_WRITTEN.accent,
				attack: AS_WRITTEN.attack,
				steps: undefined
			},
			{ settled: true }
		);
	}

	/**
	 * Piece mode: saves the draft to a tag's profile (`tag` undefined: the Default), creating it
	 * (and tagging the piece) if need be. The draft then counts as saved until edited again.
	 */
	saveTo(tag: string | undefined): string | undefined {
		this.#settle();
		const d = this.draft;
		if (!d) return undefined;
		const saved = library.change((doc) => saveFeel(doc, d.pieceId, tag, d.settings));
		if (!saved) return undefined;
		this.draft = { ...d, key: saved.key, label: saved.label, source: d.settings };
		return saved.label;
	}

	/** Profile mode: writes the edits to the profile and closes the view. */
	saveProfile() {
		this.#settle();
		const d = this.editing;
		if (d) library.change((doc) => void updateProfile(doc, d.key, fullPatch(d.settings)));
		this.editing = undefined;
		this.open = false;
	}

	/** Closes the view. A profile's unsaved edits are dropped (Cancel); a piece's draft stays. */
	close() {
		this.#settle();
		this.editing = undefined;
		this.open = false;
	}

	/**
	 * Before another piece loads in the player: true to go ahead. A draft for another piece ends
	 * here; if it has unsaved edits, the user is asked first ("Keep editing" cancels the load and
	 * reopens the view).
	 */
	async confirmLoad(pieceId: PieceId | undefined): Promise<boolean> {
		const d = this.draft;
		if (!d || (pieceId !== undefined && d.pieceId === pieceId)) return true;
		if (this.isDirty(d)) {
			this.asking?.answer(false);
			const discard = await new Promise<boolean>((answer) => (this.asking = { answer }));
			this.asking = undefined;
			if (!discard) {
				this.open = true;
				return false;
			}
		}
		if (this.draft === d) this.draft = undefined;
		return true;
	}

	/** Answers the discard prompt. */
	answer(discard: boolean) {
		this.asking?.answer(discard);
	}

	/** The draft that plays on a piece, if any: a profile being edited, else the piece's own. */
	#playingOn(pieceId: PieceId): FeelDraft | undefined {
		if (this.editing?.pieceId === pieceId) return this.editing;
		return this.draft?.pieceId === pieceId ? this.draft : undefined;
	}

	/**
	 * The render options a piece plays with while a draft applies to it (replacing its profile's
	 * and its recording's instrument override), or undefined.
	 */
	optionsFor(pieceId: PieceId): SynthOptions | undefined {
		const d = this.#playingOn(pieceId);
		if (!d) return undefined;
		const options = synthOptionsOf(d.applied);
		if (!sameSettings(d.applied, d.source)) this.#unsaved.add(options);
		return options;
	}

	/** These options come from an unsaved draft (so the rendering mustn't be cached in OPFS). */
	isUnsaved(options: SynthOptions): boolean {
		return this.#unsaved.has(options);
	}

	#replace(next: FeelDraft) {
		if (this.editing && next.mode === 'profile') this.editing = next;
		else this.draft = next;
	}

	/** Plays what's shown now. */
	#settle() {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		const d = this.view;
		if (d && d.applied !== d.settings) this.#replace({ ...d, applied: d.settings });
	}
}

function fresh(
	mode: FeelDraft['mode'],
	pieceId: PieceId | undefined,
	key: string | undefined,
	label: string,
	settings: PlaybackProfileSettings
): FeelDraft {
	const source = normalizeProfile(settings);
	return { mode, pieceId, key, label, source, settings: source, applied: source };
}

export const feel = new FeelStore();
