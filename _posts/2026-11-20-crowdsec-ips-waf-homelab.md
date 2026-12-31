---
layout: post
title: "CrowdSec across a whole homelab: one ban, every machine, plus a WAF in front of HAProxy"
date: 2026-11-20 10:00:00 +0100
author: "50bvd"
categories: [Security, Infrastructure]
tags: [crowdsec, ips, waf, haproxy, openbsd, pf, nftables, ntfy, homelab]
description: "Replacing a honeypot idea with CrowdSec: a central API in an LXC, agents on every exposed VM, firewall bouncers everywhere (pf on OpenBSD included), an AppSec WAF behind HAProxy, and short push notifications."
toc: true
cover_title: "CROWDSEC"
cover_subtitle: "IPS · WAF · HAProxy"
cover_color: "#ef4444"
---

My homelab exposes a handful of services to the Internet: a reverse proxy, game servers with their SFTP port, a mail server. For a long time the only protection beyond the firewall was fail2ban, configured machine by machine. I considered putting a honeypot in the router's DMZ, then dropped the idea: a honeypot tells you who is knocking, it does not stop them.

**CrowdSec** does both. It reads logs, detects behaviours (brute force, scans, exploit attempts), and pushes a decision — "ban this IP for 4 hours" — to *bouncers* that enforce it. The important part for a homelab: a decision taken on one machine is applied **on all of them**.

## The architecture

{% capture term1 %}
                 Internet
                    │
             router (port forwards only, no DMZ)
                    │
      ┌─────────────┴──────────────┐
      │  srv-haproxy (OpenBSD)     │  agent + pf bouncer
      │  HAProxy ──SPOE──┐         │
      └──────────────────┼─────────┘
                         ▼
      ┌──────────────────────────────┐
      │  LXC "beszel" (Debian 13)    │  Local API (LAPI) + AppSec WAF
      │  crowdsec + SPOA bouncer     │  ntfy notifications
      └──────────────────────────────┘
        ▲            ▲            ▲
   srv-mail     srv-games    srv-docker
   agent +      agent +      bouncer only
   bouncer      bouncer
{% endcapture %}
{% include terminal.html content=term1 title="CrowdSec layout" prompt="50bvd@homelab:~" %}

- **One Local API (LAPI)** in a small LXC. It stores the decisions and is the only component the bouncers talk to.
- **Agents** on the machines that produce interesting logs: the reverse proxy, the mail server, the game server VM. Each agent parses its own logs and reports to the LAPI.
- **Firewall bouncers** on every exposed machine, including the Docker host, which has no agent of its own: it only needs to *enforce* decisions.
- **A WAF** (CrowdSec AppSec) queried by HAProxy for every HTTP request.

{% include callout.html type="tip" title="Why a central LAPI" content="With a LAPI per machine, an IP brute-forcing SSH on the mail server could still hammer the game server. With one LAPI, the first detection protects the whole fleet within seconds." %}

## Agents: register them against the central API

On each Debian VM, install CrowdSec, then point it at the central LAPI instead of running a local one:

{% capture term2 %}
# apt install crowdsec crowdsec-firewall-bouncer-nftables
# cscli lapi register --url http://lapi.lan:8080 --machine srv-mail
# systemctl disable --now crowdsec-lapi 2>/dev/null; systemctl restart crowdsec
{% endcapture %}
{% include terminal.html content=term2 title="root@srv-mail" prompt="root@srv-mail" %}

Then, on the LAPI, validate the machine:

{% capture term3 %}
# cscli machines list
# cscli machines validate srv-mail
{% endcapture %}
{% include terminal.html content=term3 title="root@lapi" prompt="root@lapi" %}

Give each machine an explicit name with `--machine`. The machine that hosts the LAPI registers itself with a 48-character random ID by default, which then shows up as such in every alert. Rename it early, it is much harder to read a daily report later.

Collections depend on the role:

| Machine | Collections |
|---|---|
| Reverse proxy | `crowdsecurity/haproxy`, `crowdsecurity/http-cve`, `crowdsecurity/base-http-scenarios` |
| Mail | `crowdsecurity/postfix`, `crowdsecurity/dovecot`, `crowdsecurity/nginx` |
| Game servers | `crowdsecurity/sshd`, plus a custom acquisition for the SFTP daemon |
| All | `crowdsecurity/linux`, `crowdsecurity/sshd` |

## Bouncers: nftables on Debian, pf on OpenBSD

On Debian, `crowdsec-firewall-bouncer-nftables` creates its own nftables set and drops packets from banned IPs. Each bouncer gets its own API key from the LAPI:

{% capture term4 %}
# cscli bouncers add bouncer-srv-mail
API key for 'bouncer-srv-mail':
   ****************************************
{% endcapture %}
{% include terminal.html content=term4 title="root@lapi" prompt="root@lapi" %}

The key goes in `/etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml` with `api_url` pointing to the LAPI.

On the **OpenBSD** reverse proxy, the firewall bouncer works in `pf` mode: it fills a pf table and a single rule drops everything coming from it.

```
# /etc/pf.conf (excerpt)
table <crowdsec-blacklists> persist
table <crowdsec6-blacklists> persist
block drop in quick from <crowdsec-blacklists>
block drop in quick from <crowdsec6-blacklists>
```

{% include callout.html type="warning" title="Whitelist your own network" content="Before enabling any bouncer, add the LAN to a whitelist (a <code>crowdsecurity/whitelists</code>-style parser with your private range). A monitoring tool probing ports too eagerly, or yourself testing a login form, can otherwise get your own admin workstation banned everywhere at once." %}

I learned that one the hard way with rate limits rather than CrowdSec: a public service of mine was protected by a "10 new connections per hour per source" rule, and my monitoring tool, which probes that port every minute, was flagged as down. The fix was the same: the LAN is excluded from abuse limits.

## The WAF: CrowdSec AppSec behind HAProxy

The firewall bouncers only see IPs. To block an HTTP exploit attempt on the **first** request, before any log line exists, CrowdSec offers **AppSec**: a WAF engine with virtual patching rules (known CVEs) and generic rules (path traversal, SQL injection probes…).

HAProxy does not speak the CrowdSec API, but it speaks **SPOE**, a protocol to delegate a decision to an external agent. The CrowdSec SPOA bouncer is exactly that: HAProxy sends it the request metadata, the bouncer asks the LAPI (is this IP banned?) and AppSec (is this request malicious?), and answers with a remediation that HAProxy enforces. Simplified:

```
frontend fe_https
    filter spoe engine crowdsec config /etc/haproxy/crowdsec-spoe.cfg
    # ... the SPOE message sends src, method, path, headers ...
    http-request deny deny_status 403 if { var(txn.crowdsec.remediation) -m str ban }
```

Two things I care about with a WAF in front of everything:
- **Fail open.** If the LAPI or the SPOA daemon is down, HAProxy must keep serving. A short SPOE timeout and no blocking on "no answer" means a monitoring outage never becomes a website outage.
- **Watch the false positives.** A small cron job on the LAPI (`waf-veille`, "WAF watch") summarises what AppSec blocked each day. The first week showed a couple of legitimate API calls from a web app matching a generic rule; they got an exclusion scoped to that path only.

## Notifications that fit on a lock screen

CrowdSec can send alerts through templated HTTP plugins. I already use **ntfy** for push notifications on my phone, so the decision only had to be formatted. The first version dumped the whole alert: unreadable on a phone. The current template answers four questions in five short lines:

{% raw %}
```yaml
# /etc/crowdsec/notifications/ntfy.yaml (simplified format, Go template)
format: |
  {{range .}}{{$a := .}}
  {{.Source.IP}} ({{.Source.Cn}}) — {{.Scenario | trimPrefix "crowdsecurity/"}}
  Target: {{$a.Meta | first "target_fqdn"}}
  Network: AS{{.Source.AsNumber}} {{.Source.AsName}}
  Banned {{(index .Decisions 0).Duration}} on the whole infrastructure
  {{end}}
```
{% endraw %}

Which gives, on the phone:

{% capture term5 %}
HTTP probing: 203.0.113.45 (NL)
Reason: scanning for sensitive files
Target: www · /.env, /.git/config (+12)
Network: AS64500 (hosting provider)
IP banned 4h on the whole infrastructure (detected by srv-haproxy, 31 events).
{% endcapture %}
{% include terminal.html content=term5 title="ntfy — CrowdSec" prompt="phone" %}

Two topics, two urgencies: individual bans go to a quiet topic, while anything touching the mail server or SSH goes to the urgent one. A daily cron (`crowdsec-resume`) sends a one-message summary: number of bans, top scenarios, top countries, per machine.

## Update: the night a minor upgrade blocked everything

One morning, every service answered **403** to the whole Internet, while the LAN was fine (it bypasses the WAF). The reverse proxy logs showed the termination flags `PR--`: the request was refused by HAProxy itself, at the WAF rule, without ever reaching a backend. During the night, unattended upgrades had moved CrowdSec from **1.8.2 to 1.8.3**, and since then every external request raised the same AppSec alert: `protocol error: malformed_uri`.

The cause was in the SPOE message. It forwarded HAProxy's `url` sample, and with **HTTP/2**, `url` is the *absolute* form (`https://example.com/path`). Version 1.8.3 started validating that the URI is in *origin* form (`/path`). Asking the AppSec endpoint directly, with a documentation IP, confirmed it in three requests:

{% capture termupd %}
# for u in /assets/img/owl.png https://example.com/assets/img/owl.png example.com/assets/img/owl.png; do
>   curl -s -o /dev/null -w "%{http_code}  $u\n" -H "X-Crowdsec-Appsec-Uri: $u" -H "X-Crowdsec-Appsec-Ip: 192.0.2.10" \
>        -H "X-Crowdsec-Appsec-Verb: GET" -H "X-Crowdsec-Appsec-Host: example.com" -H "X-Crowdsec-Appsec-Api-Key: $KEY" http://127.0.0.1:7422/
> done
200  /assets/img/owl.png
403  https://example.com/assets/img/owl.png
403  example.com/assets/img/owl.png
{% endcapture %}
{% include terminal.html content=termupd title="root@lapi — asking AppSec directly" prompt="root@lapi" %}

The fix is one word in the SPOE configuration: send `pathq` (path and query string, always in origin form) instead of `url`:

```
args ... method=method path=path query=query version=req.ver headers=req.hdrs url=pathq ssl=ssl_fc src-ip=src ...
```

What I kept from it:

- **A one-line "WAF pause" switch.** The WAF only acts through a single `deny` rule. Commenting it out restores every service in seconds, while the IPS keeps banning at the firewall level.
- **Fail-open covers a WAF that is down, not a WAF that is wrong.** A probe now reads the AppSec counters every 15 minutes and sends an urgent push when at least 80 % of at least 20 requests were blocked. The same incident would now ring within a quarter of an hour instead of being discovered the next morning.
- **Test the exact sample, not the documentation.** HTTP/1.1 and HTTP/2 do not give the same `url` in HAProxy; a quick request with each protocol after any change of the SPOE message would have caught it.

## Result after a few weeks

- 15 to 20 IPs banned at any time, almost all hosting providers scanning for `.env` files, WordPress admin pages and old CVEs.
- Brute force attempts on the mail server stopped after the first few attempts instead of running all night.
- The honeypot idea is gone: the logs of real services already say who is knocking, and now something acts on it.

{% include callout.html type="success" title="What I would do again" content="Central LAPI from day one, explicit machine names, LAN whitelisted before the first bouncer, fail-open WAF, and notifications designed for a phone screen rather than a log file." %}
