---
layout: post
title: "Leaving ownCloud 10 (and PHP 7.4) for ownCloud Infinite Scale in an LXC"
date: 2026-11-06 10:00:00 +0100
author: "50bvd"
categories: [Self-hosting, Infrastructure]
tags: [owncloud, ocis, infinite-scale, lxc, proxmox, rclone, webdav, haproxy, migration]
description: "ownCloud 10 runs on PHP 7.4 and reaches end of life. Moving a small self-hosted cloud to oCIS: a single Go binary in a Debian 13 LXC, an inventory before migrating, file copy with rclone over WebDAV, and a switch behind the same domain."
toc: true
cover_title: "OCIS"
cover_subtitle: "ownCloud · Migration · LXC"
cover_color: "#0ea5e9"
---

My self-hosted cloud was an ownCloud 10 instance in an LXC. During a security review it stood out: **PHP 7.4**, without official security fixes for years, Apache, Redis, a database on the central MariaDB server, and Webmin plus Adminer still installed from an old experiment. ownCloud 10 itself reaches its end of life at the end of 2026.

## Three options

| Option | For | Against |
|---|---|---|
| Update to the last ownCloud 10 | quick, fixes known flaws | still PHP 7.4, no future |
| Migrate to Nextcloud | direct successor, accounts and shares migrated | another big PHP stack to maintain, different desktop/mobile apps |
| **ownCloud Infinite Scale (oCIS)** | single Go binary, no PHP, no database, same client apps | no automatic migration: files must be copied |

For a small instance with a few accounts, the last point is acceptable, and getting rid of a PHP stack entirely is worth it. oCIS it is.

## Inventory first

Before building anything, I checked what was actually used, read-only:

{% capture term1 %}
# OC="pct exec 101 -- runuser -u www-data -- php /var/www/owncloud/occ"
# $OC user:list
# $OC app:list --shipped=false
{% endcapture %}
{% include terminal.html content=term1 title="root@proxmox" prompt="root@proxmox" %}

plus a few SQL queries on the ownCloud database: number of shares by type, calendars and address books, external storages, last login per user, synced devices over the last 30 days. That tells you what will be lost, because oCIS does **not** take over:

- shares and public links (to recreate);
- file versions and the trash bin;
- calendars and contacts (oCIS does not do CalDAV/CardDAV).

In my case, none of those were blocking. Green light.

## Installing oCIS

A new unprivileged Debian 13 LXC, next to the old one, which stays untouched until the end.

{% capture term2 %}
# wget -O /usr/local/bin/ocis <URL of the latest stable linux-amd64 binary>
# chmod +x /usr/local/bin/ocis
# useradd -r -m -d /var/lib/ocis ocis
# sudo -u ocis OCIS_CONFIG_DIR=/etc/ocis ocis init --insecure yes
{% endcapture %}
{% include terminal.html content=term2 title="root@ocis" prompt="root@ocis" %}

It runs as a systemd service with an environment file. Behind a TLS-terminating reverse proxy, the important settings are the public URL and plain HTTP on the inside:

```ini
# /etc/ocis/ocis.env
OCIS_URL=https://cloud.example.com
PROXY_HTTP_ADDR=0.0.0.0:9200
PROXY_TLS=false
OCIS_INSECURE=false
OCIS_LOG_LEVEL=warn
```

{% include callout.html type="warning" title="OIDC and the reverse proxy" content="oCIS authenticates with OpenID Connect against its own built-in IdP, and the issuer URL must be exactly the public URL. If the browser login loops or the desktop client refuses the server, check <code>OCIS_URL</code> first, then that the reverse proxy forwards the original Host header." %}

## Copying the files with rclone

rclone speaks WebDAV to both sides. Since oCIS normally only accepts OpenID Connect, the simplest way for a one-off copy is to enable basic authentication temporarily (`PROXY_ENABLE_BASIC_AUTH=true`) and to disable it right after. One pass per account:

{% capture term3 %}
$ rclone copy old-cloud:/ new-cloud:/ --transfers 4 --checkers 8 --progress
$ rclone check old-cloud:/ new-cloud:/ --one-way
{% endcapture %}
{% include terminal.html content=term3 title="migration" prompt="admin@migration:~" %}

The first pass copies everything while ownCloud is still in use. Just before the switch, a second pass only copies what changed in between, which takes seconds.

## The switch

HAProxy keeps the **same public hostname**, only the backend changes. Users reopen the desktop or mobile app, log in once through the new login page, and sync resumes. The official ownCloud desktop and mobile clients work with oCIS.

The old container stayed **stopped** for a week as a safety net, then was deleted, along with its database on the central MariaDB server. That removed PHP 7.4, Apache, Redis, Webmin and Adminer from the homelab in one go.

## After

- One binary to update instead of a PHP application, its PHP version, its web server and its cache.
- The container fits comfortably in 1 GB of RAM.
- Backed up like every other container by Proxmox Backup Server, and restored as a test the following Sunday.

{% include callout.html type="success" title="Rule of thumb" content="When a migration has no automatic path, an honest inventory of what is really used decides it. Here it showed that the features oCIS lacks were not used at all." %}
