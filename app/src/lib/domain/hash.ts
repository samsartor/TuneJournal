// A small, stable text hash for cache keys (PLAN.md §14 "Synthesized playback", "Feel view").

/** FNV-1a, as 8 hex digits: enough to tell one setting's ABC (or feel) from an edited one. */
export function hashText(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, '0');
}
