---
layout: post
title: "Monitoring a Mac Pro homelab with Beszel, Scrutiny and a dead man's switch"
date: 2026-11-12 10:00:00 +0100
author: "50bvd"
categories: [Monitoring, Infrastructure]
tags: [beszel, scrutiny, smart, healthchecks, proxmox, openbsd, lm-sensors, open-source]
description: "Lightweight monitoring for a Proxmox homelab: Beszel agents on every VM and container (OpenBSD included, with an upstream contribution), SMART health with Scrutiny, Apple SMC temperatures, and healthchecks.io to know when everything is down."
toc: true
cover_title: "BESZEL"
cover_subtitle: "Monitoring · Scrutiny · ntfy"
cover_color: "#a855f7"
---

The question that started it was simple: *is there a nice web page that shows me how my server is doing?* Temperatures, disks, load, and alerts when something goes wrong. The answer ended up being three small tools, each doing one thing well.

| Tool | Role | Footprint |
|---|---|---|
| **Beszel** | CPU, RAM, disk, network, temperatures, containers, history and alerts for every machine | ~10 MB of RAM per agent |
| **Scrutiny** | SMART health of the physical disks, with realistic failure thresholds | one collector run every 6 h |
| **healthchecks.io** | A dead man's switch: alerts when the server *stops* reporting | one `curl` every 5 min |

## Power and temperatures on a 2008 Mac Pro

First limitation: the Mac Pro 3.1 has no IPMI and its Xeon Harpertown CPUs predate Intel RAPL, so **no software can read the power draw**. A smart plug with energy metering is the only honest answer.

Temperatures and fans, however, are exposed by Apple's SMC, and Linux has a driver for it:

{% capture term1 %}
# modprobe applesmc && echo applesmc >> /etc/modules
# apt install lm-sensors && sensors
applesmc-isa-0300
CPU_MEM :     779 RPM  (min =  500 RPM, max = 2900 RPM)
EXHAUST :     876 RPM  (min =  600 RPM, max = 2900 RPM)
TA0P:         +21.0°C
TH0P:         +25.5°C
TM1S:         +78.5°C
TN0D:         +63.5°C
{% endcapture %}
{% include terminal.html content=term1 title="root@proxmox" prompt="root@proxmox" %}

`TA0P` is the intake air, `TH*P` the four drive bays, `TM*S` the FB-DIMM buffer chips (they run hot by design, 60–80 °C is normal) and `TN0*` the north bridge. Beszel reads all of these through lm-sensors, so they end up graphed with history at no extra cost.

## Beszel: a hub and one agent per machine

The **hub** runs in a small Debian LXC on the Proxmox host. Each machine runs a single static **agent** binary, authenticated with the hub's public key. Adding a system in the web UI generates the exact install command.

I ended up with an agent on everything: the hypervisor, every VM, every LXC, and the OpenBSD reverse proxy. Alerts are set per machine with sensible defaults:

| Alert | Threshold |
|---|---|
| Status | down for 2 min |
| CPU | > 90 % for 10 min |
| Memory | > 90 % for 10 min |
| Disk | > 85 % for 10 min |
| Temperature (host) | > 85 °C |

The CPU thresholds need judgement: one of my VMs renders a 3D web map of a Minecraft world and sits at a high load for hours on purpose. Alerting on it would just teach me to ignore alerts.

The hub is published behind the reverse proxy with its own login. Alerts go out by mail and as push notifications through ntfy.

## Beszel on OpenBSD — and a contribution upstream

The agent is written in Go, so it cross-compiles for OpenBSD without trouble. What was missing was everything OpenBSD-specific: the OS was not detected properly, there was no service list (OpenBSD uses `rc.d`, not systemd), and no update information (`syspatch` for the base system, `pkg_add -u` for packages).

I wrote the support, ran it on my own reverse proxy for a while, then proposed it upstream from my GitHub account. At the maintainer's request, the change was split into three pull requests that can be reviewed and merged independently:

1. **OS detection** — reports the OpenBSD version properly instead of a generic "unknown".
2. **Updates** — pending `syspatch` patches and outdated packages.
3. **Services** — the `rc.d` services with their state, the equivalent of the systemd list on Linux (kept as a draft until the first one is merged).

{% include callout.html type="tip" title="Small PRs get merged" content="A single large pull request touching detection, updates and services is hard to review. Three focused ones, each with its own test on a real OpenBSD machine, are much easier to accept." %}

## Scrutiny for the disks

Beszel shows disk *usage*, not disk *health*. For a ZFS pool that already lost a drive once, the health part matters more. **Scrutiny** stores SMART attributes over time and flags a disk based on real-world failure rates (Backblaze data), not on the manufacturer's very permissive thresholds.

- The **web UI** runs in Docker on my existing Docker VM (no need for a new LXC).
- The **collector** runs on the Proxmox host, which is the only place that sees the physical disks:

{% capture term2 %}
# wget -qO /usr/local/bin/scrutiny-collector-metrics https://github.com/AnalogJ/scrutiny/releases/latest/download/scrutiny-collector-metrics-linux-amd64
# chmod +x /usr/local/bin/scrutiny-collector-metrics
# echo '0 */6 * * * root /usr/local/bin/scrutiny-collector-metrics run --api-endpoint http://scrutiny.lan:8080 >/dev/null 2>&1' > /etc/cron.d/scrutiny
{% endcapture %}
{% include terminal.html content=term2 title="root@proxmox" prompt="root@proxmox" %}

{% include callout.html type="danger" title="No authentication" content="Scrutiny has no login at all. It stays on the LAN and is never published through the reverse proxy." %}

## The dead man's switch

All of the above has a blind spot: if the Proxmox host freezes, loses power or its network, **nothing is left to send the alert**. Beszel's hub runs on that same host.

The fix is an external check that expects a regular signal and screams when it stops. healthchecks.io's free tier is enough. A tiny script runs every five minutes on the host, and also reports "fail" when a critical VM is stopped or the ZFS pool is degraded:

```sh
#!/bin/sh
# hc-ping.sh — signal every 5 min; /fail if an important guest is stopped or ZFS is degraded
. /root/50bvd/secrets/healthchecks.env          # HC_URL='https://hc-ping.com/<uuid>'
m=$(for v in 100 102 104 105 110; do qm status $v | grep -q running || echo "VM $v stopped"; done
    pct status 106 | grep -q running || echo "CT 106 stopped"
    zpool status -x | grep -q 'all pools are healthy' || echo "ZFS degraded")
curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "${m:-OK}" "$HC_URL${m:+/fail}"
```

The check is configured with a 5-minute period and a 10-minute grace time. Make sure its alert goes to an address (or an app) that does **not** depend on your own server — otherwise a full outage would also swallow the alert.

## What it caught so far

- Two drives showing a single SATA CRC error each, after cables were handled during a disk replacement — stable since, but now watched.
- A monitoring false alarm caused by my own rate limiting on a public port (the monitoring probe was being throttled).
- The backup disk returning unreadable sectors during a nightly backup — found by the kernel log check of my weekly audit, which is the subject of another article.

{% include callout.html type="success" title="Total cost" content="Three small services, about 50 MB of RAM in total, and a single page that answers how the server is doing, plus one external check for when it can no longer answer at all." %}
