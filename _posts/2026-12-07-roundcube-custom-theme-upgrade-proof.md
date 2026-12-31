---
layout: post
title: "A modern Roundcube that survives upgrades: child theme, dark mail bodies and a tiny ergonomics plugin"
date: 2026-12-07 10:00:00 +0100
author: "50bvd"
categories: [Mail, Web]
tags: [roundcube, elastic, less, css, dark-mode, php, javascript, playwright, iredmail]
description: "Giving Roundcube 1.7 a custom look and a friendlier workflow (select all, bulk actions, hover actions, avatars) without copying a single Elastic template — and making sure an upgrade can never break it."
toc: true
cover_title: "ROUNDCUBE"
cover_subtitle: "Theme · Dark mode · Plugin"
cover_color: "#2dd4bf"
---

Roundcube is solid, but two things bothered me daily. It looks dated next to modern mail apps, and simple actions are hidden: to *select all* and *mark as read*, you open a "Select" menu, then a "Mark" menu. I also had one hard requirement:

> Whatever I change must not be broken by the next Roundcube upgrade.

That rules out the usual approach of copying Elastic's templates into a custom skin and editing them: the copies silently drift from upstream with every release.

## The rules I set

1. **No copied templates.** Only a child theme (CSS) and a plugin (JS/CSS) that use Roundcube's public hooks.
2. **Customisations live outside the files an upgrade replaces**, and are restored automatically if they disappear.
3. **Version-gated.** If Roundcube jumps to a branch I have not tested, everything falls back to stock Elastic instead of half-working.
4. **Only bundled plugins**, plus my own. No third-party plugin to keep up with.

## 1. A child theme of Elastic

A Roundcube skin can extend another one. The whole skin is a `meta.json`, a logo and one stylesheet:

```json
{
  "name": "50bvd",
  "extends": "elastic",
  "meta": { "theme-color": "#101828" }
}
```

The stylesheet is **Elastic itself, recompiled with my palette**. Elastic is written in Less, and its colours are variables in `colors.less`. Overriding them *after* the fact in a separate file does not work for dark mode, because `dark.less` computes its colours in its own scope at compile time. The reliable way is to append my values at the end of a copy of `colors.less` and compile:

{% capture term1 %}
$ git clone --depth 1 -b 1.7.5 https://github.com/roundcube/roundcubemail rc
$ cat palette-50bvd.less >> rc/skins/elastic/styles/colors.less
$ lessc --rewrite-urls=all --rootpath=../../elastic/styles/ rc/skins/elastic/styles/styles.less styles.css
{% endcapture %}
{% include terminal.html content=term1 title="build" prompt="50bvd@laptop:~" %}

`--rootpath` keeps fonts and images pointing at Elastic's own files, so the child skin ships only its CSS.

{% include callout.html type="warning" title="Compile against the installed version" content="My first build used the 1.6 sources while the server ran 1.7.5: most things looked right, a few did not. The skin is now tied to a branch, and checked by the guard described below." %}

## 2. Dark mode for message bodies

Elastic has a dark mode, but it deliberately renders HTML e-mails on a white background, since most HTML mail is designed for white. My own supervision mails are designed for both, so I wanted them dark. Two details make it tricky:

- Roundcube **prefixes every class** of a displayed message (`card` becomes `v1card`) to isolate it from the interface CSS.
- The white background is applied to the message container, outside the message itself.

So my supervision mails use distinctive class names (`sv50-card`, `sv50-title`…), and the skin matches them whatever the prefix, using `:has()` to darken the container only when such a mail is displayed:

```css
html.dark-mode .message-htmlpart:has([class*="sv50-bg"]) { background-color: #0c111d !important; }
html.dark-mode .message-htmlpart [class*="sv50-card"]    { background: #161b26 !important; border-color: #1f242f !important; }
```

Every other HTML mail keeps Roundcube's safe white background.

## 3. Settings in a separate, restorable file

Instead of editing `config.inc.php`, it gets **one line** at the end:

```php
if (is_readable(__DIR__ . '/50bvd.inc.php')) include __DIR__ . '/50bvd.inc.php';
```

and everything else lives in `50bvd.inc.php`. Its first block picks the theme, **only if** the skin is present and the running version belongs to the tested branch:

```php
$b50 = '1.7';
if (defined('RCUBE_INSTALL_PATH') && is_file(RCUBE_INSTALL_PATH . 'skins/50bvd/meta.json')
    && defined('RCMAIL_VERSION') && strpos(RCMAIL_VERSION, $b50 . '.') === 0) {
    $config['skin'] = '50bvd';
} else {
    $config['skin'] = 'elastic';
}
```

Then the bundled plugins (`archive`, `markasjunk`, `attachment_reminder`, `hide_blockquote`, `newmail_notifier`, `zipdownload`) and friendlier defaults: newest first, threads collapsed, next message shown after delete or archive, reply above the quote, remote images only from known senders, long quotes collapsed, a reminder when "attachment" is written without a file attached.

## 4. A guard that undoes upgrades

Upgrading Roundcube means unpacking a new version directory and switching a symlink. The skin, the plugin and the settings file would be left behind. A small script runs every 15 minutes from cron and is silent when everything is in place:

- skin missing → copied back from a reference copy outside the web root;
- settings file missing or different → reinstalled from the reference copy;
- include line missing from `config.inc.php` → appended, validated with `php -l`, rolled back if invalid;
- new branch detected → one push notification: *"Roundcube 1.8 detected, custom theme set aside, stock Elastic in use, settings kept."*

Changing a setting means editing the reference copy; the guard propagates it within 15 minutes.

## 5. A small plugin for the ergonomics

The missing actions needed JavaScript. The plugin uses only public events (`init`, `insertrow`, `listupdate`, the list widget's `select` event, and the hover menu events Elastic added in 1.7):

- a **"select all" checkbox** above the list and a **"mark all as read"** button;
- a **bulk action bar** that appears as soon as messages are checked: read, unread, flag, archive, spam, delete, clear;
- checking a box **does not open the message** (it stays unread), while a plain click still opens it;
- the **hover menu** shows read/unread, flag, archive and delete;
- **initials avatars** with a stable colour per sender, a blue dot for unread, and the avatar turning into a checkbox on hover;
- panes as rounded cards, a prominent "New message" button, a flagged message only shows a red flag instead of a red line.

{% include screenshot.html src="/assets/images/posts/roundcube/roundcube-light.png" alt="Roundcube with the 50bvd theme in light mode" caption="Light mode: avatars, unread dots, the selection bar and the hover actions on a row." %}

{% include screenshot.html src="/assets/images/posts/roundcube/roundcube-dark.png" alt="Roundcube with the 50bvd theme in dark mode, three messages selected" caption="Dark mode with three messages checked: the bar switches to bulk actions." %}

The plugin also checks the version: on another branch it does nothing at all.

## Testing without touching production

I did not want to iterate on my real mailbox. The same Roundcube release runs locally with PHP's built-in server, SQLite and a throwaway Dovecot holding a dozen fake messages. Playwright logs in, clicks checkboxes, hovers rows, switches to dark mode and takes screenshots, on a desktop viewport and a phone viewport. It caught three bugs before any deployment: the date column cut off on phones, the bar overflowing in a narrow list, and a checkbox click that opened (and marked as read) the message.

{% include callout.html type="success" title="Upgrade-proof by design" content="Nothing in Roundcube's own files is edited except one include line, which the guard restores. On an untested version the theme and plugin step aside, and the worst case is the stock interface — never a broken one." %}
