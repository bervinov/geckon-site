# geckon website

The site for [geckon](https://github.com/bervinov/geckon-ide), a native
code editor for macOS with an AI assistant. It is live at
<https://ide.geckon.io>.

The site is static: `www/index.html` and its images, with no build step.
It is served by a Cloudflare Worker with static assets; `wrangler.jsonc`
sets the Worker's name and binds it to the `ide.geckon.io` domain.

## The home page is the editor

`www/index.html` is a geckon window you can click around in: the files in
its tree (README.md, features, assistant, editor, git, ROADMAP.md and the
rest) say what geckon is, and it has a terminal, a command palette and an
assistant panel. It calls no model and no server, and says so on the page.
Its roadmap follows `ROADMAP.md` in the geckon repository. The old demo at
`/try` is gone; `www/_redirects` sends it to the home page.

## Preview

Open `www/index.html` in a browser, or serve the folder:

```bash
python3 -m http.server -d www 8080
```

## Deploy

Every push to `main` deploys the site. Cloudflare Workers Builds watches
this repository and runs `npx wrangler deploy` with the settings in
`wrangler.jsonc`; there is no build step and no token kept in GitHub.
Build logs are in the Cloudflare dashboard, under the `geckon-site`
Worker's Deployments.

To deploy from your own machine instead, with a Cloudflare login that can
manage the geckon.io zone (`npx wrangler login`):

```bash
npx wrangler deploy
```

## The share card

`www/images/og.png` is the picture that links to the site show in chats
and social networks. It is drawn by `tools/og.swift` from the logo; after
changing either, draw it again:

```bash
swift tools/og.swift www/images/logo.png www/images/og.png
```

## Writing for the site

`docs/brief.md` is the brief the page was written from. The interface
pictures on the page are drawn in HTML from geckon's own theme and
layout code, and the text only claims what the editor does today.

## License

MIT, see [LICENSE](LICENSE).
