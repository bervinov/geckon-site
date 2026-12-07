// The files about geckon in the window's tree. Every claim here is something
// geckon's code does; see ROADMAP.md in bervinov/geckon-ide.
window.GECKON_DOCS = {
  "README.md": `# geckon

A native code editor for macOS with an AI assistant built in.
Written in Rust on GPUI, the framework Zed is built on, and drawn
by the GPU. Open source, under the MIT license.

geckon is not released yet: there is no download and no signed
build, so to try it you build it yourself from
https://github.com/bervinov/geckon-ide

## This page is geckon

This is geckon's window, drawn in your browser. The files on the
left say what it does:

    docs/assistant.md   the AI assistant
    docs/editor.md      editing, languages, debugger, tests
    docs/git.md         git, built in
    docs/keys.md        the keys
    ROADMAP.md          what is done and what comes next

src/ and tests/ hold a small Rust project with a bug: a suspended
user can still log in. Ask the assistant on the right to fix it,
or fix it yourself and run \`cargo test\` in the terminal below.

Press ⇧⌘P (or F1) for the command palette, ⌘P to go to a file.
The editor here is real; the assistant plays a script and calls
no model.
`,
  "docs/assistant.md": `# The assistant

A chat panel beside the code (⌘L). It talks to the models of
Anthropic, OpenAI or DeepSeek, with a key of your own for each,
kept in the macOS Keychain.

## What it can do

- read, edit and create files, list and search the project
- run a command, after you allow it
- see the problems list, go to a definition, find references
- drive the debugger: breakpoints, stops, values, steps
- run the tests (Cargo, Go, pytest, Jest, node --test) and read
  what failed, then try again
- measure a command before and after a change, and say whether
  the difference is real

## Keeping you in charge

- commands wait for Allow or Deny
- review its changes change by change (⇧⌘R), keep or undo each
- checkpoints: go back to before any message
- problems an edit caused are handed back to it

## In the editor

- ⌘K: inline edit of the selection, from a sentence
- ⇧⌘.: fix the problem under the cursor with AI
- Tab: suggestions as you type
`,
  "docs/editor.md": `# The editor

- multiple cursors, folding, soft wrap, sticky scroll
- find and replace (⌘F, ⌥⌘F), search in files (⇧⌘F)
- two panes side by side (⌘\\)
- snippets: built in, your own in VS Code's format, and those
  of language servers
- 32 themes; this one is geckon Dark
- settings in a file and on a screen (⌘,)

## Languages

Tree-sitter colours for 14 languages. Language servers for Rust,
Go, C/C++, Python and TypeScript: completion, hover, rename,
references, formatting, quick fixes (⌘.), and a problems list
(⇧⌘M).

## Debugger

LLDB through DAP: breakpoints with conditions and hit counts,
stepping (F10, F11, ⇧F11), variables, run to cursor, stdin.

## Tests

Run the tests of Cargo, Go, pytest, Jest and node --test (⇧⌘T),
or the one at the cursor (⌥⌘T); failures link to their line.

## Terminal

A terminal under the code (⌃\`).
`,
  "docs/git.md": `# Git

Built in, no extension to install.

- changes (⌃⇧G): commit whole files or single changes,
  discard or revert one change
- side-by-side diff
- branches; push, pull and fetch, and fetch in the background
- blame, history of the branch and of a file
- a graph of every branch (⌃⌥G)
- merge conflicts: take ours, theirs or both, change by change
- rebase with its conflicts, and interactive rebase
- stash
`,
  "docs/keys.md": `# Keys

    ⇧⌘P     Command Palette
    ⌘P      Go to File
    ⌘B      File Tree
    ⌘L      AI Panel
    ⌘K      Inline Edit with AI
    ⇧⌘.     Fix with AI
    ⇧⌘R     Review the Assistant's Changes
    ⇧⌘F     Find in Files
    ⇧⌘M     Problems
    ⇧⌘T     Run Tests
    ⌃\`      Terminal
    ⌃G      Go to Line
    F5      Start Debugging
    F9      Toggle Breakpoint
    ⌘,      Settings

Every key can be changed in your own keymap.
`,
  "ROADMAP.md": `# Roadmap

Done:
- editor, languages, terminal, settings
- the assistant: tools, review, checkpoints, inline edit
- the assistant with the debugger, the tests and measurements
- git, the branch graph, interactive rebase
- themes and snippets
- the models of Anthropic, OpenAI and DeepSeek
- a trial of the assistant with a real model (DeepSeek's)

Next:
- signing and notarisation, then updates and a download

Left out on purpose: vim mode, extensions, collaboration,
remote development. Vim mode is the first to reconsider.

The full plan: ROADMAP.md in github.com/bervinov/geckon-ide
`,
  "LICENSE": `MIT License

Copyright (c) 2026 Vadim Bervinov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
};
