"""E-mail (SMTP) and Telegram notifications. Recipients come from project settings (admin
dashboard); credentials come from the environment. Missing configuration is not an error:
the message is logged instead, so the archive keeps working without notifications."""
from __future__ import annotations

import json
import logging
import smtplib
import ssl
import urllib.parse
import urllib.request
from email.message import EmailMessage

log = logging.getLogger(__name__)


def send_email(settings, to: str, subject: str, body: str) -> None:
    if not (settings.smtp_host and settings.smtp_from):
        raise RuntimeError("SMTP is not configured (SFE_SMTP_HOST / SFE_SMTP_FROM)")
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, to, subject
    msg.set_content(body)
    ctx = ssl.create_default_context()
    if settings.smtp_port == 465:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=ctx, timeout=30) as s:
            if settings.smtp_user:
                s.login(settings.smtp_user, settings.smtp_password or "")
            s.send_message(msg)
        return
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as s:
        if settings.smtp_starttls:
            s.starttls(context=ctx)
        if settings.smtp_user:
            s.login(settings.smtp_user, settings.smtp_password or "")
        s.send_message(msg)


def send_telegram(settings, chat_id: str, text: str) -> None:
    if not settings.telegram_bot_token:
        raise RuntimeError("Telegram is not configured (SFE_TELEGRAM_BOT_TOKEN)")
    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    data = urllib.parse.urlencode({"chat_id": chat_id, "text": text[:4000],
                                   "disable_web_page_preview": "true"}).encode()
    with urllib.request.urlopen(urllib.request.Request(url, data=data), timeout=20) as resp:  # noqa: S310
        if resp.status != 200:
            raise RuntimeError(f"Telegram returned {resp.status}")


def notify(conn, settings, event: str, subject: str, body: str) -> dict:
    """Send to every configured channel that subscribes to `event`. Returns delivery results."""
    row = conn.execute("select value from archive.project_settings where key = 'notifications'").fetchone()
    cfg = (row or {}).get("value") or {}
    if event not in (cfg.get("on") or ["import", "failure", "review"]):
        return {"skipped": f"event {event} not subscribed"}
    results: dict[str, str] = {}
    if cfg.get("email"):
        try:
            send_email(settings, cfg["email"], subject, body)
            results["email"] = "sent"
        except Exception as e:  # noqa: BLE001 — a failed channel must not fail the archive
            results["email"] = f"failed: {e}"
    if cfg.get("telegram_chat_id"):
        try:
            send_telegram(settings, str(cfg["telegram_chat_id"]), f"{subject}\n\n{body}")
            results["telegram"] = "sent"
        except Exception as e:  # noqa: BLE001
            results["telegram"] = f"failed: {e}"
    if not results:
        results["log"] = "no channel configured"
    log.info("notification", extra={"fields": {"event": event, "subject": subject, "results": results}})
    conn.execute("""insert into archive.audit_logs (actor, action, context) values ('worker', 'notify', %s)""",
                 (json.dumps({"event": event, "subject": subject, "results": results}),))
    return results
