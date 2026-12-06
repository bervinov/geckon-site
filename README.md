# geckon website

The site for [geckon](https://github.com/bervinov/geckon-ide), a native
code editor for macOS with an AI assistant. It is live at
<https://ide.geckon.io>.

The site is static: `www/index.html` and its images, with no build step.
It is served by a Cloudflare Worker with static assets; `wrangler.jsonc`
sets the Worker's name and binds it to the `ide.geckon.io` domain.

## Preview

Open `www/index.html` in a browser, or serve the folder:

```bash
python3 -m http.server -d www 8080
```

## Deploy

Needs a Cloudflare login that can manage the geckon.io zone
(`npx wrangler login`):

```bash
npx wrangler deploy
```

## Writing for the site

`docs/brief.md` is the brief the page was written from. The interface
pictures on the page are drawn in HTML from geckon's own theme and
layout code, and the text only claims what the editor does today.

## License

MIT, see [LICENSE](LICENSE).
