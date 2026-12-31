---
layout: post
title: "Pi-hole 6, one year later: reviewing blocklists, a smart TV, device names and a PADD that lied about its version"
date: 2026-12-02 10:00:00 +0100
author: "50bvd"
categories: [Network, Homelab]
tags: [pihole, dns, raspberry-pi, docker, blocklists, smart-tv, padd, conditional-forwarding]
description: "Maintenance round on a Raspberry Pi running Pi-hole 6 in Docker as the whole home's DNS: a sane set of blocklists, blocking a smart TV's telemetry, why DNS cannot block YouTube ads, showing device names instead of IPs, and getting PADD back on the Pi's screen."
toc: true
cover_title: "PI-HOLE 6"
cover_subtitle: "DNS · Blocklists · Smart TV"
cover_color: "#e94560"
---

My Raspberry Pi has been the DNS server of the whole house for a while: the ISP router hands it out to every device. The [first article]({% post_url 2026-01-15-pihole-raspberry-pi-dns %}) covered the installation; this one is the maintenance round a year later, now on **Pi-hole 6** running in Docker.

## Blocklists: fewer, better

Over time, lists pile up. More lists mean more false positives (a banking app that breaks, a delivery tracking link that does not open), not proportionally more blocking, since the big lists overlap heavily. I went back to a short set, each with a clear purpose:

| Kind of list | Purpose |
|---|---|
| One maintained, aggregated ads + tracking list | the main workhorse, instead of five overlapping ones |
| A security list | malware, phishing and scam domains |
| A device-specific "native tracker" list | telemetry of the smart TV (see below) |
| The default list | kept as a baseline |

I ended up with seven active lists, each with a reason to be there.

{% include callout.html type="tip" title="Not too restrictive" content="The test is simple: if someone in the house has to ask you to whitelist something every week, the lists are too aggressive. Prefer a maintained aggregated list over stacking five overlapping ones." %}

## The smart TV

Smart TVs phone home a lot: viewing statistics, ads in the home screen, "content recognition". For an LG TV, a dedicated *native tracker* list for webOS does the job: a few hundred domains, very targeted, and the TV's apps keep working.

## Why DNS cannot block YouTube ads

This question always comes up. YouTube serves its ads **from the same domains as the videos**. Blocking those domains blocks YouTube entirely; not blocking them lets the ads through. A DNS filter only sees domain names, so it simply cannot tell the two apart. The only effective tools work inside the app or the browser (an ad blocker extension, or an alternative client), not on the network.

## Device names instead of IP addresses

Pi-hole's query log showed IP addresses only, because the devices get their address from the ISP router, which is the one that knows their names. Pi-hole 6 can ask the router for reverse lookups of the local range (*conditional forwarding*). In Pi-hole 6 it is a single setting, `dns.revServers`:

{% capture term1 %}
$ docker exec pihole pihole-FTL --config dns.revServers '["true,192.168.1.0/24,192.168.1.254,home"]'
$ docker exec pihole pihole-FTL --config dns.revServers
[ true,192.168.1.0/24,192.168.1.254,home ]
{% endcapture %}
{% include terminal.html content=term1 title="pi@rpi" prompt="pi@rpi:~" %}

The format is `enabled,network,router-IP,local-domain`. A minute later the query log and the top clients show `living-room-tv`, `laptop`, `phone` instead of numbers.

## PADD on the Pi's own screen

The Pi has a small screen that should show **PADD** (Pi-hole's status dashboard) at boot. After the move to Docker and Pi-hole 6, it showed nothing: the old `.bashrc` block called a `padd.sh` that no longer existed on the host.

PADD is shipped inside the Pi-hole container, so the auto-login shell simply runs it there. The user needs to be in the `docker` group, and PADD 6 needs the web password to talk to the API:

```bash
# ~/.bashrc (excerpt) — only on the physical console
if [ "$(tty)" = /dev/tty1 ]; then
  P=padd
  docker exec pihole test -f /etc/pihole/padd.sh && P="bash /etc/pihole/padd.sh"
  docker exec -it pihole $P --secret "$PADD_SECRET"
fi
```

The `test -f` line lets me drop a newer PADD into the container's mounted `/etc/pihole` folder: it takes precedence over the bundled one, without rebuilding anything.

### "It still says v4.1.0"

After updating PADD, the screen still announced `v4.1.0`. Not a cache: the published 4.2.0 script simply still carried `padd_version="v4.1.0"` in its header — the release had not bumped the string. Comparing both files confirmed the code was the new one. A one-line fix of the version string, and the screen matches reality again.

{% include callout.html type="info" title="Check what you run, not what it says" content="When a version number looks wrong, diff the files before blaming caches or containers. Here the code was right and only the label was stale." %}

## Checklist

- [x] 7 maintained lists instead of an ever-growing pile
- [x] Smart TV telemetry blocked with a dedicated list
- [x] Device names in the logs (`dns.revServers`)
- [x] PADD on the console, run from the container
- [x] The Pi's power supply checked (`vcgencmd get_throttled` returns `0x0`: no under-voltage)
