# Brief for the geckon website

The website is to be designed by Juice (tryjuice.ai), a model that answers a
brief with one finished HTML page and photographs made for it. Juice does
best with a short brief that holds the real facts and no invented style, so
the brief below is short. Every fact in it is checked against the code and
`ROADMAP.md` as of 2026-12-06.

## The brief to send

> A website for geckon, a code editor for macOS with an AI assistant built
> into it. One landing page.
>
> geckon is written in Rust on GPUI, the GPU-drawn UI framework, so it is a
> native Mac app, not a web page in a window. It is open source under the
> MIT licence, made by one person, Vadim Bervinov, and its code is on GitHub
> at github.com/bervinov/geckon-ide.
>
> The idea: the assistant and the editor's own tools are one thing. The
> assistant reads and edits files, runs commands after asking, sees the
> problems its edit caused, runs the tests and reads the failures, sets
> breakpoints and steps through the program in the debugger, and its changes
> are reviewed change by change, with checkpoints to go back to.
>
> The editor itself: multi-cursor editing, folding, search across files,
> language servers for Rust, Go, C/C++, Python and TypeScript (completion,
> rename, quick fixes, references), a debugger, a terminal, a test panel,
> and git: changes, side-by-side diff, commits of single changes, blame,
> a graph of every branch, rebase with its conflicts, merge conflicts, stash.
> 32 colour themes.
>
> The logo is attached: a lime gecko paw (#CBF70C) on a deep violet
> gradient (#2b2050 to #150f26).
>
> It is not released yet: there is no download. The main button is "View on
> GitHub".

Attach `assets/logo.png` (or `assets/icon.png`) in `images`.

## What the page must not say

These are not true, or not measured, as of 2026-12-06. If Juice writes any of
them, they come out of the page:

- Any speed claim or comparison with other editors (Zed, Cursor, VS Code):
  the comparison on screen has not been run.
- A download, price, sign-up, waitlist, user count, testimonials or company
  logos: there is no release, no price and no users to quote.
- Windows or Linux: it is built and tested on macOS only.
- "Signed", "notarised", "auto-updates": none of these exist yet.
- Extensions or a marketplace, vim mode: not there.

## Where it lives

- Published at https://ide.geckon.io, a Cloudflare Worker with static
  assets, from its own repository (this one), apart from the editor's code.

## Open questions

- Screenshots: Juice makes photographs, not screenshots of geckon. Real
  screenshots of the app would be better than anything generated; there are
  none in the editor's repository yet.
