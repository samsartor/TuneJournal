// Which build this is. Stamped by vite.config.ts from the build environment: Workers Builds sets
// WORKERS_CI_BRANCH and WORKERS_CI_COMMIT_SHA, and PUBLIC_PREVIEW_BRANCH forces preview mode for
// local dev and the e2e preview build.
declare const __CI_BRANCH__: string;
declare const __CI_COMMIT__: string;
declare const __PREVIEW_BRANCH__: string;

export interface PreviewBuild {
	branch: string;
	/** The commit, shortened for display. Empty when the build doesn't know it. */
	commit: string;
}

export interface BuildEnv {
	ciBranch?: string;
	ciCommit?: string;
	forcedBranch?: string;
}

/**
 * A PR preview is any CI build of a branch other than `main`, or a local build that asks to be
 * one. Production (`main`) and plain local builds aren't, and behave as they always have.
 */
export function detectPreview({ ciBranch, ciCommit, forcedBranch }: BuildEnv): PreviewBuild | null {
	const forced = forcedBranch?.trim();
	const ci = ciBranch?.trim();
	const branch = forced || (ci && ci !== 'main' ? ci : '');
	if (!branch) return null;
	return { branch, commit: (ciCommit?.trim() ?? '').slice(0, 7) };
}

const stamped = (value: () => string) => {
	try {
		return value();
	} catch {
		// Not defined: a context Vite didn't build, which is never a preview.
		return '';
	}
};

/** This build's preview details, or `null` in production and normal local dev. */
export const preview: PreviewBuild | null = detectPreview({
	ciBranch: stamped(() => __CI_BRANCH__),
	ciCommit: stamped(() => __CI_COMMIT__),
	forcedBranch: stamped(() => __PREVIEW_BRANCH__)
});
