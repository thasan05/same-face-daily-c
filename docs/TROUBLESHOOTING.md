# Troubleshooting

Start with **Admin → Overview**: it shows the worker, the last Drive check, the queue, the last
backup and storage. You are also e-mailed when something needs attention (at most once a day per
distinct problem).

## The monthly export did not arrive

| Symptom | Check | Fix |
|---|---|---|
| Overview: "Google Drive: Not connected" | Settings | Paste the folder link, save, **Test connection** |
| Test says the folder can't be found | The folder is shared with the service account e-mail as Viewer | Share it (see GOOGLE_DRIVE.md) |
| Imports lists the file as "waiting until the upload has finished" | Normal for up to ~2 polling intervals | Wait, or **Check Google Drive now** twice a few minutes apart |
| Imports shows "checksum does not match" | Network problem during download | **Retry** |
| Nothing in Drive at all | Instagram Accounts Center → transfer status | Re-create the transfer if it expired (it was set for three years) |

## An import "needs attention"

The engine stopped instead of guessing. Open the import in **Admin → Imports** to see why:

- *no posts listing found*: the ZIP is not an Instagram export, or Meta changed the format. Run
  `sfe inspect FILE` on the server to see what is inside, and keep the file — a new adapter may be
  needed (this is the only situation that requires a code change).
- *could not derive the timestamp display offset*: the export header changed. Same as above.
- *unrecognised timestamp format*: the Instagram account language may have changed. Switch the
  Instagram app language back to English for exports, or add the format to
  `services/archive-engine/src/sfe/importers/instagram_html.py`.

## A photograph is missing from the website

1. **Admin → Photographs**, search by day. If it is *pending*, it needs review: its caption disagrees
   with the calendar. Approve it, or correct the day number/date.
2. If it is *hidden*, someone hid it; **Approve and publish** restores it.
3. If it does not exist, the export containing it has not been imported yet.
4. If it was just approved, the website may show the previous version once; refresh again.

## A caption has a typo

Correct it in **Admin → Photographs → (photo) → Correct**. The day number, date or the caption shown
on the site can each be corrected; the original caption is always kept, and corrections survive
every future import.

## Jobs fail

**Admin → Processing** shows each failure with its error. Most failures retry automatically with
increasing delays; after five attempts a job is marked *dead* and shows a **Retry** button.
Common causes: storage keys changed (update `sfe.env`), disk full (`df -h /var/lib/sfe`), FFmpeg
missing (`sudo bash /opt/sfe/infrastructure/deployment/install-vps.sh`).

## The worker is "not responding"

```bash
sudo systemctl status sfe-worker
journalctl -u sfe-worker -n 100 --no-pager
sudo systemctl restart sfe-worker
```

A configuration error (wrong database URL, expired R2 token) appears in the log as the first error
after start. After fixing `/etc/sfe/sfe.env`, restart the worker.

## Face alignment failed for a photograph

It is listed under **Review → Face could not be aligned** with the reason (no face, two similar
faces, head rotated too far, landmarks do not fit). The photograph still appears in the archive; it
is only left out of averages and films. Nothing needs to be done.

## The admin login is locked

Five wrong passwords lock the account for 15 minutes. To reset the password:

```bash
sudo -u sfe bash -c 'set -a; . /etc/sfe/sfe.env; /opt/sfe/services/archive-engine/.venv/bin/sfe admin set-user you@example.com'
```

## Useful commands on the server

```bash
SFE=/opt/sfe/services/archive-engine/.venv/bin/sfe
run() { sudo -u sfe bash -c "set -a; . /etc/sfe/sfe.env; $SFE $*"; }
run status                     # archive summary
run health --no-ping           # what the health check sees
run collect --force            # check Google Drive now
run inspect /path/to/export.zip   # read-only report of any export
run enqueue publish_site       # republish the website
systemctl list-timers 'sfe-*'  # when things run next
```
