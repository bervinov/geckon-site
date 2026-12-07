# geckon website

The site for [geckon](https://github.com/bervinov/geckon-ide), a native
code editor for macOS with an AI assistant. It is live at
<https://ide.geckon.io>.

The site is static: `www/index.html` and its images, with no build step.
It is served by a Cloudflare Worker with static assets; `wrangler.jsonc`
sets the Worker's name and binds it to the `ide.geckon.io` domain.

## The home page is the editor

The window on the home page is geckon's own, drawn in HTML from its code:
the geckon Dark colours of `theme.rs`, the side bar (260 px), AI panel
(420 px), tabs, status bar and terminal of `workspace.rs`, the tests and
problems panels, the assistant's cards and the pickers. When geckon's
window changes, this one should too.

- `www/index.html`: the page around the window, and the window's markup
  and CSS (the `.gk` rules).
- `www/docs.js`: the files about geckon in the window's tree (README.md,
  docs/, ROADMAP.md, LICENSE). They claim only what geckon's code does.
- `www/app.js`: the window at work: a real editor, a simulated terminal
  and test run, and an assistant that plays one script on the small Rust
  project in src/ and tests/. It calls no model and no server, and says so.

The old demo at `/try` is gone; `www/_redirects` sends it to the home page.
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
