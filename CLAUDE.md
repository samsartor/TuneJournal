# TuneJournal agent notes

## Preview links for pull requests

Every push to a non-`main` branch on GitHub is built by Cloudflare Workers Builds
(`npm run build`, then `npx wrangler preview` in `app/`) and served as a Preview:

- Preview URL (follows the branch's latest push): `https://<branch>-tunejournal.cap-bf4.workers.dev`
- Deployment URL (one exact push): `https://<deployment-id>-tunejournal.cap-bf4.workers.dev`

Branch names are sanitized for the hostname, so don't build the URL by hand. After pushing
a PR branch, wait for the `Workers Builds: tunejournal` check to finish, then read the URL
from the Cloudflare bot's comment on the PR (`gh pr view <n> --comments`). Put the Preview
URL in your final message so the user can test the change. If the check fails, read
the build log (`gh pr checks <n>` links to it) and fix it before handing back.

Preview URLs are public. Don't put anything private in a branch you push.
