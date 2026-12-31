---
layout: post
title: "Hardening a homelab in one sweep, then auditing everything with a single read-only script"
date: 2026-12-07 09:00:00 +0100
author: "50bvd"
categories: [Security, Infrastructure]
tags: [hardening, ssh, unattended-upgrades, letsencrypt, haproxy, bash, audit, proxmox, smart]
description: "A clean-up pass on every machine (SSH keys only, automatic security updates, removal of forgotten services, wildcard certificates by DNS-01) followed by a read-only audit script run from the hypervisor that checks all VMs, containers, backups and the network edge — and what it found."
toc: true
cover_title: "HARDENING"
cover_subtitle: "SSH · Audit · Debian"
cover_color: "#eab308"
---

A homelab grows by accretion. Each project leaves something behind: a test service still listening, a package nobody updates, a file in `/root`, a user account from a tutorial. This article covers one hardening sweep across the whole lab, then the tool that keeps it honest afterwards: a read-only audit that I can run any time.

## Part 1 — the sweep

### SSH: keys only, everywhere

Every Linux machine and the OpenBSD reverse proxy now accept public keys only. The change is applied with a drop-in file, so package upgrades do not overwrite it:

```
# /etc/ssh/sshd_config.d/50-hardening.conf
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
```

The script that pushed it checked `sshd -t` and the effective configuration (`sshd -T | grep passwordauthentication`) before reloading, on each machine. A typo in sshd config on a remote machine is the classic way to lock yourself out.

Human accounts created over the years were removed: on these servers, only `root` (with a key) and service accounts remain.

### Security updates, automatically

`unattended-upgrades` with the security origin on every Debian machine, including the containers. The Proxmox host gets it too for Debian security updates, but kernel and Proxmox upgrades stay manual, since they need a planned reboot. OpenBSD has its own path: `syspatch` and `pkg_add -u`.

### Remove what is not used

| Removed | Why it was there |
|---|---|
| Webmin, Adminer | an old experiment, web admin panels exposed on the LAN |
| netdata | replaced by Beszel |
| POP3 on the mail server | nobody uses POP3 |
| certbot on several machines | certificates are now centralised (below) |
| old kernels, Docker images, build caches, logs | about 63 GB freed across the lab |

Samba, still needed on one machine, was limited to the local network.

### One wildcard certificate, by DNS-01

Previously, a paid certificate had to be renewed by hand every year. It is now a **Let's Encrypt wildcard** for the domain, obtained with the **DNS-01** challenge through the DNS registrar's API: no port has to be opened for validation, and a wildcard covers every service behind the reverse proxy. A daily job renews it when needed and deploys it to HAProxy, which checks the configuration (`haproxy -c`) before reloading.

### No access by IP

The reverse proxy used to answer requests made to the bare public IP, with a landing page. Scanners love that. Now any request whose `Host` does not match a known service is dropped silently (`http-request silent-drop`), and only real hostnames get an answer. Admin interfaces (hypervisor, container manager) also keep an HTTP basic authentication at the proxy, on top of their own login.

## Part 2 — a read-only audit of everything

After the sweep, I wanted to answer one question at any time: *is everything still fine?* Not "is everything up" (monitoring does that), but "is everything still configured the way we decided".

### Principles

1. **Read-only.** It changes nothing, restarts nothing, and can be run in the middle of the day.
2. **Run from the hypervisor.** It reaches the VMs over SSH, the containers with `pct exec`, the OpenBSD machine with `sh`.
3. **One common block for every Linux machine**, plus a few role-specific checks.
4. **Auto-discovery** rather than a hand-written list: it reads the cron files, the custom systemd units, my tools directory and the logs directory, so a new script is audited without editing the audit.
5. **One line per check**, `OK` or `!!`, a summary of all `!!` at the end, and the full report saved with a timestamp.

### The common block

```bash
[ -f /var/run/reboot-required ] && ko "reboot required" || ok "no reboot pending"
n=$(apt list --upgradable 2>/dev/null | grep -c /)
f=$(systemctl --failed --no-legend --plain | awk '{print $1}')
df -hP -x tmpfs -x devtmpfs -x overlay | awk 'NR>1 && $5+0>=85 {print "!! disk " $6 " at " $5}'
timedatectl show -p NTPSynchronized --value | grep -q yes || ko "clock not synchronised"
find /root -maxdepth 1 -mindepth 1 ! -name '.*' ! -name tools   # stray files
# every path called by a cron file must still exist
for f in /etc/cron.d/*; do grep -oE '(/root|/usr/local|/opt)/[^ ;|>&]+' "$f" | while read x; do [ -e "$x" ] || ko "$f calls $x, missing"; done; done
journalctl --since -7d -p err -q | sort | uniq -c | sort -rn | head -4   # most frequent errors
```

### Role-specific checks

- **Hypervisor**: kernel running vs. installed, ZFS health and fill level, SMART of every physical disk, temperatures, guests running and set to start at boot, syntax of every script in my tools directory, permissions of the secrets directory.
- **Backups**: the job writes to PBS, encryption is configured and keys are present, retention and verification jobs exist; for each guest, the latest snapshot is recent, encrypted, verified and protected; failed tasks over 8 days; the last restore test.
- **Database server**: databases and sizes, no account open to all hosts, no leftover database from a removed application.
- **Mail server**: services, queue empty, the mail wrapper and the Sieve rule in place, the webmail customisation and its guard, certificates.
- **Reverse proxy (OpenBSD)**: `haproxy -c`, pending `syspatch`, certificate expiry.
- **Raspberry Pi**: power supply, Pi-hole blocking, device names, lists.

### Tuning out false positives

The first run reported 62 alerts. Most were noise produced by the audit itself, and an audit that cries wolf is worse than none. The second version:

- ignores PBS reader tasks ending with "connection error: not connected" — the client closing its session after a restore or a browse, logged as an error by PBS;
- treats stopped game servers as information, not as failed containers;
- only scans real logs (`*.log`), not old reports that legitimately contain the word "error";
- shows pending security updates as information when automatic updates are active and will install them overnight;
- keeps an explicit exception for one directory that a container bind-mounts from `/root`.

### What it found

Even after tuning, the audit paid for itself on its first run:

{% capture term1 %}
! ata6.00: failed command: READ FPDMA QUEUED
! ata6.00: error: { UNC }
! I/O error, dev sdd, sector 583778144 op 0x0:(READ)
{% endcapture %}
{% include terminal.html content=term1 title="kernel log, during the nightly backup" prompt="root@proxmox" %}

- **Unreadable sectors on the backup disk**, while SMART still said `PASSED`. Nothing lost (verification passed), but it revealed that both backup datastores lived on that single disk. An extended SMART test was started, and an off-site copy moved to the top of the list.
- **The GPU passed through to the media server had never initialised**: the host reads the card's BIOS chip as all zeros, so the start-up script falls back to CPU transcoding every time — silently, for a month.
- **A backup warning every night** from the OpenBSD guest agent, which cannot freeze filesystems; disabled cleanly with `freeze-fs-on-backup=0`.
- **Stray files**: old compose files in `/root`, a Python cache, two backup copies of a config in a container's home.

{% include callout.html type="warning" title="Read-only, but check before you tidy" content="While tidying, I moved a GPU ROM directory that looked unused because no VM config referenced it — but the GPU start-up script did. Grepping VM configs was not enough; grep the scripts too before moving anything." %}

{% include callout.html type="success" title="The routine now" content="The audit runs on demand, takes a few minutes, and its report is kept. Anything it flags gets either fixed or explained in the script, so the next run stays quiet unless something really changed." %}
