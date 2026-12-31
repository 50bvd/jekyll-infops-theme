# Security Policy

## Supported versions

Only the latest release of the theme (the `main` branch) receives fixes.

## Reporting a vulnerability

**Do not open a public issue.** Report it privately through
[GitHub Security Advisories](https://github.com/50bvd/jekyll-infops-theme/security/advisories/new).

Please include the affected file or feature, the browser or server setup when relevant and the steps to reproduce.
You should receive an answer within 7 days. Once a fix is released, the advisory is published
and you are credited unless you prefer otherwise.

## Scope

- the theme itself: layouts, includes, JavaScript, the generated
  Content-Security-Policy, the Apache / nginx / Docker configurations;
- the terminal's emulator frontends (`assets/js/terminal-commands/{emu-*,gba*,doom}.js`,
  `tools/gba-emulator/`, `tools/doom/`). Bugs in gpSP or Doom themselves belong upstream
  (https://github.com/libretro/gpsp), but reports are welcome here too.

Third-party services a site enables (Disqus, GoatCounter…) are out of scope.
