---
layout: post
title: "Self-hosting e-mail at home in 2026: iRedMail on Debian 13, a central database, and the folders Apple Mail would not show"
date: 2026-11-03 10:00:00 +0100
author: "50bvd"
categories: [Mail, Infrastructure]
tags: [iredmail, postfix, dovecot, roundcube, mariadb, sieve, spf, dkim, dmarc, imap]
description: "Running my own mail server for my domain from a residential connection: choosing iRedMail, moving its databases to the homelab's central MariaDB, DNS records for deliverability, server-side filtering with Sieve, and why custom folders did not appear in Apple Mail."
toc: true
cover_title: "IREDMAIL"
cover_subtitle: "Mail · Postfix · Debian"
cover_color: "#3b82f6"
---

Self-hosting mail has a reputation: easy to install, hard to get delivered, and unforgiving when it breaks. I still wanted my own address on my own domain, sending directly from my connection, with a webmail, and with every machine of the homelab able to send me alerts through it.

## Choices

- **iRedMail**, installed natively on a dedicated Debian 13 VM (no Docker). It assembles Postfix, Dovecot, Amavis, ClamAV, SpamAssassin, iRedAPD (greylisting, throttling), Nginx, Roundcube and Fail2ban with a sane configuration.
- **Direct sending** from my ISP connection, without an SMTP relay. My ISP allows outbound port 25 and lets subscribers set the **reverse DNS (PTR)** of their IP, which is non-negotiable for deliverability.
- **Order of operations**: build and configure the VM completely first, then open the ports on the router, and change the DNS records last. Nothing is exposed half-configured.

## DNS records that matter

| Record | Purpose |
|---|---|
| `MX` → `mail.example.com` | where to deliver |
| `A` for `mail.example.com` + matching **PTR** | the name and the IP must agree in both directions |
| `SPF`: `v=spf1 mx -all` | only the MX may send for the domain |
| `DKIM`: `dkim._domainkey` TXT | public key; Amavis signs every outgoing message |
| `DMARC`: `v=DMARC1; p=quarantine; rua=…` | what to do when SPF/DKIM fail, and where to send reports |

{% capture term1 %}
# amavisd testkeys
TESTING#1 example.com: dkim._domainkey.example.com => pass
{% endcapture %}
{% include terminal.html content=term1 title="root@srv-mail" prompt="root@srv-mail" %}

The first round-trip test with a ProtonMail address landed directly in the inbox, with SPF, DKIM and DMARC all passing. Microsoft's consumer mailboxes are another story: they still file mail from a young residential IP in junk regardless of SPF, DKIM and DMARC passing. That one is a matter of reputation and time, and of registering the IP with Microsoft's sender programs.

## One database server for the whole homelab

iRedMail installs its own local MariaDB. My homelab already has a dedicated database VM, and I want **one** place to back up and monitor. So after installation, the mail databases (`vmail`, `roundcubemail`, `amavisd`, `iredadmin`, `iredapd`, `fail2ban`) moved to the central server.

The migration script stops the mail services, dumps the databases, recreates them remotely, recreates the users with the same password hashes, rewrites the connection settings of each component, and restarts. If anything fails, it restarts everything on the local database with the configuration untouched.

{% include callout.html type="warning" title="Order matters: data before grants" content="My first run failed with <code>Table 'vmail.mailbox' doesn't exist</code>. Roundcube's database user has a privilege on one specific table of the <code>vmail</code> database, and MariaDB refuses to grant a privilege on a table that does not exist yet. Import the databases first, create the users and grants second." %}

The services authenticate with accounts restricted to the mail server's IP (`'roundcube'@'srv-mail-ip'`), never `'%'`.

## Server-side filtering with Sieve

Every machine sends its reports to an alias (see the article about making those mails readable). On the mailbox side, a Sieve rule files them into a **Monitoring** folder, server-side, so the sorting is the same in the webmail, on the phone and on the laptop:

```
require ["fileinto"];
if address :is "from" "monitoring@example.com" {
    fileinto "Monitoring";
    stop;
}
```

{% include callout.html type="tip" title="Editing Sieve scripts by hand" content="Roundcube's managesieve plugin stores the script in the user's sieve directory. If you edit it on disk, compile it with <code>sievec</code> and keep the ownership of the mail user, otherwise Dovecot silently ignores it." %}

## "My folders don't show up in Apple Mail"

The inbox worked everywhere, but the Monitoring folder only existed in the webmail. Two reasons, both classic:

1. **The folder was nested under the inbox** (`INBOX/Monitoring`). Some clients display it fine, Apple Mail does not, depending on how the IMAP namespace is advertised.
2. **It was not subscribed.** IMAP clients usually show *subscribed* folders only. Roundcube created the folder without subscribing it.

Moving the folder to the top level, updating the Sieve rule and subscribing it fixed both:

{% capture term2 %}
# doveadm mailbox rename -u me@example.com INBOX/Monitoring Monitoring
# doveadm mailbox subscribe -u me@example.com Monitoring
# doveadm mailbox list -s -u me@example.com
INBOX
Drafts
Sent
Junk
Trash
Archive
Monitoring
{% endcapture %}
{% include terminal.html content=term2 title="root@srv-mail" prompt="root@srv-mail" %}

## Protection

- **Fail2ban** jails for Postfix, Dovecot, Roundcube, Nginx auth and SSH (shipped by iRedMail).
- **CrowdSec** agent and firewall bouncer on top, connected to the homelab's central CrowdSec, so an IP brute-forcing IMAP is also banned on every other machine.
- A small watchdog on the **Postfix queue**: if messages pile up (remote refusal, DNS problem), I get notified instead of discovering it days later.

## The webmail question

I never liked Roundcube's default look. I tried **SOGo**, which has a more modern interface, then removed it completely: it had no dark mode, and it added a second web stack to maintain. I kept Roundcube and gave it a custom theme and a few ergonomic additions instead — that story has its own article.

{% include callout.html type="success" title="One month later" content="Mail for the domain, alerts from every machine sorted server-side, the same folders on every device, and a single database server to back up. The remaining work is reputation with one big consumer provider." %}
