---
layout: post
title: "Making system e-mails readable: a Postfix pipe that re-dresses every alert, plus ntfy for what matters"
date: 2026-12-05 10:00:00 +0100
author: "50bvd"
categories: [Monitoring, Mail]
tags: [postfix, python, html-email, dark-mode, ntfy, proxmox, cron, logwatch]
description: "Every machine of the homelab mails its reports to one alias. A small Python filter behind a Postfix pipe rewrites each message into a clean card with a reliable status, a summary on top and the full text below, keeps the attachments, supports dark mode, and pushes real failures to the phone."
toc: true
cover_title: "NTFY"
cover_subtitle: "Postfix · Python · Alerts"
cover_color: "#10b981"
---

Once every machine of the homelab could send mail through my own mail server, my inbox filled up with what system mail usually looks like: `Cron <root@srv-db> test -x /usr/sbin/anacron…`, raw Logwatch dumps, OpenBSD's *daily insecurity output* with broken accents, Proxmox backup reports where the one line that matters is buried at the bottom.

I did not want to change twenty tools one by one. I wanted **one place** that takes any system e-mail and turns it into something readable at a glance.

## The idea: one alias, one filter

Every machine sends its mail to a single alias, for example `alerts@example.com`. On the mail server, that alias is not a mailbox but a **pipe** to a script:

```
# /etc/postfix/aliases
alerts: "|/usr/local/bin/mail-wrapper"
```

{% capture term1 %}
# newaliases && postfix reload
{% endcapture %}
{% include terminal.html content=term1 title="root@srv-mail" prompt="root@srv-mail" %}

Postfix hands the raw message to the script on standard input. The script builds a new message and reinjects it with `sendmail` to my real mailbox, where a Sieve rule files it into a dedicated **Monitoring** folder.

{% include callout.html type="danger" title="Never lose a mail" content="The whole script runs inside a try/except. On any error, it logs to syslog and reinjects the original message untouched. An ugly alert is better than no alert." %}

## What the filter does

**1. Find the real machine.** System mail often says `root@localhost` or comes from a container ID. The filter looks at the `Received` headers, the sender, the subject and the body, maps hostnames and private IPs to clean labels (`Proxmox`, `SRV-Mail`, `CT Beszel`, `RPi`…), and uses that label everywhere.

**2. Decide a reliable status.** A subject containing "error" is not enough: Proxmox writes "backup successful" and "0 errors" in the same report. The level is decided by ordered regular expressions — success words win only if no failure word is present — with special cases, e.g. a cron mail is a failure only if its body contains an error.

| Level | Colour | Examples |
|---|---|---|
| Failure | red | backup failed, disk degraded, service down, undelivered |
| Warning | orange | pending updates, high load, certificate expiring |
| Success | green | backup OK, verification OK, service recovered |
| Information | blue | weekly reports, logins |

**3. Summarise by type.** This is where the value is. For each kind of message there is a small extractor that pulls the important lines into a key/value table at the top:

- **Proxmox / PBS backups**: per guest, status, size, duration; total duration; failures first.
- **Garbage collection, verification, sync jobs**: what was removed, what was checked, what failed.
- **Daily insecurity output (OpenBSD)**: only the sections that changed (setuid files, open ports, modified config files).
- **Logwatch**: the handful of sections with content (SSH failures, disk space, kernel errors), not the 300 lines of headers.
- **chkrootkit**: only the difference with a stored reference of known false positives.
- **Cron**: the command, the exit status and the last lines of output.
- **My own scripts** (weekly summary, restore test): their status lines.

The full original text is kept below the summary, so nothing is hidden.

**4. Fix the encoding.** Some tools send UTF-8 while declaring ASCII or Latin-1. Decoding tries UTF-8 first, then the declared charset, then Latin-1: accents come back.

**5. Keep the attachments.** A first version wrapped the original message as an attached `message/rfc822`, which some clients showed as an empty attachment. The current version copies each original attachment as is into the new message.

## The design: a card that works in dark mode

The HTML is a single centred card: a coloured level badge, the machine, the time, the title, the summary table, then the detail in a monospace block. It is table-based with inline styles, because e-mail clients still ignore most modern CSS.

Dark mode is handled with a `prefers-color-scheme` media query in a `<style>` block. Apple Mail and iOS honour it. Webmails are another story:

{% include callout.html type="warning" title="Webmail rewrites your CSS" content="Roundcube forces a white background on HTML message bodies in dark mode, and prefixes every class name of the message (for example <code>card</code> becomes <code>v1card</code>) to isolate it from its own CSS. The fix lives in the webmail theme: selectors like <code>[class*=sv50-card]</code> match the prefixed classes and recolour only my own supervision mails." %}

A preview mode makes iterating on the layout painless — no mail is sent, the HTML is printed:

{% capture term2 %}
$ mail-wrapper --preview < sample-backup-report.eml > /tmp/preview.html
{% endcapture %}
{% include terminal.html content=term2 title="srv-mail" prompt="admin@srv-mail" %}

## ntfy: only failures reach the phone

Mail is for reading later. For "something is broken now", I use **ntfy**, which pushes notifications to the phone app. The wrapper sends a push **only for the failure level**, with a short text: machine, title, and the first summary line. Successful backups and weekly reports never ring.

Other tools push to ntfy directly: Proxmox has a native webhook notification target, CrowdSec has its own template, and Beszel its own alerts. The wrapper deliberately skips what those tools already push, so the same incident does not ring three times.

| Source | Mail | Push |
|---|---|---|
| Backups, GC, verify, sync | wrapped | only on failure |
| Cron, Logwatch, insecurity output, chkrootkit | wrapped | only on failure |
| Beszel alerts | Beszel | Beszel |
| CrowdSec bans | daily summary | its own short template |

## Result

The Monitoring folder now reads like a dashboard: a column of green cards with the occasional orange or red one, each understandable from the subject line and the first two lines of the card. When something rings on the phone, it is worth looking at.

{% include callout.html type="success" title="Why a pipe and not a template per tool" content="A filter in front of the mailbox fixes every current and future tool at once: anything that can send mail to one alias gets the same readable format, the same status logic and the same push rules." %}
