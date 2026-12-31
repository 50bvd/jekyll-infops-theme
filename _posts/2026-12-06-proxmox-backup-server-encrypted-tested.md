---
layout: post
title: "Encrypted, verified, protected and actually restored: Proxmox Backup Server in a homelab"
date: 2026-12-06 10:00:00 +0100
author: "50bvd"
categories: [Backup, Infrastructure]
tags: [proxmox, pbs, backup, encryption, deduplication, restore-test, zfs, ransomware]
description: "Daily deduplicated backups of every VM, container and the host itself with Proxmox Backup Server: client-side encryption with a master key, a token that cannot delete anything, automatic protection, weekly verification, a weekly restore test — and the lesson a failing disk taught me."
toc: true
cover_title: "PBS"
cover_subtitle: "Proxmox · Backup · Encryption"
cover_color: "#f39237"
---

For a long time my homelab had no real backup. One VM holds a database with a very large table (the render cache of a Minecraft web map), and I did not want nightly dumps of it. Then I realised that this database also held everything else I cared about, and the decision flipped: **everything gets backed up, every night, and restores get tested.**

## The design

- **Proxmox Backup Server 4** installed on the Proxmox host itself (same machine, no extra hardware), with its datastore on a **separate physical disk** outside the ZFS pool.
- **One job** for all VMs and containers, every night at 01:00, in *snapshot* mode with **fleecing**, so a slow backup disk never slows down the running guests.
- The **host configuration** itself (`/etc`, the Proxmox cluster database, my scripts) backed up with `proxmox-backup-client` right after.
- **Client-side encryption** for everything.

## Deduplication: every backup is full, every backup costs only what changed

PBS splits data into chunks of about 4 MB, identified by their hash, and stores each chunk once. A nightly backup is a complete, independently restorable snapshot, but on disk it only adds the chunks that changed since the previous one. For VMs, QEMU's dirty bitmap even avoids *reading* unchanged blocks, so most nightly backups take minutes.

So the classic "full on Sunday, incremental on weekdays" does not apply: every backup is full, and every backup is cheap. Retention is then a simple policy:

{% capture term1 %}
# proxmox-backup-manager prune-job update retention --keep-daily 7 --keep-weekly 4 --delete keep-last
# proxmox-backup-manager prune-job list
 id        | schedule | keep-daily | keep-weekly
 retention | 05:15    | 7          | 4
{% endcapture %}
{% include terminal.html content=term1 title="root@proxmox" prompt="root@proxmox" %}

Garbage collection runs every night and frees the chunks no longer referenced by any kept snapshot.

## Encryption with a master key

With client-side encryption, data is encrypted on the Proxmox side before it reaches the datastore. Whoever gets the backup disk gets nothing readable. The risk moves to the key: **lose it and the backups are worthless.** Hence three layers:

1. The encryption key, used by Proxmox for every backup.
2. A **master key** (RSA key pair). The public half is configured on the storage: every backup also contains its encryption key, encrypted with that public key. With the private half, any backup can be recovered even if the encryption key is lost.
3. **Paper copies** of both, printed as QR codes, stored offline.

{% capture term2 %}
# proxmox-backup-client key create-master-key
# proxmox-backup-client key paperkey /etc/pve/priv/storage/pbs-local.enc --output-format html > paperkey.html
{% endcapture %}
{% include terminal.html content=term2 title="root@proxmox" prompt="root@proxmox" %}

Before trusting it, I tested all three paths: restore **with** the key (works), restore **without** the key (refused), and recovery of the key **from the master key** alone (works).

{% include callout.html type="info" title="CPU cost on old hardware" content="The Mac Pro's 2008 Xeons have no AES-NI. PBS uses AES-256-GCM, so encryption costs real CPU time there — but deduplication means only changed chunks are encrypted each night, which keeps it acceptable." %}

## A token that cannot delete backups

Proxmox talks to PBS with an API token. That token only has the right to **create** backups and read them, not to prune or delete. If the hypervisor were compromised, the attacker could not wipe the backup history from it. Pruning is done by PBS itself, with its own schedule.

On top of that, a small daily script **protects** two snapshots per guest: the most recent one, and the most recent one that passed verification. Protected snapshots cannot be removed by pruning or by hand without first removing the protection.

## Verification and a weekly restore test

- **Verification** every Sunday re-reads all new chunks and checks their hashes. It catches silent corruption on the backup disk.
- **A restore test** every Sunday morning picks a guest, restores it to a temporary ID, mounts its filesystem, checks that it is readable, then deletes it:

{% capture term3 %}
restore complete (967.448 MiB processed in 39.1s, average 24.722 MiB/s)
2026-12-06 07:33:49 OK restore finished in 43 s
2026-12-06 07:33:54 OK filesystem readable: Debian GNU/Linux 13 (trixie), 20869 files
2026-12-06 07:34:05 .. CT 998 removed
{% endcapture %}
{% include terminal.html content=term3 title="test-restore.log" prompt="root@proxmox" %}

A backup that has never been restored is a hope, not a backup.

The PBS dashboard also carries a **note** with the essentials (what is backed up, when, retention, where the keys are, how to restore), set with `proxmox-backup-debug api set /nodes/localhost/config --description`. The field has a size limit of roughly 2,200 characters, so it is a summary, not a manual.

## The lesson: two datastores on one disk are one datastore

PBS can **sync** a datastore to another one. I had set up a weekly sync to a second datastore and felt good about having "two copies". Then the weekly audit of my homelab found this in the kernel log, timestamped in the middle of the nightly backup:

{% capture term4 %}
! ata6.00: failed command: READ FPDMA QUEUED
! ata6.00: status: { DRDY ERR }
! ata6.00: error: { UNC }
! I/O error, dev sdd, sector 583778144 op 0x0:(READ)
{% endcapture %}
{% include terminal.html content=term4 title="journalctl -k" prompt="root@proxmox" %}

`UNC` means *uncorrectable*: the backup disk could not read some sectors. SMART still said `PASSED`, no sector was reallocated yet, and the Sunday verification passed — so nothing was lost. But both datastores live on that very disk, a 2.5" laptop drive with almost 19,000 hours. The "second copy" protected against a bad prune, not against the most likely failure.

{% include callout.html type="danger" title="3-2-1, not 2-on-1" content="Three copies, on two different media, one of them off-site. A sync between two directories of the same disk is not a second copy. Next steps here: an off-site copy of the encrypted datastore, and a proper 3.5-inch disk rated for 24/7 operation to replace the laptop drive." %}

## Summary

| What | When |
|---|---|
| Backup of every VM and CT (snapshot + fleecing, encrypted) | daily 01:00 |
| Host configuration backup | daily after the guests |
| Garbage collection | daily |
| Prune: 7 daily + 4 weekly | daily 05:15 |
| Verification | Sunday 06:00 |
| Restore test | Sunday morning |
| Protection of latest + latest verified | daily |
