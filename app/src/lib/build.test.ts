import { describe, expect, it } from 'vitest';
import { detectPreview, preview } from './build.ts';

describe('detectPreview', () => {
	it('is not a preview without a branch: local dev and plain builds', () => {
		expect(detectPreview({})).toBeNull();
		expect(detectPreview({ ciBranch: '', ciCommit: 'abc', forcedBranch: '' })).toBeNull();
		expect(detectPreview({ ciBranch: '  ' })).toBeNull();
	});

	it('is not a preview on main: production', () => {
		expect(detectPreview({ ciBranch: 'main', ciCommit: '698e004abcdef' })).toBeNull();
	});

	it('is a preview on any other CI branch, with the short commit', () => {
		expect(detectPreview({ ciBranch: 'preview-sandbox', ciCommit: '698e004abcdef1234' })).toEqual({
			branch: 'preview-sandbox',
			commit: '698e004'
		});
		expect(detectPreview({ ciBranch: 'fix/thing' })).toEqual({ branch: 'fix/thing', commit: '' });
	});

	it('can be forced locally, which wins over the CI branch', () => {
		expect(detectPreview({ forcedBranch: 'e2e-preview' })).toEqual({
			branch: 'e2e-preview',
			commit: ''
		});
		expect(detectPreview({ ciBranch: 'main', forcedBranch: 'local' })?.branch).toBe('local');
	});

	const stamped = process.env.PUBLIC_PREVIEW_BRANCH || process.env.WORKERS_CI_BRANCH;
	it.skipIf(stamped)('is off in a build that sets none of the variables', () => {
		expect(preview).toBeNull();
	});
});
